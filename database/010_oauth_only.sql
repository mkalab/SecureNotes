:ON ERROR EXIT

USE SecureNotes;
GO

-- Clean up temporary email-verification artifacts if previously applied.
DROP PROCEDURE IF EXISTS app.CreateEmailVerification;
DROP PROCEDURE IF EXISTS app.VerifyEmailRegistrationOtp;
DROP PROCEDURE IF EXISTS app.DeleteEmailVerification;
GO

IF OBJECT_ID(N'dbo.email_verifications', N'U') IS NOT NULL
BEGIN
    DROP TABLE dbo.email_verifications;
END;
GO

-- Remove password-based stored procedures no longer used in Google OAuth-only mode.
DROP PROCEDURE IF EXISTS app.CreateUser;
DROP PROCEDURE IF EXISTS app.LinkGoogleLogin;
DROP PROCEDURE IF EXISTS app.RecordFailedLogin;
DROP PROCEDURE IF EXISTS app.ResetFailedLogin;
GO

-- Remove non-Google password-only accounts so dbo.users only retains Google OAuth identities.
UPDATE dbo.notes
SET ParentId = NULL
WHERE UserId IN (
    SELECT u.UserId FROM dbo.users u
    WHERE NOT EXISTS (SELECT 1 FROM dbo.external_logins e WHERE e.UserId = u.UserId)
);

DELETE FROM dbo.share_links
WHERE UserId IN (
    SELECT u.UserId FROM dbo.users u
    WHERE NOT EXISTS (SELECT 1 FROM dbo.external_logins e WHERE e.UserId = u.UserId)
);

DELETE FROM dbo.note_attachments
WHERE UserId IN (
    SELECT u.UserId FROM dbo.users u
    WHERE NOT EXISTS (SELECT 1 FROM dbo.external_logins e WHERE e.UserId = u.UserId)
);

DELETE FROM dbo.notes
WHERE UserId IN (
    SELECT u.UserId FROM dbo.users u
    WHERE NOT EXISTS (SELECT 1 FROM dbo.external_logins e WHERE e.UserId = u.UserId)
);

DELETE FROM dbo.categories
WHERE UserId IN (
    SELECT u.UserId FROM dbo.users u
    WHERE NOT EXISTS (SELECT 1 FROM dbo.external_logins e WHERE e.UserId = u.UserId)
);

DELETE FROM dbo.users
WHERE NOT EXISTS (
    SELECT 1 FROM dbo.external_logins e WHERE e.UserId = dbo.users.UserId
);
GO

-- Drop password and lockout constraints/columns from dbo.users.
IF OBJECT_ID(N'dbo.CK_users_PasswordCredentials', N'C') IS NOT NULL
    ALTER TABLE dbo.users DROP CONSTRAINT CK_users_PasswordCredentials;
GO
IF OBJECT_ID(N'dbo.CK_users_FailedCount', N'C') IS NOT NULL
    ALTER TABLE dbo.users DROP CONSTRAINT CK_users_FailedCount;
GO
IF OBJECT_ID(N'dbo.DF_users_FailedCount', N'D') IS NOT NULL
    ALTER TABLE dbo.users DROP CONSTRAINT DF_users_FailedCount;
GO

IF COL_LENGTH(N'dbo.users', N'PasswordHash') IS NOT NULL
    ALTER TABLE dbo.users DROP COLUMN PasswordHash;
GO
IF COL_LENGTH(N'dbo.users', N'PasswordSalt') IS NOT NULL
    ALTER TABLE dbo.users DROP COLUMN PasswordSalt;
GO
IF COL_LENGTH(N'dbo.users', N'PasswordIterations') IS NOT NULL
    ALTER TABLE dbo.users DROP COLUMN PasswordIterations;
GO
IF COL_LENGTH(N'dbo.users', N'FailedCount') IS NOT NULL
    ALTER TABLE dbo.users DROP COLUMN FailedCount;
GO
IF COL_LENGTH(N'dbo.users', N'LockedUntil') IS NOT NULL
    ALTER TABLE dbo.users DROP COLUMN LockedUntil;
GO

-- Update remaining user and admin procedures to match the Google OAuth-only schema.
CREATE OR ALTER PROCEDURE app.GetUserByEmail
    @Email nvarchar(320)
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @NormalizedEmail nvarchar(320) = LOWER(LTRIM(RTRIM(@Email)));
    SELECT UserId, Email, NormalizedEmail, DekCiphertext, Role, IsDisabled, CreatedAt, UpdatedAt
    FROM dbo.users
    WHERE NormalizedEmail = @NormalizedEmail;
END;
GO

CREATE OR ALTER PROCEDURE app.GetGoogleUserBySubject
    @Subject nvarchar(255)
