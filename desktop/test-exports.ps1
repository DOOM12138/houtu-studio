param([Parameter(Mandatory=$true)][string]$HostExe)
# Read-only native policy/filename checks against an explicitly supplied compiled host.
$ErrorActionPreference='Stop'
$assembly=[Reflection.Assembly]::LoadFrom([IO.Path]::GetFullPath($HostExe))
$type=$assembly.GetType('StudioWindow',$true)
$flags=[Reflection.BindingFlags]'NonPublic,Static,Instance'
$nameMethod=$type.GetMethod('ExportName',$flags)
$checks=0
function CheckName($name,$header,$path,$mime,$expected) {
 $actual=$nameMethod.Invoke($null,@($name,$header,('http://127.0.0.1:14317'+$path),$mime))
 if($actual -cne $expected){throw "Native filename mismatch: expected [$expected], actual [$actual]"}
 $script:checks++
}
CheckName '' '' '/api/workflows/fixture/assets/abcdef' 'image/png' 'abcdef.png'
CheckName 'portrait' '' '/api/desktop/downloads/fixture' 'image/jpeg' 'portrait.jpg'
CheckName 'portrait.jpeg' '' '/api/desktop/downloads/fixture' 'image/jpeg' 'portrait.jpeg'
CheckName 'portrait.png' '' '/api/desktop/downloads/fixture' 'image/jpeg' 'portrait.jpg'
CheckName '' '"diagnostics.zip"' '/api/logs/exports/fixture' 'application/octet-stream' 'diagnostics.zip'
CheckName 'diagnostics' '' '/api/logs/exports/fixture' 'application/octet-stream' 'diagnostics.zip'
CheckName 'attachment' '"attachment.webp"' '/api/desktop/downloads/fixture' 'application/octet-stream' 'attachment.webp'
CheckName 'CON' '' '/api/desktop/downloads/fixture' 'image/png' '_CON.png'
CheckName 'portrait:one' '' '/api/desktop/downloads/fixture' 'image/png' 'portrait_one.png'
CheckName 'sample' '' '/api/desktop/downloads/fixture' 'application/octet-stream' 'sample.bin'
CheckName 'sample' '"unsafe.bad|filter"' '/api/desktop/downloads/fixture' 'application/octet-stream' 'sample.bin'
# Uninitialized instance avoids windows, timers, browser profiles, or any application startup.
$window=[Runtime.Serialization.FormatterServices]::GetUninitializedObject($type)
$type.GetField('origin',$flags).SetValue($window,'http://127.0.0.1:14317')
$policy=$type.GetMethod('PermittedExport',$flags)
$id='12345678-1234-1234-1234-123456789abc'
$hash='a'*64
$cases=@(
 @("http://127.0.0.1:14317/api/logs/exports/$id",$true),
 @("http://127.0.0.1:14317/api/desktop/downloads/$id",$true),
 @("http://127.0.0.1:14317/api/workflows/$id/assets/${hash}?download=1",$true),
 @("http://127.0.0.1:14317/api/workflows/$id/assets/$hash",$false),
 @("http://127.0.0.1:14317/images/$id/source.png?download=1",$true),
 @("http://127.0.0.1:14317/api/health",$false),
 @("http://127.0.0.1:4317/api/logs/exports/$id",$false),
 @("https://example.invalid/api/logs/exports/$id",$false),
 @("http://user@127.0.0.1:14317/api/logs/exports/$id",$false),
 @('file:///C:/Windows/win.ini',$false),
 @('blob:http://127.0.0.1:14317/fixture',$false)
)
foreach($case in $cases){
 $actual=$policy.Invoke($window,@($case[0]))
 if($actual -ne $case[1]){throw ('Native URL policy mismatch: '+$case[0])}
 $checks++
}
# Native receipts must preserve known failure reasons without exposing paths from OS exceptions.
$errorMethod=$type.GetMethod('ExportError',$flags)
function CheckError($error,$expected) {
 $actual=$errorMethod.Invoke($null,@($error))
 if($actual -cne $expected){throw "Native error message mismatch: [$actual]"}
 if($actual.Contains('private-secret')){throw 'Native receipt leaked a private filesystem path'}
 $script:checks++
}
$failureType=$assembly.GetType('StudioWindow+ExportFailure',$true)
foreach($detail in @('本机文件返回 404，请从原步骤重新导出。','导出文件校验失败，请重新保存。','导出文件不完整，请重新保存。')){
 $failure=[Activator]::CreateInstance($failureType,$flags,$null,@($detail),$null)
 CheckError $failure $detail
}
CheckError ([UnauthorizedAccessException]::new('D:/private-secret/target.png')) '没有权限保存到所选位置，请选择其他文件夹。'
CheckError ([IO.IOException]::new('D:/private-secret/target.png',-2147024864)) '所选文件正被其他程序占用，请关闭文件或使用其他名称。'
CheckError ([IO.IOException]::new('D:/private-secret/target.png',-2147024784)) '所选磁盘空间不足，请清理空间或选择其他磁盘。'
CheckError ([IO.IOException]::new('D:/private-secret/target.png',-2147024713)) '所选位置已出现同名文件，请重新保存并确认覆盖。'
CheckError ([IO.IOException]::new('D:/private-secret/target.png',-2147024893)) '所选保存位置已不存在，请选择其他文件夹。'
CheckError ([IO.IOException]::new('D:/private-secret/target.png')) '无法写入导出文件，请检查保存位置和磁盘空间后重试。'
CheckError ([Exception]::new('D:/private-secret/target.png')) '导出失败，请检查保存位置后重试。'
# The host's close/update busy state includes both backend work and a native save/picker.
$work=$type.GetProperty('WorkInProgress',$flags)
foreach($state in @(@($false,$false,$false),@($true,$false,$true),@($false,$true,$true),@($true,$true,$true))){
 $type.GetField('busy',$flags).SetValue($window,$state[0])
 $type.GetField('exportInFlight',$flags).SetValue($window,$state[1])
 if($work.GetValue($window,$null) -ne $state[2]){throw 'Native busy state failed to protect an active export'}
 $checks++
}
[pscustomobject]@{result='PASS';nativeChecks=$checks;hostExe=[IO.Path]::GetFullPath($HostExe)} | ConvertTo-Json -Compress
