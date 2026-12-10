using SecureNotes.Api.Models;

namespace SecureNotes.Api.Data;

public interface IUserRepository
{
    Task<UserCredential?> GetByEmailAsync(string email, CancellationToken cancellationToken);

    Task<UserCredential?> GetByGoogleSubjectAsync(string subject, CancellationToken cancellationToken);

    Task<UserCredential> CreateGoogleUserAsync(
        string email,
        string subject,
        byte[] dekCiphertext,
        CancellationToken cancellationToken);
}
