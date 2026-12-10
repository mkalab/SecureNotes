IF OBJECT_ID(N'dbo.email_verifications', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.email_verifications
    (
        VerificationId uniqueidentifier NOT NULL,
        Email nvarchar(320) NOT NULL,
        NormalizedEmail nvarchar(320) NOT NULL,
        PasswordHash varbinary(64) NOT NULL,
        PasswordSalt varbinary(32) NOT NULL,
        PasswordIterations int NOT NULL,
        OtpHash binary(32) NOT NULL,
        FailedAttempts tinyint NOT NULL CONSTRAINT DF_email_verifications_FailedAttempts DEFAULT 0,
        ExpiresAtUtc datetime2(3) NOT NULL,
        CreatedAtUtc datetime2(3) NOT NULL CONSTRAINT DF_email_verifications_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_email_verifications PRIMARY KEY (VerificationId),
        CONSTRAINT CK_email_verifications_PasswordIterations CHECK (PasswordIterations >= 100000),
        CONSTRAINT CK_email_verifications_FailedAttempts CHECK (FailedAttempts >= 0)
    );
    CREATE INDEX IX_email_verifications_NormalizedEmail ON dbo.email_verifications(NormalizedEmail);
    CREATE INDEX IX_email_verifications_ExpiresAtUtc ON dbo.email_verifications(ExpiresAtUtc);
END;
GO

CREATE OR ALTER PROCEDURE app.CreateEmailVerification
    @VerificationId uniqueidentifier,
    @Email nvarchar(320),
    @PasswordHash varbinary(64),
    @PasswordSalt varbinary(32),
    @PasswordIterations int,
    @OtpHash binary(32),
    @ExpiresAtUtc datetime2(3)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @NormalizedEmail nvarchar(320) = LOWER(LTRIM(RTRIM(@Email)));
    DECLARE @CleanEmail nvarchar(320) = LTRIM(RTRIM(@Email));

    BEGIN TRANSACTION;

    DELETE FROM dbo.email_verifications WHERE ExpiresAtUtc <= SYSUTCDATETIME();

    IF EXISTS (SELECT 1 FROM dbo.users WITH (UPDLOCK, HOLDLOCK) WHERE NormalizedEmail = @NormalizedEmail)
    BEGIN
        ROLLBACK TRANSACTION;
        THROW 50002, 'An account with this email already exists.', 1;
    END;

    DELETE FROM dbo.email_verifications WHERE NormalizedEmail = @NormalizedEmail;

    INSERT INTO dbo.email_verifications
        (VerificationId, Email, NormalizedEmail, PasswordHash, PasswordSalt, PasswordIterations, OtpHash, ExpiresAtUtc)
    VALUES
        (@VerificationId, @CleanEmail, @NormalizedEmail, @PasswordHash, @PasswordSalt, @PasswordIterations, @OtpHash, @ExpiresAtUtc);

    COMMIT TRANSACTION;
END;
GO

CREATE OR ALTER PROCEDURE app.VerifyEmailRegistrationOtp
    @VerificationId uniqueidentifier,
    @OtpHash binary(32),
    @DekCiphertext varbinary(max)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Email nvarchar(320);
    DECLARE @NormalizedEmail nvarchar(320);
    DECLARE @PasswordHash varbinary(64);
    DECLARE @PasswordSalt varbinary(32);
    DECLARE @PasswordIterations int;
    DECLARE @ExpectedOtpHash binary(32);
    DECLARE @FailedAttempts tinyint;

    BEGIN TRANSACTION;

    SELECT
        @Email = Email,
        @NormalizedEmail = NormalizedEmail,
        @PasswordHash = PasswordHash,
        @PasswordSalt = PasswordSalt,
        @PasswordIterations = PasswordIterations,
        @ExpectedOtpHash = OtpHash,
        @FailedAttempts = FailedAttempts
    FROM dbo.email_verifications WITH (UPDLOCK, HOLDLOCK)
    WHERE VerificationId = @VerificationId
      AND ExpiresAtUtc > SYSUTCDATETIME()
      AND FailedAttempts < 5;

    IF @Email IS NULL
    BEGIN
        COMMIT TRANSACTION;
        SELECT N'not_found_or_expired' AS ResultStatus,
               CAST(NULL AS uniqueidentifier) AS UserId,
               CAST(NULL AS nvarchar(320)) AS Email,
               CAST(NULL AS nvarchar(320)) AS NormalizedEmail,
               CAST(NULL AS varbinary(64)) AS PasswordHash,
               CAST(NULL AS varbinary(32)) AS PasswordSalt,
               CAST(NULL AS int) AS PasswordIterations,
               CAST(NULL AS varbinary(max)) AS DekCiphertext,
               CAST(NULL AS varchar(32)) AS Role,
               CAST(0 AS int) AS FailedCount,
               CAST(NULL AS datetime2(3)) AS LockedUntil,
               CAST(0 AS bit) AS IsDisabled,
               SYSUTCDATETIME() AS CreatedAt,
               SYSUTCDATETIME() AS UpdatedAt;
        RETURN;
    END;

    IF @ExpectedOtpHash <> @OtpHash
    BEGIN
        UPDATE dbo.email_verifications
        SET FailedAttempts = FailedAttempts + 1
        WHERE VerificationId = @VerificationId;

        DELETE FROM dbo.email_verifications
        WHERE VerificationId = @VerificationId AND FailedAttempts >= 5;

        COMMIT TRANSACTION;
        SELECT N'invalid_otp' AS ResultStatus,
               CAST(NULL AS uniqueidentifier) AS UserId,
               CAST(NULL AS nvarchar(320)) AS Email,
               CAST(NULL AS nvarchar(320)) AS NormalizedEmail,
               CAST(NULL AS varbinary(64)) AS PasswordHash,
               CAST(NULL AS varbinary(32)) AS PasswordSalt,
               CAST(NULL AS int) AS PasswordIterations,
               CAST(NULL AS varbinary(max)) AS DekCiphertext,
               CAST(NULL AS varchar(32)) AS Role,
               CAST(0 AS int) AS FailedCount,
               CAST(NULL AS datetime2(3)) AS LockedUntil,
               CAST(0 AS bit) AS IsDisabled,
               SYSUTCDATETIME() AS CreatedAt,
               SYSUTCDATETIME() AS UpdatedAt;
        RETURN;
    END;

    IF EXISTS (SELECT 1 FROM dbo.users WITH (UPDLOCK, HOLDLOCK) WHERE NormalizedEmail = @NormalizedEmail)
    BEGIN
        DELETE FROM dbo.email_verifications WHERE VerificationId = @VerificationId;
        COMMIT TRANSACTION;
        THROW 50002, 'An account with this email already exists.', 1;
    END;

    DECLARE @UserId uniqueidentifier = NEWID();
    DELETE FROM dbo.email_verifications WHERE VerificationId = @VerificationId;

    INSERT INTO dbo.users
        (UserId, Email, NormalizedEmail, PasswordHash, PasswordSalt, PasswordIterations, DekCiphertext)
    VALUES
        (@UserId, @Email, @NormalizedEmail, @PasswordHash, @PasswordSalt, @PasswordIterations, @DekCiphertext);

    COMMIT TRANSACTION;

    SELECT N'verified' AS ResultStatus,
           UserId, Email, NormalizedEmail, PasswordHash, PasswordSalt,
           PasswordIterations, DekCiphertext, Role, FailedCount,
           LockedUntil, IsDisabled, CreatedAt, UpdatedAt
    FROM dbo.users
    WHERE UserId = @UserId;
END;
GO

CREATE OR ALTER PROCEDURE app.DeleteEmailVerification
    @VerificationId uniqueidentifier
AS
BEGIN
    SET NOCOUNT ON;
    DELETE FROM dbo.email_verifications WHERE VerificationId = @VerificationId;
END;
GO

DENY SELECT, INSERT, UPDATE, DELETE ON dbo.email_verifications TO notes_app;
GRANT EXECUTE ON SCHEMA::app TO notes_app;
GO
