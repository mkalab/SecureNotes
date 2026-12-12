param(
    [switch]$Rebuild,
    [switch]$Production,
    [switch]$BindLan,
    [int]$Port = 5173
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

$envFile = Join-Path $repoRoot ".env"
if (-not (Test-Path $envFile)) {
    throw "Missing .env at $envFile"
}

Get-Content $envFile | ForEach-Object {
    if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
        [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], 'Process')
    }
}

$frontendDir = Join-Path $repoRoot "frontend"
$distDir = Join-Path $frontendDir "dist"
if ($Rebuild -or -not (Test-Path (Join-Path $distDir "index.html"))) {
    Write-Host "Building frontend bundle..." -ForegroundColor Cyan
    Push-Location $frontendDir
    try {
        npm run build
        if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }
    }
    finally {
        Pop-Location
    }
}

$dataProtectionDir = Join-Path $env:LOCALAPPDATA "SecureNotes\keys"
if (-not (Test-Path $dataProtectionDir)) {
    New-Item -ItemType Directory -Path $dataProtectionDir -Force | Out-Null
}

$sqlServer = if ($env:SECURENOTES_SQL_SERVER) { $env:SECURENOTES_SQL_SERVER } else { "localhost,1433" }
$trustSqlCert = if ($Production) { "False" } else { "True" }
$frontendOrigin = if ($env:GOOGLE_OIDC_FRONTEND_ORIGIN) { $env:GOOGLE_OIDC_FRONTEND_ORIGIN.TrimEnd('/') } else { "http://localhost:$Port" }
$useHttps = $frontendOrigin.StartsWith("https://", [System.StringComparison]::OrdinalIgnoreCase)
$bindHost = if ($BindLan) { "0.0.0.0" } else { "127.0.0.1" }
$scheme = if ($useHttps) { "https" } else { "http" }

$env:SecureNotes__KeyEncryptionKey = $env:SECURENOTES_KEK
$env:ConnectionStrings__SecureNotes = "Server=$sqlServer;Database=SecureNotes;User Id=notes_app;Password=$env:NOTES_APP_PASSWORD;Encrypt=True;TrustServerCertificate=$trustSqlCert;Connect Timeout=5"
$env:Authentication__Google__ClientId = $env:GOOGLE_OIDC_CLIENT_ID
$env:Authentication__Google__ClientSecret = $env:GOOGLE_OIDC_CLIENT_SECRET
$env:Authentication__Google__RedirectUri = $env:GOOGLE_OIDC_REDIRECT_URI
$env:Authentication__Google__FrontendOrigin = $frontendOrigin
$env:Security__AllowedOrigins__0 = $frontendOrigin
$env:Frontend__DistPath = $distDir
$env:DataProtection__KeyPath = $dataProtectionDir
$env:Swagger__Enabled = "false"
$env:Security__GenericErrors = "true"
$env:HttpsRedirection__Enabled = if ($useHttps) { "true" } else { "false" }
$env:AllowedHosts = if ($BindLan) { "*" } else { "localhost;127.0.0.1" }
$env:ASPNETCORE_URLS = "${scheme}://${bindHost}:${Port}"
$env:ASPNETCORE_ENVIRONMENT = if ($Production) { "Production" } else { "Development" }

Write-Host "Starting SecureNotes single-process demo on $($env:ASPNETCORE_URLS) (Env=$($env:ASPNETCORE_ENVIRONMENT), Swagger=false, Dist=$distDir)" -ForegroundColor Green
dotnet run --project backend/SecureNotes.Api --no-build --no-launch-profile
