import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const singleDeviceFilesystems = new Set(['ext2', 'ext3', 'ext4', 'xfs', 'f2fs'])
const backingTypes = /^(part|lvm|mpath|raid\d+)$/

async function read(command, args) {
 const { stdout } = await exec(command, args, {
  env: { PATH: process.env.PATH, LC_ALL: 'C' },
  timeout: 5000,
  maxBuffer: 256 * 1024,
 })
 return stdout.trim()
}

function encrypted(node) {
 if (!node || !/^\d+:\d+$/.test(node['maj:min'])) return null
 if (node.type === 'crypt') return true
 const parents = node.children ?? []
 if (!Array.isArray(parents)) return null
 if (node.type === 'disk' && !parents.length) return false
 if (!backingTypes.test(node.type) || !parents.length) return null
 const states = parents.map(encrypted)
 if (states.includes(null)) return null
 return states.every(Boolean)
}

export async function collectLinuxRoot() {
 if (process.platform !== 'linux') throw new Error('Linux is required')
 const mount = await read('findmnt', ['--kernel', '--target', '/', '--noheadings', '--output', 'MAJ:MIN,FSTYPE'])
 const [device, filesystem] = mount.split(/\s+/)
 if (!/^\d+:\d+$/.test(device) || !singleDeviceFilesystems.has(filesystem) || mount.includes('\n')) throw new Error('Unsupported root mount')
 // Start at the mounted block device and follow only its backing devices.
 // A crypt device on another mount or below a sibling disk is irrelevant.
 const { blockdevices: devices } = JSON.parse(await read('lsblk', ['--json', '--inverse', '--output', 'NAME,TYPE,MAJ:MIN', '--', '/dev/block/' + device]))
 if (!Array.isArray(devices) || devices.length !== 1 || devices[0]?.['maj:min'] !== device) throw new Error('Root block device unreadable')
 const state = encrypted(devices[0])
 if (state === null) throw new Error('Root block ancestry unreadable')
 return { root_volume_encrypted: state }
}
