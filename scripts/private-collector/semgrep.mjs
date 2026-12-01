import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const digest = value => createHash('sha256').update(value).digest('hex')
const severity = { CRITICAL: 'critical', HIGH: 'high', MEDIUM: 'medium', LOW: 'low', ERROR: 'high', WARNING: 'medium', INFO: 'low' }
const localPath = path => typeof path === 'string' && path.length <= 240 && !isAbsolute(path) &&
  !/[\\:\u0000-\u001f\u007f]/.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..')

export async function collectSemgrep(repository, rules, label) {
  const observedAt = new Date().toISOString()
  const base = { revision: 'private-semgrep/v1', observedAt, label }
  try {
    const cwd = await realpath(repository), config = await realpath(rules)
    if (!(await stat(cwd)).isDirectory() || !(await stat(config)).isFile() || !/\.ya?ml$/i.test(config)) throw new Error()
    const ruleBytes = await readFile(config)
    const scope = digest(JSON.stringify([cwd, digest(ruleBytes)]))
    // Keep the receiving credential, registry login, proxy settings and other
    // inherited secrets out of the scanner process. Only local rules are allowed.
    const env = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      LANG: 'C.UTF-8',
      SEMGREP_SETTINGS_FILE: '/dev/null',
      SEMGREP_SEND_METRICS: 'off',
    }
    const { stdout } = await execute('semgrep', [
      'scan', '--oss-only', '--config', config, '--json', '--strict', '--verbose', '--time',
      '--metrics=off', '--disable-version-check', '--disable-nosem', '--no-rewrite-rule-ids', '.',
    ], { cwd, env, timeout: 300000, maxBuffer: 16 * 1024 * 1024 })
    const scan = JSON.parse(stdout)
    if (!Array.isArray(scan.errors) || scan.errors.length || !Array.isArray(scan.results) ||
        !Array.isArray(scan.paths?.scanned) || !scan.paths.scanned.every(path => typeof path === 'string') ||
        !Array.isArray(scan.paths?.skipped) || !scan.paths.skipped.every(item => typeof item?.path === 'string') ||
        !Array.isArray(scan.time?.rules) || !scan.time.rules.every(rule => typeof rule === 'string') ||
        !Array.isArray(scan.time?.targets) ||
        !ruleBytes.equals(await readFile(config))) throw new Error()

    const normalize = path => typeof path === 'string' ? path.replace(/^\.\//, '') : ''
    const skipped = new Set(scan.paths.skipped.map(item => normalize(item?.path)))
    // Semgrep's scanned paths are shared across rules and languages. A file
    // can be scanned by a different rule after its language changes.
    const scanned = new Set(scan.paths.scanned.map(normalize).filter(path => localPath(path) && !skipped.has(path)))
    const checked = new Set()
    for (const target of scan.time.targets) {
      const path = normalize(target.path)
      if (!Array.isArray(target.match_times) || target.match_times.length !== scan.time.rules.length ||
          !target.match_times.every(Number.isFinite)) throw new Error()
      if (!scanned.has(path)) continue
      for (const [i, time] of target.match_times.entries()) {
        if (time > 0) checked.add(digest(JSON.stringify([path, scan.time.rules[i]])))
        if (checked.size > 1000) throw new Error()
      }
    }
    const groups = new Map()
    for (const result of scan.results) {
      const path = normalize(result.path), rule = result.check_id, line = result.start?.line
      const level = result.extra?.metadata?.evidence_severity ?? severity[result.extra?.severity]
      if (!localPath(path) || typeof rule !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,179}$/.test(rule) ||
          !Number.isSafeInteger(line) || line < 1 || !Object.values(severity).includes(level)) throw new Error()
      const key = JSON.stringify([path, rule])
      const group = groups.get(key) ?? { path, rule, line, severity: level, matches: 0 }
      if (group.severity !== level) throw new Error()
      group.line = Math.min(group.line, line)
      group.matches++
      groups.set(key, group)
    }
    const report = { ...base, outcome: 'complete', scope, filesScanned: scanned.size, checked: [...checked].sort(), findings: [...groups.values()] }
    if (scanned.size > 1000 || groups.size > 100 || Buffer.byteLength(JSON.stringify(report)) > 96000) throw new Error()
    return report
  } catch {
    return { ...base, outcome: 'failed', error: 'semgrep_incomplete' }
  }
}
