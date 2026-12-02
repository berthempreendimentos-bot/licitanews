# Mantém o Windows acordado enquanto o vigia (processo -PaiPid) estiver rodando. A tela pode apagar.
param([int]$PaiPid)
Add-Type -Name Energia -Namespace Peppa -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint estado);'
# ES_CONTINUOUS (0x80000000) | ES_SYSTEM_REQUIRED (0x00000001): o sistema não suspende por inatividade.
while ($PaiPid -gt 0 -and (Get-Process -Id $PaiPid -ErrorAction SilentlyContinue)) {
  [Peppa.Energia]::SetThreadExecutionState(2147483649) | Out-Null
  Start-Sleep -Seconds 30
}
