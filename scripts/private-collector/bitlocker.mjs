import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const probe = [
  "$ErrorActionPreference = 'Stop'",
  "if ($env:SystemDrive -notmatch '^[A-Za-z]:$') { exit 1 }",
  String.raw`$volumes = @(BitLocker\Get-BitLockerVolume -MountPoint $env:SystemDrive)`,
  'if ($volumes.Count -ne 1 -or $volumes[0].MountPoint -ne $env:SystemDrive) { exit 1 }',
  '[string]$volumes[0].ProtectionStatus',
].join('; ')

export async function collectBitLocker() {
  if (process.platform !== 'win32') throw new Error('bitlocker_unreadable')
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    key.toUpperCase() !== 'EVIDENCE_COLLECTOR_TOKEN'))
  const powershell = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const { stdout, stderr } = await execute(powershell, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', probe,
  ], { env, windowsHide: true, encoding: 'utf8', timeout: 15000, maxBuffer: 4096 })
  const status = stdout.trim()
  if (stderr.trim() || (status !== 'On' && status !== 'Off')) throw new Error('bitlocker_unreadable')
  return { protection_enabled: status === 'On' }
}
