#!/usr/bin/env node
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { collectGitReport } from './private-collector/git.mjs'
import { collectLinuxRoot } from './private-collector/linux.mjs'
import { collectSemgrep } from './private-collector/semgrep.mjs'

const help = `Usage: node scripts/private-collector.mjs --origin URL --connection UUID --label LABEL (--repository PATH | --linux-root) [--scan-ai-sdks] [--verify-request UUID:COMMIT] [--rules LOCAL.yml]

Requires Node.js 22+, Git for repository reads, or Linux findmnt and lsblk
for root-volume encryption reads. Copy private-collector.mjs and the adjacent
private-collector/ directory together to install; no npm dependencies are needed.
Set EVIDENCE_COLLECTOR_TOKEN in the environment to the connection credential.
Credentials are never accepted on the command line. Use HTTPS; HTTP is permitted
only for localhost, 127.0.0.0/8 and ::1. Redirects are never followed.

One invocation reads one local repository or Linux root volume and sends one observation to
POST /collectors/{connection}/observations. Schedule invocations with cron using
an environment that securely supplies EVIDENCE_COLLECTOR_TOKEN, for example:
  */15 * * * * /usr/local/bin/node /opt/evidence/private-collector.mjs --origin https://evidence.example --connection UUID --label LABEL --repository /private/repository
For a Linux laptop, use --linux-root in place of --repository PATH and run
hourly (0 * * * *). Choose a Git schedule to meet the configured cadence.

Payload fields: revision=private-git/v1, outcome=complete, observedAt=ISO time;
resource.uniqueId and resource.displayName are LABEL. resource.attributes holds
branches (number of local branch refs), heads (distinct local branch commit IDs),
head (HEAD commit ID or null), latest_commit_at (HEAD commit time or null),
and bare (boolean). An unborn branch may have null HEAD/time and zero counts.
With --scan-ai-sdks, use a connection registered for AI SDK discovery
(private-git/v2). The collector reads the root package.json at the exact HEAD
commit and adds aiSdkScan with recognized dependency names or a fixed read
error. No file contents, version strings, repository path, authors, remote
URLs or Git diagnostics are sent. Git never fetches or writes.
For an approved branch request, add the verifier argument provided by Evidence.
The report then includes the request ID, expected commit and whether the exact
requested ref points to it. No other ref details are sent.
No repository path, author, remote URL, file names, file contents or Git
diagnostics leave the machine. Git never fetches or writes.

Unreadable repositories send outcome=failed, error=repository_unreadable,
revision and observedAt, with no resource. Source failures and delivery failures
exit nonzero; a delivered source failure never reports success.

With --rules, use a reviewed Semgrep connection and an installed Semgrep Community
Edition CLI. Scan one local directory using one local YAML rules file. Send the
registered label, scope and rule/file coverage digests, and each matching rule ID,
relative file path, first line, severity and match count. Source contents,
messages, rule bodies and scanner diagnostics stay local. ERROR, WARNING and
INFO map to high, medium and low; rules can set metadata.evidence_severity
to critical, high, medium or low. Run again on the same directory and rules to
verify a fix. Failed and incomplete scans cannot verify a fix.
The Linux profile uses revision=linux-root/v1 and sends only the enrolled
laptop label, read time and root_volume_encrypted (true or false). If root
encryption cannot be determined, it sends outcome=failed and
error=root_encryption_unreadable with no resource. Mounts, device names,
disk identifiers, other device settings and command diagnostics stay local.
`

