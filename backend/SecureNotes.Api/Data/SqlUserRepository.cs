using System.Data;
using Microsoft.Data.SqlClient;
using SecureNotes.Api.Models;

namespace SecureNotes.Api.Data;

public sealed class SqlUserRepository(IConfiguration configuration) : IUserRepository
{
    public async Task<UserCredential?> GetByEmailAsync(string email, CancellationToken cancellationToken)
    {
        await using var connection = CreateConnection();
        await connection.OpenAsync(cancellationToken);
        await using var command = new SqlCommand("app.GetUserByEmail", connection)
        {
            CommandType = CommandType.StoredProcedure
        };
        command.Parameters.Add(new SqlParameter("@Email", SqlDbType.NVarChar, 320) { Value = email });

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken) ? ReadUser(reader) : null;
    }

    public async Task<UserCredential?> GetByGoogleSubjectAsync(string subject, CancellationToken cancellationToken)
    {
        await using var connection = CreateConnection();
        await connection.OpenAsync(cancellationToken);
        await using var command = new SqlCommand("app.GetGoogleUserBySubject", connection)
        {
            CommandType = CommandType.StoredProcedure
        };
        command.Parameters.Add(new SqlParameter("@Subject", SqlDbType.NVarChar, 255) { Value = subject });

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken) ? ReadUser(reader) : null;
    }

    public async Task<UserCredential> CreateGoogleUserAsync(
        string email,
        string subject,
        byte[] dekCiphertext,
        CancellationToken cancellationToken)
    {
        await using var connection = CreateConnection();
        await connection.OpenAsync(cancellationToken);
        await using var command = new SqlCommand("app.CreateGoogleUser", connection)
        {
            CommandType = CommandType.StoredProcedure
        };
        command.Parameters.Add(new SqlParameter("@Email", SqlDbType.NVarChar, 320) { Value = email });
        command.Parameters.Add(new SqlParameter("@Subject", SqlDbType.NVarChar, 255) { Value = subject });
        command.Parameters.Add(new SqlParameter("@DekCiphertext", SqlDbType.VarBinary, -1) { Value = dekCiphertext });

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            throw new InvalidOperationException("The create-Google-user procedure returned no user.");
        }

        return ReadUser(reader);
    }

    private SqlConnection CreateConnection()
    {
        var connectionString = configuration.GetConnectionString("SecureNotes");
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            throw new InvalidOperationException(
                "The 'ConnectionStrings:SecureNotes' setting is required for database operations.");
        }

        return new SqlConnection(connectionString);
    }

    private static UserCredential ReadUser(SqlDataReader reader)
    {
        return new UserCredential(
            reader.GetGuid(reader.GetOrdinal("UserId")),
            reader.GetString(reader.GetOrdinal("Email")),
            reader.GetString(reader.GetOrdinal("NormalizedEmail")),
            GetNullableBytes(reader, "DekCiphertext"),
            reader.GetString(reader.GetOrdinal("Role")),
            reader.GetBoolean(reader.GetOrdinal("IsDisabled")),
            reader.GetDateTime(reader.GetOrdinal("CreatedAt")),
            reader.GetDateTime(reader.GetOrdinal("UpdatedAt")));
    }

    private static byte[]? GetNullableBytes(SqlDataReader reader, string columnName)
    {
        var ordinal = reader.GetOrdinal(columnName);
        return reader.IsDBNull(ordinal) ? null : reader.GetFieldValue<byte[]>(ordinal);
    }
}
