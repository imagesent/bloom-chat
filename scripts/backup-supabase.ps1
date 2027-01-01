$ErrorActionPreference = 'Stop'

function Read-RequiredValue([string]$Prompt, [string]$DefaultValue = '') {
  if ($DefaultValue) {
    $value = Read-Host "$Prompt [$DefaultValue]"
    if (-not $value) { $value = $DefaultValue }
  } else {
    $value = Read-Host $Prompt
  }
  if (-not $value) { throw "$Prompt is required." }
  return $value.Trim()
}

function Escape-PgPassField([string]$Value) {
  return $Value.Replace('\', '\\').Replace(':', '\:')
}

function Set-PrivateDirectoryAcl([string]$Path) {
  $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
  $acl = Get-Acl -LiteralPath $Path
  $acl.SetAccessRuleProtection($true, $false)
  $rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
    $identity,
    [System.Security.AccessControl.FileSystemRights]::FullControl,
    [System.Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit',
    [System.Security.AccessControl.PropagationFlags]::None,
    [System.Security.AccessControl.AccessControlType]::Allow
  )
  $acl.SetAccessRule($rule)
  Set-Acl -LiteralPath $Path -AclObject $acl
}

$pgDump = Get-Command pg_dump -ErrorAction SilentlyContinue
$pgRestore = Get-Command pg_restore -ErrorAction SilentlyContinue
if (-not $pgDump -or -not $pgRestore) {
  throw 'PostgreSQL command-line tools pg_dump and pg_restore are required. Install PostgreSQL client tools, then open a new terminal.'
}

$hostName = Read-RequiredValue 'Supabase database host (use the dashboard Connect dialog)'
$port = Read-RequiredValue 'Database port' '5432'
$database = Read-RequiredValue 'Database name' 'postgres'
$username = Read-RequiredValue 'Database user (use the exact Connect dialog value)'
if ($port -notmatch '^\d{1,5}$' -or [int]$port -lt 1 -or [int]$port -gt 65535) {
  throw 'Database port must be a number from 1 to 65535.'
}

$securePassword = Read-Host 'Database password' -AsSecureString
$passwordPointer = [IntPtr]::Zero
$plainPassword = $null
$passDirectory = Join-Path $env:TEMP ('tropas-backup-' + [guid]::NewGuid().ToString('N'))
$passFile = Join-Path $passDirectory 'pgpass.conf'
$originalPassFile = $env:PGPASSFILE
$backupDirectory = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\backups'))
$backupPath = $null

try {
  $passwordPointer = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
  $plainPassword = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
  $pgPassLine = '{0}:{1}:{2}:{3}:{4}{5}' -f `
    (Escape-PgPassField $hostName),
    (Escape-PgPassField $port),
    (Escape-PgPassField $database),
    (Escape-PgPassField $username),
    (Escape-PgPassField $plainPassword),
    [Environment]::NewLine

  New-Item -ItemType Directory -Path $passDirectory | Out-Null
  Set-PrivateDirectoryAcl $passDirectory
  [System.IO.File]::WriteAllText(
    $passFile,
    $pgPassLine,
    (New-Object System.Text.UTF8Encoding($false))
  )
  $env:PGPASSFILE = $passFile

  if (-not (Test-Path -LiteralPath $backupDirectory)) {
    New-Item -ItemType Directory -Path $backupDirectory | Out-Null
  } elseif ((Get-Item -LiteralPath $backupDirectory).Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
    throw 'The backups path is a link or mount point; choose a normal local workspace folder.'
  }
  Set-PrivateDirectoryAcl $backupDirectory

  $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $suffix = [guid]::NewGuid().ToString('N').Substring(0, 8)
  $backupPath = Join-Path $backupDirectory "tropas-db-$timestamp-$suffix.dump"

  & $pgDump.Source `
    '--no-password' `
    '--format=custom' `
    '--no-owner' `
    '--no-acl' `
    '--file' $backupPath `
    '--host' $hostName `
    '--port' $port `
    '--username' $username `
    '--dbname' $database
  if ($LASTEXITCODE -ne 0) {
    throw "pg_dump failed with exit code $LASTEXITCODE."
  }
  if (-not (Test-Path -LiteralPath $backupPath) -or (Get-Item -LiteralPath $backupPath).Length -eq 0) {
    throw 'pg_dump completed without creating a valid backup file.'
  }

  & $pgRestore.Source '--list' $backupPath | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw 'The backup archive could not be verified by pg_restore.'
  }

  Write-Output "Database backup created and verified: $backupPath"
  Write-Output ('Archive size: {0:N2} MB' -f ((Get-Item -LiteralPath $backupPath).Length / 1MB))
  Write-Warning 'Keep this file private. It contains database data; it is not encrypted and is not uploaded anywhere.'
  Write-Warning 'Storage file contents are not in a database dump; only their database metadata is included.'
} catch {
  if ($backupPath -and (Test-Path -LiteralPath $backupPath)) {
    Remove-Item -LiteralPath $backupPath
  }
  Write-Error $_
  exit 1
} finally {
  if ($originalPassFile) {
    $env:PGPASSFILE = $originalPassFile
  } else {
    Remove-Item Env:PGPASSFILE -ErrorAction SilentlyContinue
  }
  if (Test-Path -LiteralPath $passFile) {
    Remove-Item -LiteralPath $passFile -Force
  }
  if (Test-Path -LiteralPath $passDirectory) {
    Remove-Item -LiteralPath $passDirectory -Force
  }
  if ($passwordPointer -ne [IntPtr]::Zero) {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
  }
  $plainPassword = $null
}
