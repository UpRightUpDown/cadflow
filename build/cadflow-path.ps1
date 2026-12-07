# Adds the folder holding the `cadflow` command line to the person's PATH, or takes it off again.
# The installer runs this (installer.nsh). It edits PowerShell-side because NSIS cuts strings at
# 1024 characters, which would cut a long PATH. Only the one entry changes: the rest of the value,
# its unexpanded %VARIABLES% and its registry type stay as they were.
param(
  [Parameter(Mandatory)][ValidateSet('add', 'remove')][string]$Action,
  [Parameter(Mandatory)][string]$Folder,
  # The key under HKEY_CURRENT_USER that holds Path. Tests point it elsewhere.
  [string]$Key = 'Environment'
)
$ErrorActionPreference = 'Stop'

$entries = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($Key)
try {
  $has = $entries.GetValueNames() -contains 'Path'
  $path = if ($has) { [string]$entries.GetValue('Path', '', 'DoNotExpandEnvironmentNames') } else { '' }
  $kind = if ($has) { $entries.GetValueKind('Path') } else { 'ExpandString' }
  $ours = { param($entry) $entry.TrimEnd('\') -eq $Folder.TrimEnd('\') }

  if ($Action -eq 'add') {
    if (@($path.Split(';') | Where-Object { & $ours $_ }).Count -gt 0) { exit 0 }
    # After a separator the PATH ends with, the entry keeps one after it, so removing it gives the value back.
    $new = if (-not $path) { $Folder } elseif ($path.EndsWith(';')) { $path + $Folder + ';' } else { $path + ';' + $Folder }
  } else {
    $new = (@($path.Split(';') | Where-Object { -not (& $ours $_) }) -join ';')
    if ($new -eq $path) { exit 0 }
  }
  if ($new) { $entries.SetValue('Path', $new, $kind) } else { $entries.DeleteValue('Path', $false) }
} finally {
  $entries.Close()
}