function parseOptions(args) {
  let scanAiSdks = false
  const options = {}
  for (let i = 0; i < args.length; i++) {
    const key = args[i]
    if (key === '--linux-root' && !options[key]) { options[key] = true; continue }
    if (key === '--scan-ai-sdks') {
      if (scanAiSdks) throw new Error('arguments')
      scanAiSdks = true
      continue
    }
    const value = args[++i]
    if (!['--origin', '--connection', '--label', '--repository', '--rules', '--verify-request'].includes(key) || !value || value.startsWith('--') || Object.hasOwn(options, key)) throw new Error('arguments')
    options[key] = value
  }
  if (['--origin', '--connection', '--label'].some(key => !options[key]) || Boolean(options['--repository']) === Boolean(options['--linux-root'])) throw new Error('arguments')
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(options['--connection'])) throw new Error('arguments')
  if (!options['--label'].trim() || /[\u0000-\u001f\u007f]/.test(options['--label'])) throw new Error('arguments')
  const origin = new URL(options['--origin'])
  const loopback = origin.hostname === 'localhost' || origin.hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(origin.hostname)
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash || (origin.protocol === 'http:' && !loopback)) throw new Error('arguments')
  let verification
  if (options['--verify-request']) {
    const match = /^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}):([a-f0-9]{40}|[a-f0-9]{64})$/.exec(options['--verify-request'])
    if (!match) throw new Error('arguments')
    verification = { request: match[1], commit: match[2] }
  }
  if ((options['--linux-root'] && (scanAiSdks || verification || options['--rules'])) || (options['--rules'] && (scanAiSdks || verification))) throw new Error('arguments')
  return { origin, connection: options['--connection'], label: options['--label'], repository: options['--repository'], scanAiSdks, verification, rules: options['--rules'], linux: options['--linux-root'] }
}

export async function main(args = process.argv.slice(2)) {
  if (args.length === 1 && args[0] === '--help') {
    process.stdout.write(help)
    return 0
  }
  let options
  try { options = parseOptions(args) } catch {
    console.error('Invalid collector arguments. Use --help for usage; HTTPS is required except on loopback.')
    return 2
  }
  const token = process.env.EVIDENCE_COLLECTOR_TOKEN
  if (!token || !/^[A-Za-z0-9._~+\/-]+=*$/.test(token)) {
    console.error('Set EVIDENCE_COLLECTOR_TOKEN to the connection credential.')
    return 2
  }

  let observation
  const revision = options.linux ? 'linux-root/v1' : options.scanAiSdks ? 'private-git/v2' : 'private-git/v1'
  try {
    if (options.linux) {
      const attributes = await collectLinuxRoot()
      observation = { revision, outcome: 'complete', observedAt: new Date().toISOString(), resource: { uniqueId: options.label, displayName: options.label, attributes } }
    } else if (options.rules) observation = await collectSemgrep(options.repository, options.rules, options.label)
    else {
      const { attributes, aiSdkScan, verification } = await collectGitReport(options.repository, options.verification, options.scanAiSdks)
      observation = { revision, outcome: 'complete', observedAt: new Date().toISOString(), resource: { uniqueId: options.label, displayName: options.label, attributes }, ...(aiSdkScan ? { aiSdkScan } : {}), ...(verification ? { verification } : {}) }
    }
  } catch {
    observation = { revision, outcome: 'failed', observedAt: new Date().toISOString(), error: options.linux ? 'root_encryption_unreadable' : 'repository_unreadable' }
  }

  try {
    const response = await fetch(new URL(`/collectors/${options.connection}/observations`, options.origin), {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(observation),
      redirect: 'manual',
      signal: AbortSignal.timeout(30000),
    })
    // No untrusted response body or transport error is printed.
    if (!response.ok) {
      response.body?.cancel().catch(() => {})
      console.error(`Collector request failed (HTTP ${response.status}).`)
      return 1
    }
    await response.body?.cancel()
  } catch {
    console.error('Collector request failed; check the origin and network.')
    return 1
  }
  if (observation.outcome === 'failed') {
    console.error(options.linux ? 'Root-volume encryption could not be determined. Failure reported.' : options.rules ? 'Semgrep scan incomplete; failure reported.' : 'Repository unreadable; failure reported.')
    return 1
  }
  if (observation.aiSdkScan?.error) {
    console.error('Committed package.json unreadable; AI SDK scan failure reported.')
    return 1
  }
  console.log('Observation accepted.')
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main()
}