AS
BEGIN
    SET NOCOUNT ON;

    SELECT u.UserId, u.Email, u.NormalizedEmail, u.DekCiphertext, u.Role,
           u.IsDisabled, u.CreatedAt, u.UpdatedAt
    FROM dbo.external_logins e
    INNER JOIN dbo.users u ON u.UserId = e.UserId
    WHERE e.Provider = 'google' AND e.ProviderSubject = @Subject;
END;
GO

CREATE OR ALTER PROCEDURE app.CreateGoogleUser
    @Email nvarchar(320),
    @Subject nvarchar(255),
    @DekCiphertext varbinary(max)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @NormalizedEmail nvarchar(320) = LOWER(LTRIM(RTRIM(@Email)));
    DECLARE @UserId uniqueidentifier = NEWID();

    IF @NormalizedEmail = N'' OR @Subject = N'' OR @DekCiphertext IS NULL
        THROW 50001, 'Verified Google account data is required.', 1;

    BEGIN TRANSACTION;

    IF EXISTS
    (
        SELECT 1 FROM dbo.users WITH (UPDLOCK, HOLDLOCK)
        WHERE NormalizedEmail = @NormalizedEmail
    )
    BEGIN
        ROLLBACK TRANSACTION;
        THROW 50002, 'An account with this email already exists.', 1;
    END;

    IF EXISTS
    (
        SELECT 1 FROM dbo.external_logins WITH (UPDLOCK, HOLDLOCK)
        WHERE Provider = 'google' AND ProviderSubject = @Subject
    )
    BEGIN
        ROLLBACK TRANSACTION;
        THROW 50003, 'This Google identity is already linked.', 1;
    END;

    INSERT INTO dbo.users (UserId, Email, NormalizedEmail, DekCiphertext)
    VALUES (@UserId, LTRIM(RTRIM(@Email)), @NormalizedEmail, @DekCiphertext);

    INSERT INTO dbo.external_logins (UserId, Provider, ProviderSubject)
    VALUES (@UserId, 'google', @Subject);

    COMMIT TRANSACTION;

    SELECT UserId, Email, NormalizedEmail, DekCiphertext, Role, IsDisabled, CreatedAt, UpdatedAt
    FROM dbo.users
    WHERE UserId = @UserId;
END;
GO

CREATE OR ALTER PROCEDURE app.AdminListUsers
    @AdminUserId uniqueidentifier,
    @Offset int,
    @Limit int
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE UserId = @AdminUserId AND IsDisabled = 0 AND Role = 'admin' AND TwoFactorEnabled = 1)
        THROW 50082, 'The requested account action is not permitted.', 1;
    SELECT UserId, Email, Role, IsDisabled, TwoFactorEnabled, CreatedAt
    FROM dbo.users
    ORDER BY CreatedAt DESC, UserId
    OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY;
END;
GO

CREATE OR ALTER PROCEDURE app.AdminSetUserDisabled
    @AdminUserId uniqueidentifier,
    @TargetUserId uniqueidentifier,
    @Disabled bit
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @AdminRole varchar(16);
    BEGIN TRANSACTION;
    SELECT @AdminRole = Role FROM dbo.users WITH (UPDLOCK, HOLDLOCK)
    WHERE UserId = @AdminUserId AND IsDisabled = 0 AND Role = 'admin' AND TwoFactorEnabled = 1;
    IF @AdminRole IS NULL OR @TargetUserId = @AdminUserId
    BEGIN
        ROLLBACK TRANSACTION;
        THROW 50082, 'The requested account action is not permitted.', 1;
    END;
    IF @Disabled = 1 AND
    (
        SELECT COUNT(*) FROM dbo.users WITH (UPDLOCK, HOLDLOCK)
        WHERE Role = 'admin' AND IsDisabled = 0 AND TwoFactorEnabled = 1
    ) <= 1 AND EXISTS
    (
        SELECT 1 FROM dbo.users WHERE UserId = @TargetUserId
            AND Role = 'admin' AND IsDisabled = 0 AND TwoFactorEnabled = 1
    )
    BEGIN
        ROLLBACK TRANSACTION;
        THROW 50083, 'The last enabled administrator cannot be disabled.', 1;
    END;
    UPDATE dbo.users
    SET IsDisabled = @Disabled,
        UpdatedAt = SYSUTCDATETIME()
    WHERE UserId = @TargetUserId;
    IF @@ROWCOUNT = 0
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS bit);
        RETURN;
    END;
    IF @Disabled = 1 DELETE FROM dbo.user_sessions WHERE UserId = @TargetUserId;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS bit);
END;
GO

GRANT EXECUTE ON SCHEMA::app TO notes_app;
GO
