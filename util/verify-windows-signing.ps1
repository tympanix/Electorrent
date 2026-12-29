# Verifies the signed Squirrel.Windows release files in a directory.
param(
  [Parameter(Mandatory)] [string] $Directory,
  # Require a publicly trusted certificate. The SignPath test certificate is self-signed.
  [switch] $RequireTrusted
)

$ErrorActionPreference = 'Stop'

function Get-SingleFile([string] $Filter) {
  $files = @(Get-ChildItem -Path $Directory -Filter $Filter -File)
  if ($files.Count -ne 1) { throw "Expected one file matching $Filter, found $($files.Count)" }
  return $files[0]
}

$setup = Get-SingleFile 'electorrent-Setup-*.exe'
$package = Get-SingleFile 'electorrent-*-full.nupkg'
$releases = Get-SingleFile 'RELEASES'

$temp = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid())
try {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::ExtractToDirectory($package.FullName, $temp)

  $files = @(
    $setup.FullName
    Join-Path $temp 'lib/net45/Electorrent.exe'
    Join-Path $temp 'lib/net45/Electorrent_ExecutionStub.exe'
  )

  $thumbprints = foreach ($file in $files) {
    $name = Split-Path $file -Leaf
    $signature = Get-AuthenticodeSignature -LiteralPath $file
    if ($null -eq $signature.SignerCertificate -or $signature.Status -in 'NotSigned', 'HashMismatch') {
      throw "${name}: invalid signature ($($signature.Status))"
    }
    if ($RequireTrusted -and $signature.Status -ne 'Valid') {
      throw "${name}: signature is not trusted ($($signature.Status): $($signature.StatusMessage))"
    }
    Write-Host "${name}: $($signature.Status), signed by $($signature.SignerCertificate.Subject)"
    $signature.SignerCertificate.Thumbprint
  }
  if (@($thumbprints | Select-Object -Unique).Count -ne 1) {
    throw 'Files are signed with different certificates'
  }

  $hash = (Get-FileHash -LiteralPath $package.FullName -Algorithm SHA1).Hash
  $entry = Get-Content -LiteralPath $releases.FullName | Where-Object { $_ -match [regex]::Escape($package.Name) }
  if ("$entry" -notmatch $hash) { throw "RELEASES does not match the hash of $($package.Name)" }
  Write-Host "RELEASES matches $($package.Name)"
} finally {
  Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
}
