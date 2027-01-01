# Disposable hosted Windows QA; only summarize exact QA processes and bounded
# WER metadata. No export of Event.Message, paths, minidumps, or environment.
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_REPOSITORY -ne 'makur6371/Vectrail' -or $env:GITHUB_REF -ne 'refs/heads/qa/v20-new-home-review-20261231'){throw 'Hosted QA only'}
$root=Join-Path $PWD 'qa-cache'
$diag=Join-Path $root 'full-pi-driver-diagnostic-report.json'
$files=@('full-pi-stage-progress.jsonl','full-pi-platform-progress.jsonl')
$records=@();$malformed=0
foreach($name in $files){
  $file=Join-Path $root $name
  if(Test-Path -LiteralPath $file -PathType Leaf){
    if((Get-Item -LiteralPath $file).Length -gt 1048576){throw 'Unexpected QA progress size'}
    foreach($line in (Get-Content -LiteralPath $file)){try{$records+=($line | ConvertFrom-Json -ErrorAction Stop)}catch{$malformed++}}
  }
}
if($records.Count -eq 0){Write-Host 'No Full Pi progress; prior native stages may have failed';return}
if(Test-Path -LiteralPath $diag){throw 'No overwrite Full Pi diagnostic'}
$starts=@($records | Where-Object {($_.event -eq 'driver-start' -or $_.event -eq 'child-start') -and $_.pid -gt 0 -and $_.at})
$exits=@($records | Where-Object {$_.event -eq 'child-exit'})
$wer=@();$status='not-observed'
if($starts.Count -gt 0){
  $earliest=($starts | ForEach-Object {[DateTimeOffset]::Parse($_.at).LocalDateTime} | Sort-Object | Select-Object -First 1).AddSeconds(-1)
  $latest=($records | Where-Object {$_.at} | ForEach-Object {[DateTimeOffset]::Parse($_.at).LocalDateTime} | Sort-Object | Select-Object -Last 1).AddSeconds(15)
  try{
    # Event 1000: exact named PID and event-time interval after this process start.
    $events=@(Get-WinEvent -FilterHashtable @{LogName='Application';ProviderName='Application Error';Id=1000;StartTime=$earliest;EndTime=$latest} -ErrorAction Stop)
    foreach($entry in $events){
      [xml]$xml=$entry.ToXml();$data=@{}
      foreach($part in $xml.Event.EventData.Data){if($part.Name){$data[[string]$part.Name]=[string]$part.'#text'}}
      $rawPid=$data['ProcessId'];if(-not $rawPid){continue}
      try {$pidValue=if($rawPid -match '^0x[0-9a-fA-F]+$'){[Convert]::ToInt64($rawPid.Substring(2),16)}else{[long]$rawPid}}catch{continue}
      $match=@($starts | Where-Object {$_.pid -eq $pidValue -and $entry.TimeCreated -ge [DateTimeOffset]::Parse($_.at).LocalDateTime.AddSeconds(-1)} | Sort-Object at -Descending | Select-Object -First 1)
      if($match.Count -ne 1){continue}
      $closed=@($exits | Where-Object {$_.pid -eq $pidValue -and $_.tag -eq $match[0].tag -and [DateTimeOffset]::Parse($_.at).LocalDateTime -ge [DateTimeOffset]::Parse($match[0].at).LocalDateTime} | Sort-Object at | Select-Object -First 1)
      if($closed.Count -eq 1 -and $entry.TimeCreated -gt [DateTimeOffset]::Parse($closed[0].at).LocalDateTime.AddSeconds(10)){continue}
      $app=$data['AppName'];$module=$data['ModuleName'];$exception=$data['ExceptionCode'];$offset=$data['FaultingOffset']
      $expectedApp=if($match[0].transport -eq 'system-curl' -and $match[0].event -eq 'child-start'){'curl.exe'}else{'node.exe'}
      if($app -ne $expectedApp){continue}
      $safeModule=if($module -match '^[A-Za-z0-9_.-]{1,100}$'){$module}else{'unknown'}
      $safeException=if($exception -match '^(0x)?[A-Fa-f0-9]{1,16}$'){$exception}else{'unknown'}
      $safeOffset=if($offset -match '^(0x)?[A-Fa-f0-9]{1,32}$'){$offset}else{'unknown'}
      $wer+=@{id=1000;at=$entry.TimeCreated.ToUniversalTime().ToString('o');pid=$pidValue;tag=$match[0].tag;app=$expectedApp;module=$safeModule;exception=$safeException;offset=$safeOffset}
    }
    $status=if($wer.Count -gt 0){'matched'}else{'no-matching-event'}
  }catch{$status='unavailable-or-no-event'}
}
$verifiedCount=@($records | Where-Object {$_.event -eq 'tarball-verified'}).Count
$stageVerified=(@($records | Where-Object {$_.event -eq 'offline-stage-verified'}).Count -eq 1)
$driverCompleted=(@($records | Where-Object {$_.event -eq 'driver-completed'}).Count -eq 1)
$fullReportExists=(Test-Path -LiteralPath (Join-Path $root 'full-pi-platform-report.json') -PathType Leaf)
$report=[ordered]@{schema=1;kind='diagnostic-only-not-qualification';recordCount=$records.Count;malformedLines=$malformed;verifiedTarballs=$verifiedCount;stageVerified=$stageVerified;driverCompleted=$driverCompleted;werStatus=$status;wer=$wer;childFailures=@($exits | Where-Object {$_.exitCode -ne 0 -or $_.deadline -or $_.signal});fullReportExists=$fullReportExists}
$json=$report|ConvertTo-Json -Depth 8
$bytes=[Text.UTF8Encoding]::new($false).GetBytes($json+[Environment]::NewLine)
$stream=[IO.File]::Open($diag,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try{$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()}
Write-Host ('Full Pi diagnostic only: '+($report | ConvertTo-Json -Compress -Depth 8))
