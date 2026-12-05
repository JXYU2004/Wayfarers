param(
  [ValidateSet('start', 'stop', 'status', 'migrate')]
  [string]$Action = 'start'
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$cliVersion = '3.5.0'
$cacheRoot = Join-Path $env:USERPROFILE '.cache\wayfarers-supabase'
$cliRoot = Join-Path $cacheRoot "cli-$cliVersion"
$cliPath = Join-Path $cliRoot 'supabase'

# Native services run in the existing Ubuntu WSL distribution. No hosted account,
# Docker installation, global CLI installation or privileged application key.
if (-not (Test-Path -LiteralPath $cliPath)) {
  New-Item -ItemType Directory -Path $cliRoot -Force | Out-Null
  $archiveName = "supabase_${cliVersion}_linux_amd64.tar.gz"
  $archivePath = Join-Path $cliRoot $archiveName
  $checksumPath = Join-Path $cliRoot 'checksums.txt'
  $releaseUrl = "https://github.com/supabase/cli/releases/download/v$cliVersion"
  Invoke-WebRequest -Uri "$releaseUrl/$archiveName" -OutFile $archivePath
  Invoke-WebRequest -Uri "$releaseUrl/checksums.txt" -OutFile $checksumPath
  $entry = Get-Content -LiteralPath $checksumPath |
    Where-Object { ($_ -split '\s+')[-1] -eq $archiveName } | Select-Object -First 1
  if (-not $entry -or (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash -ne ($entry -split '\s+')[0]) {
    throw 'Official Supabase CLI checksum verification failed.'
  }
  $linuxArchive = (& wsl -d Ubuntu --exec wslpath -a -u $archivePath).Trim()
  $linuxRoot = (& wsl -d Ubuntu --exec wslpath -a -u $cliRoot).Trim()
  & wsl -d Ubuntu --exec tar -xzf $linuxArchive -C $linuxRoot supabase
  if ($LASTEXITCODE -ne 0) { throw 'Unable to extract the Supabase CLI inside Ubuntu WSL.' }
}

$linuxCli = (& wsl -d Ubuntu --exec wslpath -a -u $cliPath).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Ubuntu WSL is required for this Windows helper.' }
$wslArguments = @(
  '-d', 'Ubuntu', '--cd', $projectRoot, '--exec', 'env',
  'SUPABASE_TELEMETRY_DISABLED=1', 'SUPABASE_NO_UPDATE_NOTIFIER=1',
  $linuxCli
)
if ($Action -eq 'migrate') {
  # The pinned CLI targets the current local stack by default; never pass --remote.
  $wslArguments += @('migration', 'up', '--output-format', 'json')
}
else { $wslArguments += @($Action, '--output-format', 'json') }
if ($Action -eq 'start') {
  $wslArguments += @('--runtime', 'native', '--exclude',
    'realtime,storage,functions,studio,mail,analytics,pooler', '--eager')
}
$logPath = Join-Path $cacheRoot "local-$Action.log"
$output = & wsl @wslArguments 2> $logPath
if ($LASTEXITCODE -ne 0) { throw "Local Supabase $Action failed. See $logPath for diagnostic output." }
if ($Action -eq 'stop') {
  Write-Output 'Stopped local Supabase. Database contents are retained.'
  return
}
if ($Action -eq 'migrate') {
  Write-Output 'Applied pending migrations to the local Supabase stack. Existing data is retained.'
  return
}
$state = ($output -join "`n") | ConvertFrom-Json
$apiUrl = $state.env.API_URL
if (-not $apiUrl -or ([uri]$apiUrl).Host -notin @('localhost', '127.0.0.1')) {
  throw 'Supabase did not return the expected localhost API endpoint.'
}
if ($Action -eq 'start') {
  # Persist only public application configuration, never the full status JSON.
  $envPath = Join-Path $projectRoot '.env.local'
  $envText = if (Test-Path -LiteralPath $envPath) { Get-Content -LiteralPath $envPath -Raw } else { '' }
  if ($envText -match '(?m)^NEXT_PUBLIC_SUPABASE_URL=(.+)\r?$') {
    $existingUrl = $Matches[1].Trim().Trim('"').Trim("'")
    if ($existingUrl -notmatch 'your-project' -and ([uri]$existingUrl).Host -notin @('localhost', '127.0.0.1')) {
      throw 'A nonlocal project is already configured in .env.local; it was left unchanged.'
    }
  }
  foreach ($setting in @{
    NEXT_PUBLIC_SUPABASE_URL = $apiUrl
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = $state.env.PUBLISHABLE_KEY
  }.GetEnumerator()) {
    $pattern = '(?m)^' + $setting.Key + '=.*$'
    $line = $setting.Key + '=' + $setting.Value
    if ($envText -match $pattern) { $envText = [regex]::Replace($envText, $pattern, $line) }
    else { $envText = $envText.TrimEnd() + "`n" + $line + "`n" }
  }
  Set-Content -LiteralPath $envPath -Value $envText.TrimEnd() -Encoding utf8
}
Write-Output "Local Supabase ($($state.runtime)): $apiUrl"
if ($Action -eq 'start') { Write-Output 'Public connection values written to ignored .env.local. Run npm run test:integration or npm run dev.' }
