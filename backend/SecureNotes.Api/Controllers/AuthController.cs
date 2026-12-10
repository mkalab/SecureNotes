using System.ComponentModel.DataAnnotations;
using System.Security.Claims;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using SecureNotes.Api.Data;
using SecureNotes.Api.Security;

namespace SecureNotes.Api.Controllers;

[ApiController]
[Route("api")]
public sealed class AuthController(
    IUserRepository users,
    IAntiforgery antiforgery,
    ISessionRepository sessions,
    ITwoFactorService twoFactor) : ControllerBase
{
    [HttpGet("csrf")]
    [AllowAnonymous]
    public IActionResult GetCsrfToken()
    {
        var tokens = antiforgery.GetAndStoreTokens(HttpContext);
        return Ok(new CsrfTokenResponse(tokens.RequestToken!));
    }

    [HttpPost("auth/2fa/verify")]
    [AllowAnonymous]
    [EnableRateLimiting("auth-2fa")]
    public async Task<IActionResult> VerifyTwoFactor(
        TwoFactorVerifyRequest request,
        CancellationToken cancellationToken)
    {
        var result = await twoFactor.CompleteChallengeAsync(request.Code, HttpContext, cancellationToken);
        return result is null
            ? Unauthorized(new ErrorResponse("Mã xác minh không hợp lệ hoặc đã hết hạn."))
            : Ok(new AccountResponse(result.UserId, result.Email, result.Role));
    }

    [HttpGet("auth/2fa")]
    [Authorize]
    public async Task<IActionResult> GetTwoFactorStatus(CancellationToken cancellationToken)
    {
        return Ok(new { enabled = await twoFactor.IsEnabledAsync(CurrentUserId, cancellationToken) });
    }

    [HttpPost("auth/2fa/enroll")]
    [Authorize]
    [EnableRateLimiting("auth-2fa")]
    public async Task<IActionResult> EnrollTwoFactor(CancellationToken cancellationToken)
    {
        try
        {
            var user = await users.GetByEmailAsync(User.FindFirstValue(ClaimTypes.Email)!, cancellationToken)
                ?? throw new InvalidOperationException("The authenticated account no longer exists.");
            return Ok(await twoFactor.BeginEnrollmentAsync(CurrentUserId, user.Email, cancellationToken));
        }
        catch (TwoFactorEnrollmentException exception)
        {
            return Conflict(new ErrorResponse(exception.Message));
        }
    }

    [HttpPost("auth/2fa/enable")]
    [Authorize]
    [EnableRateLimiting("auth-2fa")]
    public async Task<IActionResult> EnableTwoFactor(
        TwoFactorCodeRequest request,
        CancellationToken cancellationToken)
    {
        try
        {
            return Ok(new { recoveryCodes = await twoFactor.EnableAsync(CurrentUserId, request.Code, HttpContext, cancellationToken) });
        }
        catch (TwoFactorEnrollmentException exception)
        {
            return BadRequest(new ErrorResponse(exception.Message));
        }
    }

    [HttpPost("auth/2fa/disable")]
    [Authorize]
    [EnableRateLimiting("auth-2fa")]
    public async Task<IActionResult> DisableTwoFactor(
        TwoFactorCodeRequest request,
        CancellationToken cancellationToken)
    {
        if (!await twoFactor.DisableAsync(CurrentUserId, request.Code, HttpContext, cancellationToken))
        {
            return Conflict(new ErrorResponse("Không thể tắt xác minh hai bước. Mã có thể sai, đã dùng hoặc tài khoản quản trị phải luôn bật 2FA."));
        }

        return NoContent();
    }

    [HttpGet("auth/me")]
    [AllowAnonymous]
    public IActionResult GetCurrentUser()
    {
        if (User.Identity?.IsAuthenticated != true)
        {
            return NoContent();
        }

        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var userId))
        {
            return Unauthorized();
        }

        return Ok(new AccountResponse(
            userId,
            User.FindFirstValue(ClaimTypes.Email)!,
            User.FindFirstValue(ClaimTypes.Role) ?? "user"));
    }

    [HttpPost("auth/logout")]
    [Authorize]
    public async Task<IActionResult> Logout(CancellationToken cancellationToken)
    {
        var token = User.FindFirstValue("session_id");
        if (!string.IsNullOrEmpty(token))
        {
            await sessions.RevokeAsync(SessionToken.Hash(token), cancellationToken);
        }

        await HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        return NoContent();
    }

    public sealed record CsrfTokenResponse(string RequestToken);
    public sealed record AccountResponse(Guid UserId, string Email, string Role);
    public sealed record ErrorResponse(string Error);

    public sealed record TwoFactorVerifyRequest(
        [Required, StringLength(32, MinimumLength = 6)] string Code);
    public sealed record TwoFactorCodeRequest(
        [Required, StringLength(32, MinimumLength = 6)] string Code);

    private Guid CurrentUserId =>
        Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var userId)
            ? userId
            : throw new InvalidOperationException("The authenticated principal has no valid user ID.");
}
