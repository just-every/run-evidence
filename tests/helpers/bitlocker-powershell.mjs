import assert from 'node:assert/strict'
import { mock } from 'node:test'

Object.defineProperty(process, 'platform', { value: 'win32' })
process.env.SystemRoot = 'C:\\Windows'

mock.module('node:child_process', {
 namedExports: {
  execFile(executable, args, options, callback) {
   assert.equal(executable, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
   assert.deepEqual(args.slice(0, 4), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'])
   assert.match(args[4], /Get-BitLockerVolume -MountPoint \$env:SystemDrive/)
   assert.match(args[4], /\.ProtectionStatus/)
   assert.ok(!Object.keys(options.env).some(key => key.toUpperCase() === 'EVIDENCE_COLLECTOR_TOKEN'))
   const status = process.env.BITLOCKER_FIXTURE
   if (status === 'unreadable') {
    callback(new Error('PowerShell diagnostic with private local details'))
    return
   }
   // execFile's promise resolves stdout and stderr.
   callback(null, { stdout: status + '\r\n', stderr: '' })
  },
 },
})
