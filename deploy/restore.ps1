# Windows version of restore.sh: restores a backup made by backup.ps1 / backup.sh, replacing the data of one eDoc installation.
#   powershell -ExecutionPolicy Bypass -File deploy\restore.ps1 -Dump backups\edoc-db-<stamp>.dump -Uploads backups\edoc-uploads-<stamp>.tgz
# Use -Project to restore into a separate copy (for a restore drill) instead of the live one.
param([Parameter(Mandatory = $true)][string]$Dump, [string]$Uploads = "", [string]$Project = "edoc", [switch]$Yes)
$ErrorActionPreference = "Stop"
$envVars = @{}
if (Test-Path .env) { Get-Content .env | Where-Object { $_ -match '^\s*([A-Z_]+)=(.*)$' } | ForEach-Object { $envVars[$Matches[1]] = $Matches[2] } }
$db = if ($envVars.POSTGRES_DB) { $envVars.POSTGRES_DB } else { "edoc" }
$user = if ($envVars.POSTGRES_USER) { $envVars.POSTGRES_USER } else { "edoc" }

$dumpPath = (Resolve-Path $Dump).Path
$stamp = (Split-Path $dumpPath -Leaf) -replace '^edoc-db-', '' -replace '\.dump$', ''
$sumFile = Join-Path (Split-Path $dumpPath) "edoc-$stamp.sha256"
if (Test-Path $sumFile) {
  foreach ($line in Get-Content $sumFile) {
    $hash, $name = $line -split '\s+', 2
    $file = Join-Path (Split-Path $dumpPath) $name
    if ((Test-Path $file) -and (Get-FileHash $file -Algorithm SHA256).Hash.ToLower() -ne $hash) { throw "Checksum does not match for $name; stopping" }
  }
}

if (-not $Yes) {
  $answer = Read-Host "This replaces ALL eDoc data in project '$Project' with $Dump. Type RESTORE to go on"
  if ($answer -ne "RESTORE") { Write-Host "Stopped"; exit 1 }
}

docker compose -p $Project up -d db
Start-Sleep -Seconds 5
docker compose -p $Project stop api worker web
docker compose -p $Project cp $dumpPath db:/tmp/restore.dump
docker compose -p $Project exec -T db pg_restore -U $user -d $db --clean --if-exists --no-owner /tmp/restore.dump
docker compose -p $Project exec -T db rm -f /tmp/restore.dump

if ($Uploads) {
  # Let Compose create the uploads volume (if new), so `docker compose down -v` removes it again.
  docker compose -p $Project create api
  $up = Resolve-Path $Uploads
  $dir = Split-Path $up.Path; $leaf = Split-Path $up.Path -Leaf
  docker run --rm -v "${Project}_uploads:/data" -v "${dir}:/backup:ro" alpine sh -c "find /data -mindepth 1 -delete && tar xzf /backup/$leaf -C /data && chown -R 1000:1000 /data"
}

docker compose -p $Project up -d
Write-Host "Restored into project '$Project'. Sign in, open System check, the dashboard and a few documents."
