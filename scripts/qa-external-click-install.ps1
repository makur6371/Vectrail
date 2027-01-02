param([Parameter(Mandatory)][int]$AppPid)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_REF -ne 'refs/heads/qa/v20-external-only-r20-20270102'){throw 'Dedicated hosted QA only'}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root=[Windows.Automation.AutomationElement]::RootElement
$pidCondition=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$AppPid)
$buttonCondition=[Windows.Automation.AndCondition]::new([Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button),[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'安装'))
$deadline=(Get-Date).AddSeconds(16)
do{
 $windows=$root.FindAll([Windows.Automation.TreeScope]::Children,$pidCondition)
 foreach($w in $windows){
  if($w.Current.Name -notmatch '^安装外部 Agent / Install external Agent$'){continue}
  $b=$w.FindFirst([Windows.Automation.TreeScope]::Descendants,$buttonCondition)
  if($b -and $b.Current.IsEnabled){$b.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke();Write-Host 'Explicit synthetic QA approval of pinned download';return}
 }
 Start-Sleep -Milliseconds 250
}while((Get-Date) -lt $deadline)
throw 'Exact installer approval dialog could not be located; no blind click'
