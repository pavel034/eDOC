# Windows version of backup.sh, for a PC or Windows server running eDoc in Docker Desktop.
# Run from the folder with docker-compose.yml:  powershell -ExecutionPolicy Bypass -File deploy\backup.ps1
# Schedule it in Task Scheduler for a nightly backup.
param([string]$Project = "edoc", [string]$BackupDir = ".\backups", [int]$KeepDays = 30)
$ErrorActionPreference = "Stop"
$envVars = @{}
if (Test-Path .env) { Get-Content .env | Where-Object { $_ -match '^\s*([A-Z_]+)=(.*)$' } | ForEach-Object { $envVars[$Matches[1]] = $Matches[2] } }
$db = if ($envVars.POSTGRES_DB) { $envVars.POSTGRES_DB } else { "edoc" }
$user = if ($envVars.POSTGRES_USER) { $envVars.POSTGRES_USER } else { "edoc" }
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$abs = (Resolve-Path $BackupDir).Path

Write-Host "Backing up database $db"
docker compose -p $Project exec -T db pg_dump -U $user -d $db -Fc -f /tmp/edoc.dump
docker compose -p $Project cp db:/tmp/edoc.dump "$abs\edoc-db-$stamp.dump"
docker compose -p $Project exec -T db rm -f /tmp/edoc.dump

Write-Host "Backing up uploaded documents"
docker run --rm -v "${Project}_uploads:/data:ro" -v "${abs}:/backup" alpine tar czf "/backup/edoc-uploads-$stamp.tgz" -C /data .

Get-FileHash "$abs\edoc-db-$stamp.dump", "$abs\edoc-uploads-$stamp.tgz" -Algorithm SHA256 |
  ForEach-Object { "{0}  {1}" -f $_.Hash.ToLower(), (Split-Path $_.Path -Leaf) } | Set-Content "$abs\edoc-$stamp.sha256"

Get-ChildItem $abs -Filter "edoc-*" | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$KeepDays) } | Remove-Item
Write-Host "Done: $abs\edoc-*-$stamp.*"
