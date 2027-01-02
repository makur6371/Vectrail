param([Parameter(Mandatory=$true)][ValidateSet('before-dependencies','after-dependencies','after-compile','after-packaging')][string]$Stage)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows' -or $env:GITHUB_REF -ne 'refs/heads/qa/v20-external-only-r20-20270102' -or $env:VECTRAIL_NSIS_QA -ne '1'){throw 'Dedicated hosted QA only'}
$roaming=[Environment]::GetFolderPath('ApplicationData')
if(-not [String]::Equals([IO.Path]::GetFullPath($roaming),[IO.Path]::GetFullPath($env:APPDATA),[StringComparison]::OrdinalIgnoreCase)){throw 'Unexpected redirected AppData'}
$locations=[ordered]@{'roaming/Vectrail'=(Join-Path $roaming 'Vectrail');'roaming/editroom'=(Join-Path $roaming 'editroom');'local/Programs/Vectrail'=(Join-Path $env:LOCALAPPDATA 'Programs\Vectrail');'programfiles/Vectrail'=(Join-Path $env:ProgramFiles 'Vectrail')}
$found=@()
foreach($pair in $locations.GetEnumerator()){if(Test-Path -LiteralPath $pair.Value){$found+=$pair.Key}}
Write-Host ('Pristine profile stage='+$Stage+' existing labels='+($found -join ','))
if($found.Count){throw 'Unexpected pre-existing profile/installation; no cleanup performed'}
