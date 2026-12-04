// The internal verification target, split into shards that CI runs in parallel
// (VERIFY_SHARD=core|custody|history|program|code|people|integrations|cloud|clouds|identity|trackers|browser|browser-data). Without a shard every step runs in order.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { configs as trackerProviders } from '../tests/helpers/tracker-matrix.mjs'
const shards = {
 core: [['rer', 'build', '--site'], ['node', 'tests/site.mjs'], ['pnpm', 'run', 'typecheck'], ['node', 'scripts/edition-authoring/cli.mjs', 'check'], ['node', 'scripts/generate-agent-docs.mjs', '--check'], ['node', 'scripts/library-check.mjs'], ['node', 'tests/ops.mjs'], ['node', 'tests/evidence.mjs'], ['node', 'tests/adaptation.mjs']],
 custody: [['node', 'tests/review.mjs'], ['node', 'tests/archive.mjs'], ['node', 'tests/secure.mjs']],
 history: [['node', 'tests/import.mjs'], ['node', 'tests/agent.mjs']],
 program: [['node', 'tests/open.mjs'], ['node', 'tests/program.mjs'], ['node', 'tests/api.mjs'], ['node', 'tests/private-collector.mjs'], ['node', 'tests/risk.mjs'], ['node', 'tests/report.mjs'], ['node', 'tests/readiness.mjs']],
 code: [['node','tests/github.mjs'], ['node', 'tests/uptime.mjs']],
 people: [['node', 'tests/policy.mjs'], ['node', 'tests/handover.mjs'], ['node', 'tests/roles.mjs'], ['node', 'tests/cadence.mjs'], ['node', 'tests/population.mjs'], ['node', 'tests/inventory.mjs'], ['node', 'tests/access.mjs'], ['node', 'tests/training.mjs'], ['node', 'tests/onboarding.mjs']],
 integrations: [['node', 'tests/work.mjs'], ['node', 'tests/security-issues.mjs'], ['node', 'tests/followup.mjs'], ['node', 'tests/trust.mjs'], ['node', 'tests/failure-notices.mjs'], ['node', 'tests/vulns.mjs'], ['node', 'tests/semgrep.mjs']],
 cloud: [['node', 'tests/cloud.mjs']],
 clouds: [['node', 'tests/clouds.mjs']],
 identity: [['node', 'tests/identity.mjs']],
 trackers: [['node', 'tests/trackers.mjs'], ['node', 'tests/trackers-browser.mjs'], ['node', 'tests/extended-programs-browser.mjs']],
 browser: [ ['node', 'tests/vendor-browser.mjs'], ['node', 'tests/program-documents-browser.mjs'], ['node', 'tests/period-agent-browser.mjs'], ['node', 'tests/ops-browser.mjs'], ['node', 'tests/email-link.mjs'], ['node', 'tests/browser.mjs'], ['node', 'tests/readiness-browser.mjs']],
 // Custody restore and inventory each start multiple clean installations. Keep
 // them separate from the other browser journeys within the same 15-minute cap.
 'browser-data': [['node', 'tests/review-browser.mjs'], ['node', 'tests/inventory-browser.mjs']],
}
const shard = process.env.VERIFY_SHARD
if (shard && !shards[shard]) { console.error(`Unknown VERIFY_SHARD ${shard}; use ${Object.keys(shards).join(', ')}.`); process.exit(2) }

const countOnly = process.argv.includes('--count-tests')
if (countOnly || !shard || shard === 'core') {
 // Count the journeys run by Verify. Each named scenario counts once per
 // provider, scripts without scenarios count as one, and node:test cases add
 // their own count. Nested steps, fixtures and standalone live probes do not.
 const files = Object.values(shards).flat()
  .filter(([command, file]) => command === 'node' && file.startsWith('tests/'))
  .map(([, file]) => file)
 const count = files.reduce((sum, file) => {
  const source = readFileSync(file, 'utf8')
  const scenarios = [...source.matchAll(/^\s*await scenario\((.*)$/gm)]
  const journeys = scenarios.reduce((total, [, declaration]) => {
   const trackerMatrix = file === 'tests/trackers.mjs' && declaration.startsWith('`${provider}:')
   return total + (trackerMatrix ? Object.keys(trackerProviders).length : 1)
  }, 0)
  const nodeTests = [...source.matchAll(/^\s*test\(/gm)].length
  return sum + Math.max(1, journeys) + nodeTests
 }, 0)
 console.log(`Verify runs ${count} counted tests across ${files.length} scripts.`)
 const cap = 200
 if (count >= cap) {
  console.error(`Verify must stay below ${cap} counted tests.`)
  process.exit(1)
 }
 if (countOnly) process.exit(0)
}

// The production build comes first in every shard: rer verify then serves it.
for (const [command, ...args] of [['pnpm', 'run', 'build'], ...(shard ? shards[shard] : Object.values(shards).flat())]) {
 console.log(`\n> ${[command, ...args].join(' ')}`)
 if(command==='pnpm'&&args.join(' ')==='run build')console.log('OPS-001: documented production build must succeed before journeys')
 const started = performance.now()
 const result = spawnSync(command === 'rer' ? 'pnpm' : command, command === 'rer' ? ['exec', 'rer', ...args] : args, { stdio: 'inherit', env: process.env })
 console.log(`> ${[command, ...args].join(' ')} finished in ${((performance.now() - started) / 1000).toFixed(1)}s (exit ${result.status ?? 1})`)
 if (result.status !== 0) process.exit(result.status ?? 1)
}
