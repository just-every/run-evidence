import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execute = promisify(execFile)

export async function collectFileVault() {
  // The absolute path and fixed arguments keep the probe read-only. Do not
  // inherit the receiving credential or forward any command diagnostics.
  const { stdout } = await execute('/usr/bin/fdesetup', ['status'], {
    env: { LC_ALL: 'C' },
    encoding: 'utf8',
    timeout: 5000,
    maxBuffer: 4096,
  })
  switch (stdout.trim()) {
    case 'FileVault is On.': return { filevault_enabled: true }
    case 'FileVault is Off.': return { filevault_enabled: false }
    default: throw new Error('filevault_unreadable')
  }
}
