[CmdletBinding()]
param([Parameter(Mandatory)][string]$Setup,[Parameter(Mandatory)][string]$Sha256,[ValidateSet('Diagnostic','Upgrade','Fresh')][string]$Mode='Diagnostic',[string]$LegacySetup,[string]$LegacySha256,[string]$FixtureScript,[string]$ResourceManifest)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows' -or $env:GITHUB_REF -ne 'refs/heads/qa/v20-new-home-review-20261231'){throw 'Requires dedicated disposable GitHub-hosted Windows QA branch.'}
if($env:VECTRAIL_NSIS_QA -ne '1'){throw 'Dedicated NSIS QA job only'}
if($env:VECTRAIL_CACHE_DIR -or $env:EDITROOM_CACHE_DIR){throw 'Native acceptance must use default AppData'}
$qa=Join-Path ([IO.Path]::GetFullPath($env:RUNNER_TEMP)) ('VectrailNsisQA-'+[guid]::NewGuid().ToString('N'));New-Item -ItemType Directory -Path $qa | Out-Null;$dest=Join-Path $qa 'install';$roaming=[Environment]::GetFolderPath('ApplicationData');$profile=Join-Path $roaming 'Vectrail'
if([IO.Path]::GetFullPath($roaming) -ne [IO.Path]::GetFullPath($env:APPDATA)){throw 'Unexpected redirected AppData'}
foreach($p in @($profile,(Join-Path $roaming 'vectrail'),(Join-Path $roaming 'editroom'),(Join-Path $env:LOCALAPPDATA 'Programs\Vectrail'),(Join-Path $env:ProgramFiles 'Vectrail'))){if(Test-Path -LiteralPath $p){throw 'Existing product/profile found; refuse to run.'}}
if(Get-Process -Name Vectrail -ErrorAction SilentlyContinue){throw 'Existing Vectrail running; refuse.'}
# electron-builder 25.1.8: UUIDv5(appId, namespace 50e065bc-3134-11e6-9bab-38c9862bdaf3).
$guid='16dcd50e-de66-51cd-a5ad-18f0bf1e81c3'
$installKey='Software\'+$guid
$uninstallRoot='Software\Microsoft\Windows\CurrentVersion\Uninstall'
$uninstallKey=$uninstallRoot+'\'+$guid
function Get-RegistrationViews {
 foreach($hive in @([Microsoft.Win32.RegistryHive]::CurrentUser,[Microsoft.Win32.RegistryHive]::LocalMachine)){
  foreach($view in @([Microsoft.Win32.RegistryView]::Registry64,[Microsoft.Win32.RegistryView]::Registry32)){
   $root=[Microsoft.Win32.RegistryKey]::OpenBaseKey($hive,$view)
   try{
    $app=$root.OpenSubKey($uninstallKey,$false);$install=$root.OpenSubKey($installKey,$false)
    try{
     if($null -ne $app -or $null -ne $install){
      [pscustomobject]@{Hive=$hive;View=$view;HasUninstall=($null -ne $app);HasInstall=($null -ne $install);
       DisplayName=$(if($app){$app.GetValue('DisplayName')});DisplayVersion=$(if($app){$app.GetValue('DisplayVersion')});
       UninstallString=$(if($app){$app.GetValue('UninstallString')});QuietUninstallString=$(if($app){$app.GetValue('QuietUninstallString')});
       InstallLocation=$(if($install){$install.GetValue('InstallLocation')})}
     }
    }finally{if($app){$app.Dispose()};if($install){$install.Dispose()}}
   }finally{$root.Dispose()}
  }
 }
}
# An exact GUID match in either view or hive is a pre-existing product. Shared HKCU views
# may show the same registered record twice; do not interpret them as two installations.
if(@(Get-RegistrationViews).Count -ne 0){throw 'Existing Vectrail product GUID registration found; refuse.'}
# Also guard a prior Vectrail installation with an alternate GUID/custom display name.
foreach($hive in @([Microsoft.Win32.RegistryHive]::CurrentUser,[Microsoft.Win32.RegistryHive]::LocalMachine)){
 foreach($view in @([Microsoft.Win32.RegistryView]::Registry64,[Microsoft.Win32.RegistryView]::Registry32)){
  $root=[Microsoft.Win32.RegistryKey]::OpenBaseKey($hive,$view)
  try{$list=$root.OpenSubKey($uninstallRoot,$false);if($list){try{foreach($name in $list.GetSubKeyNames()){$entry=$list.OpenSubKey($name,$false);if($entry){try{if([string]$entry.GetValue('DisplayName') -match '^Vectrail(?:$|\s)'){throw 'Existing Vectrail display-name registration found; refuse.'}}finally{$entry.Dispose()}}}}finally{$list.Dispose()}}}finally{$root.Dispose()}
 }
}
Write-Host ('Runner image={0} version={1}; ImageOS={2}' -f $env:ImageOS,$env:ImageVersion,$env:RUNNER_OS)
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent());Write-Host ('OS={0}; 64-bit={1}; elevated={2}; scope=currentuser; tempLen={3}; destLen={4}; space={5}; nonASCII={6}' -f [Environment]::OSVersion.Version,[Environment]::Is64BitOperatingSystem,$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator),$env:TEMP.Length,$dest.Length,($dest -match '\s'),($dest -match '[^\x00-\x7F]'))
function Test-Exe([string]$Path,[string]$Expected){
 $p=(Resolve-Path -LiteralPath $Path).Path;if($Expected -notmatch '^[a-fA-F0-9]{64}$'){throw 'Independent trusted exact SHA256 required'};$actual=(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant();if($actual -ne $Expected.ToLowerInvariant()){throw 'Installer hash mismatch'}
 $f=[IO.File]::OpenRead($p);$r=[IO.BinaryReader]::new($f);try{if($r.ReadUInt16() -ne 0x5a4d){throw 'Not MZ'};[void]$f.Seek(60,[IO.SeekOrigin]::Begin);$offset=$r.ReadInt32();if($offset -lt 64 -or $offset -gt ($f.Length-6)){throw 'Invalid PE offset'};[void]$f.Seek($offset,[IO.SeekOrigin]::Begin);if($r.ReadUInt32() -ne 0x4550){throw 'Not PE'};$machine=$r.ReadUInt16()}finally{$r.Dispose();$f.Dispose()};Write-Host ('EXE={0}; bytes={1}; SHA256={2}; PE=0x{3:X4}; Authenticode={4}' -f [IO.Path]::GetFileName($p),(Get-Item -LiteralPath $p).Length,$actual,$machine,(Get-AuthenticodeSignature -LiteralPath $p).Status);return $p
}
function Show-Fault([string]$Exe,[datetime]$Since){
 $name=[IO.Path]::GetFileName($Exe);$found=0;try{$events=Get-WinEvent -FilterHashtable @{LogName='Application';Id=1000,1001;StartTime=$Since.AddSeconds(-2);EndTime=(Get-Date)} -ErrorAction Stop}catch{Write-Host 'Application fault event unavailable/no match';$events=@()}
 foreach($event in $events){$xml=[xml]$event.ToXml();$data=@{};foreach($item in $xml.Event.EventData.Data){if($item.Name){$data[[string]$item.Name]=[string]$item.'#text'}};if($event.Id -eq 1000 -and [IO.Path]::GetFileName($data.AppName) -ieq $name -and (-not $data.AppPath -or $data.AppPath -ieq $Exe)){$found++;Write-Host ('Event1000 app={0}; module={1}; exception={2}; offset={3}' -f $name,[IO.Path]::GetFileName($data.ModuleName),$data.ExceptionCode,$data.FaultingOffset)}elseif($event.Id -eq 1001 -and $data.EventName -eq 'APPCRASH' -and [IO.Path]::GetFileName($data.P1) -ieq $name){$found++;Write-Host ('Event1001 app={0}; module={1}; exception={2}; offset={3}' -f $name,[IO.Path]::GetFileName($data.P4),$data.P7,$data.P8)}};Write-Host "Matching fault events=$found (0 does not exclude crash)"
 foreach($werRoot in @((Join-Path $env:LOCALAPPDATA 'Microsoft\Windows\WER\ReportArchive'),(Join-Path $env:LOCALAPPDATA 'Microsoft\Windows\WER\ReportQueue'),(Join-Path $env:ProgramData 'Microsoft\Windows\WER\ReportArchive'),(Join-Path $env:ProgramData 'Microsoft\Windows\WER\ReportQueue'))){
  if(-not(Test-Path -LiteralPath $werRoot)){continue}
  foreach($d in @(Get-ChildItem -LiteralPath $werRoot -Directory -ErrorAction SilentlyContinue | Where-Object {$_.LastWriteTime -ge $Since.AddSeconds(-2) -and $_.Name -like '*Vectrail*'} | Select-Object -First 20)){
   $f=Join-Path $d.FullName 'Report.wer';if(-not(Test-Path -LiteralPath $f)){continue};if((Get-Item -LiteralPath $f).Length -gt 262144){continue}
   try{$lines=Get-Content -LiteralPath $f -ErrorAction Stop;if(-not($lines | Where-Object {$_ -ieq ('AppName='+$name) -or $_ -ieq ('AppPath='+$Exe)})){continue}
    $sig=@{};foreach($line in $lines){if($line -match '^Sig\[(\d+)\]\.(Name|Value)=(.*)$'){$sig[$matches[1]+'.'+$matches[2]]=$matches[3]}}
    foreach($k in $sig.Keys){if($k -notlike '*.Name'){continue};$field=$sig[$k];if($field -notin @('Fault Module Name','Exception Code','Exception Offset')){continue};$value=$sig[$k.Replace('.Name','.Value')];if($field -eq 'Fault Module Name'){$value=[IO.Path]::GetFileName($value)};if($value -match '^[a-zA-Z0-9_.+-]{1,120}$'){Write-Host ('WER {0}={1}' -f $field,$value)}}
   }catch{Write-Host 'Matching WER report unreadable; no raw report collected'}
  }
 }
}
function Invoke-Exact([string]$Exe,[string]$Arguments,[string]$Label){
 $start=Get-Date;$pi=[Diagnostics.ProcessStartInfo]::new();$pi.FileName=$Exe;$pi.Arguments=$Arguments;$pi.WorkingDirectory=$qa;$pi.UseShellExecute=$false;$pi.CreateNoWindow=$true;$child=[Diagnostics.Process]::Start($pi)
 try{if(-not $child.WaitForExit(180000)){& taskkill.exe /PID $child.Id /T /F | Out-Null;throw "$Label timeout; owned process tree stopped"};$exit=$child.ExitCode;$hex=[BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$exit),0).ToString('X8');Write-Host "$Label exit=$exit (0x$hex) durationMs=$([int]((Get-Date)-$start).TotalMilliseconds)";if($exit -ne 0){Start-Sleep -Seconds 5;Show-Fault $Exe $start;throw "$Label failed; no automatic retry"}}finally{$child.Dispose()}
}
function Assert-NoApp { if(Get-Process -Name Vectrail -ErrorAction SilentlyContinue){throw 'Vectrail process still running; stop gate'} }
function RegisteredApp { return @(Get-RegistrationViews) }
function Install([string]$Exe,[string]$Label,[string]$Version){
 Assert-NoApp
 # NSIS /D must be last and unquoted (even when the path includes spaces).
 Invoke-Exact $Exe "/S /currentuser /D=$dest" $Label;if(-not(Test-Path -LiteralPath (Join-Path $dest 'Vectrail.exe'))){throw 'No installed Vectrail executable'}
 $registered=@(RegisteredApp)
 $uninstallers=@(Get-ChildItem -LiteralPath $dest -File -Filter 'Uninstall*.exe');if($uninstallers.Count -ne 1){throw 'Expected exactly one installed uninstaller'}
 $expectedUninstall='"'+$uninstallers[0].FullName+'" /currentuser'
 if($registered.Count -lt 1){throw 'Expected exact product GUID registration not found in either registry view'}
 foreach($reg in $registered){
  # Log comparisons, never raw registry paths or values.
  Write-Host ("Registration hive={0}; view={1}; uninstall={2}; install={3}; displayNameMatches={4}; displayVersionMatches={5}; locationMatches={6}; uninstallerMatches={7}; quietUninstallerMatches={8}" -f $reg.Hive,$reg.View,$reg.HasUninstall,$reg.HasInstall,($reg.DisplayName -ceq "Vectrail $Version"),($reg.DisplayVersion -ceq $Version),($reg.InstallLocation -ieq $dest),($reg.UninstallString -ieq $expectedUninstall),($reg.QuietUninstallString -ieq ($expectedUninstall+' /S')))
  if($reg.Hive -ne [Microsoft.Win32.RegistryHive]::CurrentUser -or -not $reg.HasUninstall -or -not $reg.HasInstall -or $reg.DisplayName -cne "Vectrail $Version" -or $reg.DisplayVersion -cne $Version){throw 'Unexpected actual product GUID registration, scope or version'}
  if($reg.InstallLocation -ine $dest -or $reg.UninstallString -ine $expectedUninstall -or $reg.QuietUninstallString -ine ($expectedUninstall+' /S')){throw 'Actual HKCU install/uninstaller path or scope mismatch'}
 }
 if(-not($registered | Where-Object {$_.View -eq [Microsoft.Win32.RegistryView]::Registry64})){throw 'Expected x64 NSIS registration absent from native 64-bit view'}
 $versionInfo=(Get-Item -LiteralPath (Join-Path $dest 'Vectrail.exe')).VersionInfo;$expectedBinary=@($Version,($Version+'.0'));if($versionInfo.ProductVersion -notin $expectedBinary -and $versionInfo.FileVersion -notin $expectedBinary){throw 'Installed binary version mismatch'}
 $f=[IO.File]::OpenRead((Join-Path $dest 'Vectrail.exe'));$r=[IO.BinaryReader]::new($f);try{if($r.ReadUInt16() -ne 0x5a4d){throw 'Installed executable not MZ'};[void]$f.Seek(60,[IO.SeekOrigin]::Begin);$off=$r.ReadInt32();if($off -lt 64 -or $off -gt $f.Length-6){throw 'Installed executable PE offset invalid'};[void]$f.Seek($off,[IO.SeekOrigin]::Begin);if($r.ReadUInt32() -ne 0x4550 -or $r.ReadUInt16() -ne 0x8664){throw 'Installed executable not Windows x64'}}finally{$r.Dispose();$f.Dispose()}
 Write-Host "PASS actual HKCU registration/scope/path, Windows x64 executable version $Version"
 Assert-NoApp
}
function Uninstall {
 Assert-NoApp
 $un=@(Get-ChildItem -LiteralPath $dest -File -Filter 'Uninstall*.exe');if($un.Count -ne 1){throw 'Expected exactly one installed uninstaller'};$args='/S /currentuser';Invoke-Exact $un[0].FullName $args 'uninstall';for($i=0;$i -lt 60 -and ((Test-Path -LiteralPath (Join-Path $dest 'Vectrail.exe')) -or @(RegisteredApp).Count -ne 0);$i++){Start-Sleep -Seconds 1};if((Test-Path -LiteralPath (Join-Path $dest 'Vectrail.exe')) -or @(RegisteredApp).Count -ne 0){throw 'Installed app or HKCU registration not removed'};Assert-NoApp
}
$setupPath=Test-Exe $Setup $Sha256
if($Mode -eq 'Diagnostic'){Install $setupPath 'candidate clean install' '2.0.0';Write-Host 'NSIS clean install PASS; NOT upgrade/uninstall acceptance';return}
if(-not $FixtureScript -or -not(Test-Path -LiteralPath $FixtureScript)){throw 'Actual audited GUI fixture driver required. No file-only shortcut.'};$fixture=(Resolve-Path -LiteralPath $FixtureScript).Path
function Fixture([string]$Phase){& node $fixture $Phase (Join-Path $dest 'Vectrail.exe') $profile $qa;if($LASTEXITCODE -ne 0){throw "Fixture phase $Phase failed"}}
function Verify-ActualResources {
 if($env:VECTRAIL_FINAL_MATRIX -ne '1'){return}
 $native=Join-Path $dest 'resources/native-agent';$original=Join-Path $PWD 'release/win-unpacked/resources'
 $expected=@('native-agent/node.exe','native-agent/runtime.json','native-agent/worker.mjs','native-agent/THIRD_PARTY_NOTICES.txt','native-agent/NODE-LICENSE','app.asar')
 $manifest=$null
 if($ResourceManifest){
  $manifest=Get-Content -Raw -LiteralPath $ResourceManifest | ConvertFrom-Json -AsHashtable
  if($manifest.schema -ne 1 -or $manifest.files.Count -ne $expected.Count){throw 'Unexpected exact quarantined resource manifest'}
  foreach($rel in $expected){if($manifest.files[$rel] -notmatch '^[0-9a-f]{64}$'){throw 'Missing exact staged resource SHA256'}}
 }
 foreach($rel in $expected){
  $actual=Join-Path (Join-Path $dest 'resources') $rel
  if(-not (Test-Path -LiteralPath $actual -PathType Leaf)){throw 'Actual installed resource missing'}
  $want=if($manifest){$manifest.files[$rel]}else{(Get-FileHash -LiteralPath (Join-Path $original $rel) -Algorithm SHA256).Hash.ToLowerInvariant()}
  if((Get-FileHash -LiteralPath $actual -Algorithm SHA256).Hash.ToLowerInvariant() -ne $want){throw 'Installed resource differs from exact staged/built package'}
 }
 $node=Join-Path $native 'node.exe';& $node -e 'if(process.platform!=="win32"||process.arch!=="x64"||process.versions.node!=="24.15.0")process.exit(1)'
 if($LASTEXITCODE -ne 0){throw 'Installed native Node identity mismatch'}
 "VECTRAIL_VERIFIED_PACKAGED_NODE=$node" | Out-File -FilePath $env:GITHUB_ENV -Encoding utf8 -Append
 Write-Host 'PASS actual reinstalled native Node, worker, license and app.asar bytes equal package resources'
}
if($Mode -eq 'Fresh'){
 Install $setupPath 'verified fresh candidate clean install' '2.0.0'
 Fixture 'seed-v20-clean'
 Fixture 'seed-v20-dpapi'
 Uninstall
 Fixture 'verify-default-uninstall-preservation'
 Install $setupPath 'verified same candidate reinstall' '2.0.0'
 Fixture 'verify-reinstalled'
 Verify-ActualResources
 Write-Host 'Fresh 2.0 real install and default uninstall/reinstall preservation PASS; legacy upgrade not covered'
}
if($Mode -eq 'Upgrade'){
 if($LegacySha256.ToLowerInvariant() -ne '92c0cccabf4b62e8c6f4cf4eb0e1aacc82e4437c855d7d224ea4f625d2c6f120'){throw 'Expected official v1.3.2 release digest'}
 $old=Test-Exe $LegacySetup $LegacySha256
 Install $old 'legacy clean install' '1.3.2'
 Fixture 'legacy-seed'
 Install $setupPath 'real upgrade' '2.0.0'
 Fixture 'verify-upgraded'
 Fixture 'seed-v20-dpapi'
 Uninstall
 Fixture 'verify-default-uninstall-preservation'
 Install $setupPath 'reinstall' '2.0.0'
 Fixture 'verify-reinstalled'
 Verify-ActualResources
 Write-Host 'Upgrade and default uninstall/reinstall preservation PASS'
}
