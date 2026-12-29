# Turns text into speech with the voices built into Windows.
#   -Action voices          lists them
#   -Action speak -Out f    writes a WAV file. The text, voice and speed come from the environment.
param([ValidateSet('voices','speak')][string]$Action = 'voices', [string]$Out = '')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
$voices = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices
if ($Action -eq 'voices') {
  $first = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::DefaultVoice.Id
  ConvertTo-Json -Compress -InputObject @($voices | ForEach-Object { @{ id = $_.Id; name = $_.DisplayName; language = $_.Language; first = ($_.Id -eq $first) } })
  exit 0
}
$speaker = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$voice = $voices | Where-Object { $_.Id -eq $env:SB_VOICE } | Select-Object -First 1
if ($voice) { $speaker.Voice = $voice }
$speaker.Options.SpeakingRate = [double]::Parse($env:SB_RATE, [Globalization.CultureInfo]::InvariantCulture)
# PowerShell can't wait for a Windows Runtime call by itself.
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
$job = $asTask.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream]).Invoke($null, @($speaker.SynthesizeTextToStreamAsync($env:SB_TEXT)))
[void]$job.Wait()
$from = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($job.Result)
$to = [System.IO.File]::Create($Out)
$from.CopyTo($to); $to.Close()
