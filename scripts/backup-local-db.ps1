param(
    [string]$SqlServer = "localhost,1433",
    [string]$Database = "SecureNotes",
    [string]$BackupDir = "C:\ProgramData\SecureNotes\Backups"
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command sqlcmd -ErrorAction SilentlyContinue)) {
    throw "sqlcmd was not found in PATH."
}

if (-not (Test-Path $BackupDir)) {
    New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
}

$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$backupFile = Join-Path $BackupDir "${Database}_${timestamp}.bak"
$safePath = $backupFile.Replace("'", "''")

sqlcmd -S $SqlServer -E -C -d master -b -Q "BACKUP DATABASE [$Database] TO DISK = N'$safePath' WITH FORMAT, INIT, NAME = N'${Database}-Full-$timestamp';"
Write-Host "[OK] Database backup written to: $backupFile" -ForegroundColor Green
Write-Host "Reminder: keep an offline copy of your '.env' file (SECURENOTES_KEK) alongside backups." -ForegroundColor Yellow
