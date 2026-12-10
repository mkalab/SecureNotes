namespace SecureNotes.Api.Models;

public sealed record UserCredential(
    Guid UserId,
    string Email,
    string NormalizedEmail,
    byte[]? DekCiphertext,
    string Role,
    bool IsDisabled,
    DateTime CreatedAt,
    DateTime UpdatedAt);
