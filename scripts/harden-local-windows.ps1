param(
    [string]$SqlServer = "localhost,1433",
    [string]$Database = "SecureNotes",
    [string]$BackupDir = "C:\ProgramData\SecureNotes\Backups",
    [string]$XEventsPath = "C:\ProgramData\SecureNotes\SqlLogs\SecureNotesSecurityAudit.xel",
    [switch]$KeepSaEnabled
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

if (-not (Get-Command sqlcmd -ErrorAction SilentlyContinue)) {
    throw "sqlcmd was not found in PATH."
}

$sqlSysadminCheck = sqlcmd -S $SqlServer -E -C -d master -h -1 -W -Q "SET NOCOUNT ON; SELECT IS_SRVROLEMEMBER('sysadmin');"
if (($sqlSysadminCheck | Out-String).Trim() -ne "1") {
    throw "Current Windows user must have SQL Server sysadmin role to run hardening."
}

$sqlService = Get-CimInstance Win32_Service -Filter "Name='MSSQLSERVER'" -ErrorAction SilentlyContinue
$sqlAccount = if ($sqlService -and $sqlService.StartName) { $sqlService.StartName } else { "NT Service\MSSQLSERVER" }

$xeventsDir = Split-Path -Parent $XEventsPath
foreach ($dir in @($BackupDir, $xeventsDir)) {
    if (-not (Test-Path $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    & icacls $dir /grant "${sqlAccount}:(OI)(CI)M" | Out-Null
}

# 1. Enable SQL Server Extended Events (failed logins 18456 + DDL tracking)
$xeventsSql = (Get-Content -Raw (Join-Path $repoRoot "database\009_p9_xevents.sql")).Replace('$(XEVENTS_PATH)', $XEventsPath)
$tempSql = [System.IO.Path]::GetTempFileName()
try {
    Set-Content -Path $tempSql -Value $xeventsSql -Encoding UTF8
    sqlcmd -S $SqlServer -E -C -d master -b -i $tempSql
}
finally {
    Remove-Item -Path $tempSql -Force -ErrorAction SilentlyContinue
}
Write-Host "[OK] Enabled SQL Extended Events: $XEventsPath" -ForegroundColor Green

# 2. Disable default 'sa' login unless explicitly skipped
if (-not $KeepSaEnabled) {
    sqlcmd -S $SqlServer -E -C -d master -b -Q "IF SUSER_ID(N'sa') IS NOT NULL AND ORIGINAL_LOGIN() <> N'sa' AND EXISTS (SELECT 1 FROM sys.sql_logins WHERE name = N'sa' AND is_disabled = 0) ALTER LOGIN sa DISABLE;"
    Write-Host "[OK] Disabled SQL 'sa' login." -ForegroundColor Green
}

# 3. Create initial full database backup
& (Join-Path $PSScriptRoot "backup-local-db.ps1") -SqlServer $SqlServer -Database $Database -BackupDir $BackupDir

# 4. Verify least-privilege & hardening status
sqlcmd -S $SqlServer -E -C -d $Database -Q @"
SET NOCOUNT ON;
SELECT name, is_disabled FROM sys.sql_logins WHERE name IN ('sa','notes_migrator','notes_app');
SELECT name FROM sys.dm_xe_sessions WHERE name = 'SecureNotesSecurityAudit';
SELECT TOP 1 backup_finish_date, physical_device_name
FROM msdb.dbo.backupset bs
JOIN msdb.dbo.backupmediafamily bmf ON bs.media_set_id = bmf.media_set_id
WHERE bs.database_name = '$Database'
ORDER BY bs.backup_finish_date DESC;
"@
