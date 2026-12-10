using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.WebUtilities;
using SecureNotes.Api.Security;

namespace SecureNotes.Api.Controllers;

[ApiController]
[Route("api/auth")]
public sealed class GoogleAuthController(IConfiguration configuration) : ControllerBase
{
    [HttpGet("google")]
    [AllowAnonymous]
    [EnableRateLimiting("auth-google")]
    public IActionResult Login([FromQuery] string? returnUrl)
    {
        var safeReturnUrl = Url.IsLocalUrl(returnUrl) ? returnUrl! : "/";
        if (!GoogleOidcOptions.IsConfigured(configuration))
        {
            return Redirect(QueryHelpers.AddQueryString(safeReturnUrl, "authError", "google_unavailable"));
        }

        var properties = new AuthenticationProperties { RedirectUri = safeReturnUrl };
        properties.Items["returnUrl"] = safeReturnUrl;
        return Challenge(properties, OpenIdConnectDefaults.AuthenticationScheme);
    }
}
