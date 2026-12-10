using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Data.SqlClient;
using SecureNotes.Api.Data;
using SecureNotes.Api.Models;

namespace SecureNotes.Api.Security;

public sealed class GoogleOidcEvents(
    CryptoService cryptoService,
    AppSessionService appSessions,
    ITwoFactorService twoFactor,
    IConfiguration configuration,
    ILogger<GoogleOidcEvents> logger)
{
    public async Task OnTokenValidatedAsync(TokenValidatedContext context)
    {
        var subject = context.Principal?.FindFirst("sub")?.Value;
        var email = context.Principal?.FindFirst("email")?.Value;
        var emailVerified = context.Principal?.FindFirst("email_verified")?.Value;
        if (string.IsNullOrWhiteSpace(subject)
            || subject.Length > 255
            || !System.Net.Mail.MailAddress.TryCreate(email, out var address)
            || !string.Equals(address.Address, email, StringComparison.Ordinal)
            || !string.Equals(emailVerified, "true", StringComparison.OrdinalIgnoreCase))
        {
            throw new AuthenticationFailureException("Google did not provide a verified account identity.");
        }

        var users = context.HttpContext.RequestServices.GetRequiredService<IUserRepository>();
        var user = await users.GetByGoogleSubjectAsync(subject, context.HttpContext.RequestAborted);
        if (user is null)
        {
            var userDataKey = cryptoService.CreateUserDataKey();
            try
            {
                user = await users.CreateGoogleUserAsync(
                    email!,
                    subject,
                    cryptoService.ProtectUserDataKey(userDataKey),
                    context.HttpContext.RequestAborted);
            }
            catch (SqlException exception) when (exception.Number is 2601 or 2627 or 50002 or 50003)
            {
                user = await users.GetByGoogleSubjectAsync(subject, context.HttpContext.RequestAborted);
                if (user is null)
                {
                    throw new AuthenticationFailureException(
                        "Unable to sign in with this Google account.", exception);
                }
            }
            finally
            {
                CryptographicOperations.ZeroMemory(userDataKey);
            }
        }

        if (user is null || user.IsDisabled)
        {
            throw new AuthenticationFailureException("This account is unavailable.");
        }

        var identity = new ClaimsIdentity(
        [
            new Claim(ClaimTypes.NameIdentifier, user.UserId.ToString()),
            new Claim(ClaimTypes.Email, user.Email),
            new Claim(ClaimTypes.Role, user.Role)
        ],
        CookieAuthenticationDefaults.AuthenticationScheme);
        context.Principal = new ClaimsPrincipal(identity);
    }

    public async Task OnTicketReceivedAsync(TicketReceivedContext context)
    {
        var principal = context.Principal ?? throw new AuthenticationFailureException("Google returned no identity.");
        if (!Guid.TryParse(principal.FindFirstValue(ClaimTypes.NameIdentifier), out var userId)
            || string.IsNullOrWhiteSpace(principal.FindFirstValue(ClaimTypes.Email))
            || string.IsNullOrWhiteSpace(principal.FindFirstValue(ClaimTypes.Role)))
        {
            throw new AuthenticationFailureException("Google returned an invalid application account.");
        }

        var email = principal.FindFirstValue(ClaimTypes.Email)!;
        var role = principal.FindFirstValue(ClaimTypes.Role)!;
        var twoFactorEnabled = await twoFactor.IsEnabledAsync(userId, context.HttpContext.RequestAborted);
        if (role == "admin" && !twoFactorEnabled)
        {
            context.Response.Redirect(GetFrontendRedirectUri(
                context.HttpContext.Request,
                QueryHelpers.AddQueryString("/", "authError", "admin_two_factor_required")));
            context.HandleResponse();
            return;
        }

        if (twoFactorEnabled)
        {
            if (!await twoFactor.CreateChallengeAsync(
                userId,
                "google",
                context.HttpContext,
                context.HttpContext.RequestAborted))
            {
                throw new AuthenticationFailureException("The two-factor login challenge could not be created.");
            }

            var twoFactorRedirect = QueryHelpers.AddQueryString("/", "authStatus", "two_factor_required");
            context.Response.Redirect(GetFrontendRedirectUri(context.HttpContext.Request, twoFactorRedirect));
            context.HandleResponse();
            return;
        }

        await appSessions.SignInAsync(
            context.HttpContext,
            userId,
            email,
            role,
            false,
            context.HttpContext.RequestAborted);

        var userAgent = context.HttpContext.Request.Headers.UserAgent.ToString();
        if (userAgent.Length > 512)
        {
            userAgent = userAgent[..512];
        }

        var audit = context.HttpContext.RequestServices.GetRequiredService<IAuditRepository>();
        await audit.RecordAsync(
            userId,
            "google_login",
            context.HttpContext.Connection.RemoteIpAddress?.ToString(),
            string.IsNullOrEmpty(userAgent) ? null : userAgent,
            context.HttpContext.RequestAborted);

        var returnUrl = context.Properties?.Items.TryGetValue("returnUrl", out var value) == true
            && IsLocalReturnUrl(value)
                ? value!
                : "/";

        context.Response.Redirect(GetFrontendRedirectUri(context.HttpContext.Request, returnUrl));
        context.HandleResponse();
    }

    public async Task OnRemoteFailureAsync(RemoteFailureContext context)
    {
        logger.LogWarning("Google OIDC sign-in could not be completed.");
        var userAgent = context.Request.Headers.UserAgent.ToString();
        if (userAgent.Length > 512)
        {
            userAgent = userAgent[..512];
        }

        var audit = context.HttpContext.RequestServices.GetRequiredService<IAuditRepository>();
        await audit.RecordAsync(
            null,
            "google_login_failed",
            context.HttpContext.Connection.RemoteIpAddress?.ToString(),
            string.IsNullOrEmpty(userAgent) ? null : userAgent,
            context.HttpContext.RequestAborted);
        var returnUrl = context.Properties?.Items.TryGetValue("returnUrl", out var value) == true
            && IsLocalReturnUrl(value)
                ? value!
                : "/";
        var redirectUri = GetFrontendRedirectUri(context.HttpContext.Request, returnUrl);
        context.Response.Redirect(QueryHelpers.AddQueryString(redirectUri, "authError", "google_failed"));
        context.HandleResponse();
    }

    private string GetFrontendRedirectUri(HttpRequest request, string returnUrl)
    {
        if (!GoogleOidcOptions.TryGetFrontendOrigin(configuration, out var frontendOrigin))
        {
            throw new AuthenticationFailureException("The configured frontend origin is invalid.");
        }

        return frontendOrigin is null
            ? returnUrl
            : $"{frontendOrigin.GetLeftPart(UriPartial.Authority)}{returnUrl}";
    }

    private static bool IsLocalReturnUrl(string? value) =>
        !string.IsNullOrEmpty(value)
        && value[0] == '/'
        && !value.StartsWith("//", StringComparison.Ordinal)
        && !value.Contains('\\')
        && !value.Any(char.IsControl);
}
