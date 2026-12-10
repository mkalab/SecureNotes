using System.Net;
using System.Net.Mail;
using System.Security.Cryptography;
using System.Text;

namespace SecureNotes.Api.Security;

public sealed class SmtpEmailService(
    IConfiguration configuration,
    ILogger<SmtpEmailService> logger)
{
    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(configuration["Smtp:Username"])
        && !string.IsNullOrWhiteSpace(configuration["Smtp:Password"]);

    public static byte[] HashOtp(Guid verificationId, string otpCode)
    {
        var payload = Encoding.UTF8.GetBytes($"{verificationId:N}:{otpCode.Trim()}");
        return SHA256.HashData(payload);
    }

    public async Task SendRegistrationOtpAsync(
        string recipientEmail,
        string otpCode,
        CancellationToken cancellationToken)
    {
        var username = configuration["Smtp:Username"]
            ?? throw new InvalidOperationException("SMTP username is not configured.");
        var password = configuration["Smtp:Password"]
            ?? throw new InvalidOperationException("SMTP password is not configured.");
        var host = configuration["Smtp:Host"] ?? "smtp.gmail.com";
        var port = configuration.GetValue("Smtp:Port", 587);
        var fromAddress = configuration["Smtp:FromAddress"] ?? username;
        var fromName = configuration["Smtp:FromName"] ?? "SecureNotes";

        using var message = new MailMessage
        {
            From = new MailAddress(fromAddress, fromName, Encoding.UTF8),
            Subject = "SecureNotes - Mã xác nhận đăng ký tài khoản",
            SubjectEncoding = Encoding.UTF8,
            BodyEncoding = Encoding.UTF8,
            IsBodyHtml = false,
            Body = $"""
                Xin chào,

                Mã xác nhận đăng ký tài khoản SecureNotes của bạn là: {otpCode}

                Mã có hiệu lực trong 5 phút và chỉ cho phép thử tối đa 5 lần.
                Nếu bạn không thực hiện yêu cầu đăng ký này, vui lòng bỏ qua email này.
                """
        };
        message.To.Add(new MailAddress(recipientEmail));

        using var client = new SmtpClient(host, port)
        {
            EnableSsl = true,
            DeliveryMethod = SmtpDeliveryMethod.Network,
            UseDefaultCredentials = false,
            Credentials = new NetworkCredential(username, password),
            Timeout = 15_000,
        };

        try
        {
            await client.SendMailAsync(message, cancellationToken);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Failed to send registration verification email via SMTP host {Host}:{Port}.", host, port);
            throw;
        }
    }
}
