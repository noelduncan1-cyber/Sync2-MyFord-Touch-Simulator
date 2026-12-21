# SYNC 2 host - Samantha SAPI TTS helper (Windows built-ins only, no admin).
# Spawned by server.js (tts/tts.js) as:
#   powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass `
#     -File sapi-tts.ps1 -Mode voices
#   powershell.exe ... -File sapi-tts.ps1 -Mode synth `
#     -TextFile <utf8.txt> -Out <file.wav> [-Rate 0] [-VoicePattern Samantha]
#
# Classic Voices "Samantha Compact" (installed on the Dell, one of 37 SAPI
# voices) is the target voice: it is the closest living relative of the
# Nuance Samantha the real SYNC 2 speaks with. Selection: voices whose
# name matches -VoicePattern (default 'Samantha'), preferring a name that
# also contains 'Compact', then the shortest name (plain before variants).
#
# Modes:
#   voices  One line of JSON on stdout:
#           {"voices":[{"name":..,"culture":..,"gender":..,"age":..,
#                       "description":..,"enabled":true},...],
#            "selected":"<name or null>"}
#           Exit 0 even when no Samantha exists (selected=null); the
#           server turns that into the graceful 501/fallback response.
#   synth   Renders -TextFile to a 22050 Hz 16-bit mono WAV at -Out
#           (same format family as the Nuance prompt files) and prints
#           one line of JSON: {"voice":"<name>","out":"<path>"}
#           Exit 3 when no matching voice is installed, 2 on bad usage,
#           1 on any other failure (message on stderr).
#
# Text travels via a UTF-8 file, never the command line, so quotes,
# apostrophes ("My iPhone") and newlines need no escaping.
param(
  [string]$Mode = 'voices',
  [string]$TextFile = '',
  [string]$Out = '',
  [int]$Rate = 0,
  [string]$VoicePattern = 'Samantha'
)
$ErrorActionPreference = 'Stop'

try {
  Add-Type -AssemblyName System.Speech
} catch {
  [Console]::Error.WriteLine('System.Speech unavailable: ' + $_.Exception.Message)
  exit 1
}

function Get-VoiceList($synth) {
  $list = @()
  foreach ($v in $synth.GetInstalledVoices()) {
    $info = $v.VoiceInfo
    $list += [PSCustomObject]@{
      name        = $info.Name
      culture     = $info.Culture.Name
      gender      = $info.Gender.ToString()
      age         = $info.Age.ToString()
      description = $info.Description
      enabled     = [bool]$v.Enabled
    }
  }
  return $list
}

function Select-TargetVoice($voices, $pattern) {
  $cands = @($voices | Where-Object {
    $_.enabled -and $_.name -match $pattern })
  if ($cands.Count -eq 0) { return $null }
  # Samantha Compact first, then any other Samantha; shortest name wins
  # ties so e.g. "Samantha" beats "Samantha (something extra)".
  $ranked = $cands | Sort-Object `
    @{ Expression = { if ($_.name -match 'Compact') { 0 } else { 1 } } }, `
    @{ Expression = { $_.name.Length } }, `
    @{ Expression = { $_.name } }
  return @($ranked)[0].name
}

$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $voices = Get-VoiceList $synth
  $selected = Select-TargetVoice $voices $VoicePattern

  if ($Mode -eq 'voices') {
    $payload = [PSCustomObject]@{
      voices   = @($voices)
      selected = $selected
    }
    [Console]::Out.WriteLine(($payload | ConvertTo-Json -Compress -Depth 4))
    exit 0
  }

  if ($Mode -ne 'synth') {
    [Console]::Error.WriteLine('unknown -Mode ' + $Mode + ' (want voices|synth)')
    exit 2
  }
  if (-not $TextFile -or -not $Out) {
    [Console]::Error.WriteLine('synth needs -TextFile and -Out')
    exit 2
  }
  if (-not $selected) {
    [Console]::Error.WriteLine(
      'no enabled SAPI voice matching /' + $VoicePattern + '/ among ' +
      $voices.Count + ' installed voices')
    exit 3
  }

  $text = [System.IO.File]::ReadAllText($TextFile,
            [System.Text.Encoding]::UTF8)
  if (-not $text.Trim()) {
    [Console]::Error.WriteLine('empty text')
    exit 2
  }

  $synth.SelectVoice($selected)
  if ($Rate -lt -10) { $Rate = -10 }
  if ($Rate -gt 10)  { $Rate = 10 }
  $synth.Rate = $Rate
  $synth.Volume = 100

  $fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(
    22050,
    [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
    [System.Speech.AudioFormat.AudioChannel]::Mono)
  $dir = [System.IO.Path]::GetDirectoryName(
           [System.IO.Path]::GetFullPath($Out))
  if ($dir -and -not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
  }
  $synth.SetOutputToWaveFile($Out, $fmt)
  try {
    $synth.Speak($text)
  } finally {
    # Flush/close the WAV (header sizes are finalised here).
    $synth.SetOutputToNull()
  }

  $payload = [PSCustomObject]@{ voice = $selected; out = $Out }
  [Console]::Out.WriteLine(($payload | ConvertTo-Json -Compress))
  exit 0
} catch {
  [Console]::Error.WriteLine('sapi-tts failed: ' + $_.Exception.Message)
  exit 1
} finally {
  $synth.Dispose()
}
