param([Parameter(Mandatory=$true)][int]$MainPid,[Parameter(Mandatory=$true)][string]$ExpectedExe)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows' -or $env:GITHUB_REF -notin @('refs/heads/qa/v20-new-home-review-20261231','refs/heads/qa/v20-external-only-r20-20270102') -or $env:VECTRAIL_NSIS_QA -ne '1'){throw 'Dedicated hosted synthetic test only'}
$expected=[IO.Path]::GetFullPath($ExpectedExe)
$rel=[IO.Path]::GetRelativePath($env:RUNNER_TEMP,$expected)
if($rel -notmatch '^VectrailNsisQA-[a-f0-9]{32}[\\/]install[\\/]Vectrail\.exe$'){throw 'Unexpected synthetic installation path'}
$main=Get-CimInstance Win32_Process -Filter "ProcessId = $MainPid"
if(-not $main -or -not [String]::Equals($main.ExecutablePath,$expected,[StringComparison]::OrdinalIgnoreCase)){throw 'Owned native main PID mismatch'}
function Assert-IsolationFlags($p) {
  if(-not $p.CommandLine){throw 'Cannot verify owned native process options'}
  if($p.CommandLine -match '(?i)(?:^|[\s"])--(?:no-sandbox|disable-gpu-sandbox)(?:[\s="]|$)' -or $p.CommandLine -match '(?i)--disable-features[=\s][^\r\n]*RendererCodeIntegrity'){throw 'Unsafe Chromium flags observed'}
}
Assert-IsolationFlags $main
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class VectrailQaToken {
 [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(uint flags,bool inherit,uint pid);
 [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr process,uint rights,out IntPtr token);
 [DllImport("advapi32.dll",SetLastError=true)] static extern bool GetTokenInformation(IntPtr token,int informationClass,IntPtr buffer,int len,out int required);
 [DllImport("advapi32.dll",SetLastError=true)] static extern bool IsTokenRestricted(IntPtr token);
 [DllImport("advapi32.dll",SetLastError=true)] static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
 [DllImport("advapi32.dll",SetLastError=true)] static extern IntPtr GetSidSubAuthority(IntPtr sid,uint index);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
 public static int[] Read(uint pid) {
  IntPtr p=OpenProcess(0x1000,false,pid), t=IntPtr.Zero,b=IntPtr.Zero;
  if(p==IntPtr.Zero) throw new Exception("Cannot read owned process token");
  try {
   if(!OpenProcessToken(p,8,out t)) throw new Exception("Cannot open owned process token for query");
   int n; GetTokenInformation(t,25,IntPtr.Zero,0,out n);
   if(n<16||n>65536) throw new Exception("Unexpected integrity information size");
   b=Marshal.AllocHGlobal(n);
   if(!GetTokenInformation(t,25,b,n,out n)) throw new Exception("Cannot read integrity level");
   IntPtr sid=Marshal.ReadIntPtr(b), countPtr=GetSidSubAuthorityCount(sid);
   if(countPtr==IntPtr.Zero) throw new Exception("Invalid integrity SID");
   int count=Marshal.ReadByte(countPtr);
   if(count<1) throw new Exception("Missing integrity RID");
   int rid=Marshal.ReadInt32(GetSidSubAuthority(sid,(uint)(count-1)));
   Marshal.FreeHGlobal(b);b=Marshal.AllocHGlobal(4);
   int appContainer;
   if(!GetTokenInformation(t,29,b,4,out n)) throw new Exception("Cannot inspect app container token");
   appContainer=Marshal.ReadInt32(b);
   return new int[]{rid,IsTokenRestricted(t)?1:0,appContainer};
  } finally {if(b!=IntPtr.Zero)Marshal.FreeHGlobal(b);if(t!=IntPtr.Zero)CloseHandle(t);CloseHandle(p);}
 }
}
"@
$renderers=@(Get-CimInstance Win32_Process -Filter "ParentProcessId = $MainPid" | Where-Object {$_.CommandLine -match '(?i)(?:^|\s)--type=renderer(?:\s|$)'})
if($renderers.Count -lt 1){throw 'No actual owned native renderer process found'}
$rows=@()
foreach($r in $renderers){
 if(-not [String]::Equals($r.ExecutablePath,$expected,[StringComparison]::OrdinalIgnoreCase)){throw 'Renderer executable mismatch'}
 Assert-IsolationFlags $r
 $token=[VectrailQaToken]::Read([uint32]$r.ProcessId)
 $row=[ordered]@{pid=$r.ProcessId;integrityRid=$token[0];restricted=($token[1] -eq 1);appContainer=($token[2] -eq 1)}
 $rows+=$row
 if($token[0] -ge 8192){throw 'Actual editor renderer does not have below-medium integrity'}
 if($token[1] -ne 1 -and $token[2] -ne 1){throw 'Actual editor renderer token is neither restricted nor app-container'}
}
[ordered]@{mainPid=$MainPid;unsafeFlags=$false;renderers=$rows}|ConvertTo-Json -Compress -Depth 5
