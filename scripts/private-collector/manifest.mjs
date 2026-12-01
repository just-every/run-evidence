import recognized from './ai-sdks.json' with { type: 'json' }

const path = 'package.json'
const sections = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)

export async function scanManifest(git, head) {
  if (!head) return { packages: [] }
  try {
    const entry = await git(['ls-tree', '-z', head, '--', path])
    if (!entry) return { packages: [] }
    // Ignore worktree files and reject symlinks, directories and submodules.
    const match = /^100(?:644|755) blob ([a-f0-9]{40}|[a-f0-9]{64})\tpackage\.json\0$/.exec(entry)
    if (!match) throw new Error()
    const size = Number(await git(['cat-file', '-s', match[1]]))
    if (!Number.isSafeInteger(size) || size <= 0 || size > 1024 * 1024) throw new Error()
    const bytes = await git(['cat-file', 'blob', match[1]], 'buffer')
    const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    if (!object(manifest)) throw new Error()
    const packages = new Set()
    for (const section of sections) {
      if (!Object.hasOwn(manifest, section)) continue
      const dependencies = manifest[section]
      if (!object(dependencies) || Object.values(dependencies).some(value => typeof value !== 'string')) throw new Error()
      for (const name of recognized) if (Object.hasOwn(dependencies, name)) packages.add(name)
    }
    return { packages: [...packages].sort() }
  } catch {
    return { error: 'manifest_unreadable' }
  }
}
