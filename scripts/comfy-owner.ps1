param([int]$PidValue,[int]$PortValue)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$p=Get-CimInstance Win32_Process -Filter "ProcessId = $PidValue" -ErrorAction SilentlyContinue
if(!$p){'null';exit 0}
$listener=Get-NetTCPConnection -LocalPort $PortValue -State Listen -ErrorAction SilentlyContinue | Where-Object {$_.LocalAddress -eq '127.0.0.1'} | Select-Object -First 1
@{pid=$p.ProcessId;executable=$p.ExecutablePath;command=$p.CommandLine;createdAt=$p.CreationDate.ToUniversalTime().ToString('o');listenerPid=$listener.OwningProcess} | ConvertTo-Json -Compress
