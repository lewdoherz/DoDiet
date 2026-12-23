# Run as the signed-in account. Credentials and the key stay in its private local directory.
param([Parameter(Mandatory)][string]$Root, [switch]$ValidateOnly)
$ErrorActionPreference = 'Stop'
$Root = (Get-Item -LiteralPath $Root).FullName
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$taskName = 'DoDiet - monthly restore check'
# Multiple Node installations can be on PATH. Task Scheduler needs one absolute path.
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
if (![IO.File]::Exists($node)) { throw 'A local Node executable is required.' }
$script = Join-Path $Root 'App\scripts\drive-backup.js'
$settings = Join-Path $Root 'Checks\job.json'
foreach ($path in @($Root,$script,$settings)) {
    $obj = Get-Item -LiteralPath $path
    $acl = Get-Acl -LiteralPath $path
    $others = @($acl.Access | Where-Object {
        $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -ne $sid
    })
    if ($obj.LinkType -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid -or $others.Count) {
        throw 'Use a private local directory accessible only to the signed-in account.'
    }
}
if ((Get-TimeZone).Id -ne 'China Standard Time') { throw 'This schedule expects Windows to use Shanghai local time.' }
$xmlArgs = [Security.SecurityElement]::Escape(('"{0}" monthly "{1}"' -f $script,$settings))
$xmlNode = [Security.SecurityElement]::Escape($node)
$xml = @"
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Download and restore the latest encrypted DoDiet backup in isolation once each Shanghai calendar month.</Description></RegistrationInfo>
  <Triggers>
    <CalendarTrigger><StartBoundary>2025-01-01T10:00:00</StartBoundary><Enabled>true</Enabled>
      <ScheduleByMonth><DaysOfMonth><Day>1</Day></DaysOfMonth><Months>
        <January/><February/><March/><April/><May/><June/><July/><August/><September/><October/><November/><December/>
      </Months></ScheduleByMonth>
    </CalendarTrigger>
    <LogonTrigger><Enabled>true</Enabled><UserId>$sid</UserId><Delay>PT3M</Delay></LogonTrigger>
  </Triggers>
  <Principals><Principal id="User"><UserId>$sid</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable><RunOnlyIfNetworkAvailable>true</RunOnlyIfNetworkAvailable>
    <ExecutionTimeLimit>PT30M</ExecutionTimeLimit>
    <RestartOnFailure><Interval>PT30M</Interval><Count>3</Count></RestartOnFailure>
  </Settings>
  <Actions Context="User"><Exec><Command>$xmlNode</Command><Arguments>$xmlArgs</Arguments></Exec></Actions>
</Task>
"@
$service = New-Object -ComObject Schedule.Service
$service.Connect()
$folder = $service.GetFolder('\')
# TASK_VALIDATE_ONLY, TASK_CREATE and TASK_LOGON_INTERACTIVE_TOKEN.
$null = $folder.RegisterTask($taskName,$xml,1,$sid,$null,3)
if (!$ValidateOnly) {
    $null = $folder.RegisterTask($taskName,$xml,2,$sid,$null,3)
    $task = $folder.GetTask($taskName)
    if (!$task.Enabled -or !$task.Definition.Settings.StartWhenAvailable) { throw 'Check task registration.' }
    Write-Output 'Monthly check registered with catch-up.'
} else { Write-Output 'Task Scheduler accepted the check definition.' }
