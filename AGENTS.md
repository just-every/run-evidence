# Evidence: agent instructions

Evidence is a Run Edit Run seed at just-every/run-evidence with the run site run-evidence.com.
Run commands from the seed root. Use the exact `@runeditrun/rer` version in
`package.json` for package-mode seeds. For example, run
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN dev` with the recorded pin.

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address and keep `RER_OPEN`, a sign-in credential, private to
the owner. Stop with `rer dev --stop` before building or verifying.

## Set up for a company

Run `rer install`, then `rer setup --answers PATH --non-interactive` with
a private mode-0600 JSON file keyed by `rer-setup.json`. Use the company's
approved details and owner mailbox. Keep answers, credentials and sign-in
links out of Git and logs. Use `rer dev` to check setup and sign-in locally.
Follow [bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md)
for handover and owner approvals.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. Run typecheck, the affected
journeys and `rer build`. Use the owner-approved account and settings for
`rer deploy`. After an authorized deployment, run `rer smoke` against that
environment and check the declared job and its cleanup. Use synthetic records
and local mail sinks during development. The owner handles provider sign-in
and payments.

## Take an update

Follow [take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md)
to merge the release tag and rehearse schema changes on restored data.
For a rer pin move, run `node /path/to/base/foundation/pin-move.mjs --to VERSION`
from the seed root. Review the reported migrations and run the door tests.
Regenerate the edition source lock after the last source or documentation change.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
and its declared conformance journey current with the rer pin. Enforce live
authority, scoped grants and consent at the server. Require native human
approval when the door declares it. Preserve audit and erasure guarantees.

Keep applied migrations byte-for-byte and put schema changes in new numbered
files. Back up before destructive work and rehearse restore in an empty
destination. Use the product’s signed-in move-in flow to review and reconcile
incoming records. Keep exports private and follow
[backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Evidence installation and data

- Follow README.md for setup and CONTRACT.md for product guarantees.
- In a private answers file set `OWNER_EMAIL`, `company.name` and optional
  `company.offers` entries with a `name`. Setup creates private monthly proof
  requirements on an empty desk. Existing controls and receipts retain custody.
- Preserve project, edition, package, Worker and D1 identities. Apply new
  numbered migrations in order and leave applied migration bytes intact.
- Enforce owner sessions and same-origin mutations inside every private HTTP
  handler. Agents can prepare proposals. Only the owner session approves sharing.
  See [MCP tools](docs/agents.md) and [folder approval](docs/AGENT-COMMANDS.md).
- Receipts are immutable facts. Imported records never establish that a control
  operated. Undo unlinks admitted imports while retaining original custody.
- For archive restore, start with an empty installation without company answers.
  Keep company answers, secrets, local state, archives and research out of public Git.
- Keep tests small, exercise public doors, and stay below 200. Run affected tests
  locally. CI runs Verify. Keep tests outside build and deploy.
- When source membership changes, stage the intended files and run
  `node scripts/generate-edition.mjs`, then
  `node scripts/edition-authoring/cli.mjs lock`. Scan the exact candidate with
  Base's publication scan before every public push, without exclusions.
- Follow the approved style specification for the run site and application.
