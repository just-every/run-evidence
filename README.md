<img src="public/brand/mark.svg" width="72" height="72" alt="">

# Evidence

Evidence is an MIT audit-evidence desk for one business: write controls, keep proof on cadence, see honest gaps, share an expiring auditor folder, and take your archive with you. A fingerprint proves unchanged bytes; it does not certify a business or prove a control operated.

## Run

Install Git, then install the shared command:

```sh
curl -fsSL https://runeditrun.com/install.sh | sh
```

Run the PATH line printed by the installer, then start Evidence:

```sh
rer dev just-every/run-evidence
```

If you already have Node 22 or later, `npx -y @runeditrun/rer dev just-every/run-evidence` is an alternative.

To start it again later, run `cd run-evidence && rer dev`.

`rer dev` also works from an existing checkout. Start it there to run the
branch you are editing. The installer supplies Node for the launcher itself.
The project still needs the exact runtime in `.node-version` and the pnpm
version in `package.json`. If either fetch fails but npm is available, follow
the pnpm fallback printed by `rer` and retry with the pinned Node on PATH, for
example `npm exec --yes --package=node@22.20.0 -- rer dev`. Keep that pnpm
directory on PATH for subsequent project commands in the same shell.

On Linux containers without an init that reaps orphaned processes, setup
can claim the owner and then fail while stopping its temporary server. Use the
container's init support or run `tini -s -- rer dev --foreground` with Tini
installed. A retry keeps the saved owner and database.

`rer dev` installs the pinned dependencies, selects Node 22.20.0, applies the D1 migrations, prepares a local owner and starts the app. Open its private `RER_OPEN` link on this computer, then confirm first-run setup. The installed `/` is the Lobby; the desk is `/app`. The printed `RER_SITE` address opens the run site and on-site guides. Keep that link private. Local sign-in uses the private owner link and sends no email; no Cloudflare or model account is needed. To use your own mailbox locally, run `rer install just-every/run-evidence`, then `rer setup --owner-email you@example.com` from the checkout before the first launch. Stop with `rer dev --stop`.

## Set up for a company

Pass a private answers file in the checkout to `rer setup --answers .rer/company-answers.json --non-interactive`. Set `OWNER_EMAIL` separately from the `company` object. Give `company.name`, a customer-facing `company.email` or `company.website`, and any `company.offers` as objects with a `name`. The Lobby uses the company name and links customers to that mailbox or website to ask for proof or a review folder. Staff sign in from the same Lobby.

The private proof desk starts with a monthly delivery-record review and named checklist for each distinct offer. When no offers are supplied, it starts with a monthly customer-record access review. The desk reports the actual proof gap and the setup audit records who prepared the requirements. Authorized staff can add real proof immediately. The owner decides what to share or publish. A populated desk keeps its existing controls.

Restore an Evidence archive into a separate empty installation set up without company answers. The archive carries its original controls, requirements and audit history.

## Adapt Evidence

Start with the [adaptation guide](docs/ADAPT-EVIDENCE.md) for branding, control
scope, cadence defaults and rehearsing upgrades with a private archive. The
[Harbour & Vine example](examples/harbour-and-vine/README.md) shows all three
settings in a two-venue business.

## Run site and guides

`rer build --site` builds the marketing homepage, `/run`, and the guides selected in `src/site/docs/pages.ts`. The site is independent of your private installation and contains no business records. `rer dev` prints its local `RER_SITE` address. The main “Run Evidence” action opens the installation instructions at `/run`.

The [getting started guide](docs/GETTING-STARTED.md) introduces the owner journey; the other on-site guides cover controls and proof, review folders, moving in, archive backup and restore, and agent preparation. The public run site is at https://run-evidence.com and deploys automatically from `main` through GitHub Actions.

## Use the desk

1. **Controls and proof.** Add a control in plain words, select a group, name the proof and pick its cadence. Open “Upload proof & view history,” choose a nonempty file up to 10 MiB, state its source and inclusive UTC covered dates, then store it. Open the receipt and download the retained bytes. An explicit replacement retains the old receipt and file.
2. **Gaps.** Select a date on the proof desk. Each requirement shows covered, due soon, overdue, missing, superseded-only or unavailable bytes. These states describe recorded proof, not compliance. Imported artifacts are supplied history and do not establish current coverage.
3. **Auditor folder.** Open Review folders, select controls, covered dates and a future expiry. Copy the one-time link and open it in a separate private browser. Every matching receipt, including superseded history, is shared. Inspect before sharing. Close the folder to revoke future access; downloaded files cannot be recalled. Access history stays owner-only.
4. **Archive.** Open Yours, export the archive and retain it privately. In a separate empty installation, upload it for a dry run, then confirm restore. Records and available exhibit bytes return, including original actor attribution. Restored folders stay closed and credentials are excluded. Missing bytes are explicitly reported.
5. **Agent preparation.** Open Agent preparation, grant a prepare-only token, and give it to your agent privately. The [commands](docs/AGENT-COMMANDS.md) read the desk and propose an audit folder. Review the exact proposal in the app and approve or reject it. Only the owner session can issue the folder; decisions are recorded.
6. **Move in from Drata.** Open Move in, select an audit-evidence ZIP with its HTML manifest, and review the dry run and control mappings. Approve admission only after reviewing counts, missing files and digests. The batch journal records changes. Undo removes active import links while preserving original files, receipts and later decisions. [Supported shape and limits](docs/DRATA-IMPORT.md) distinguish documented-shape fixtures from a verified customer export.

For a second, empty installation, run `rer dev just-every/run-evidence --dir evidence-restore` for a separate directory. It selects a free port and has separate local state. Never reset your only copy to test restore.

The local archive CLI works with dev stopped:

```sh
rer run archive export --output /private/backups/evidence.evidence
rer run archive journal --output /private/backups/evidence-journal.json
```

Use a private backup directory. Restore from a separate
installation with an empty Evidence database and exhibit bucket. Destination
authentication may already exist. The v10 archive streams records and files
with no aggregate size limit. See the [Evidence recovery guide](docs/BACKUP-RESTORE.md)
for the dry run, erasure-journal checks and confirmation. Base's generic
`rer export` is separate from this complete Evidence archive.

## Deploy

Use your own Cloudflare account with Workers, D1 and R2 enabled. Create a scoped API token that can manage these resources and their migrations. Configure an email delivery provider for hosted sign-in. The hosted setup supports RER managed mail, Resend, SendGrid and Cloudflare Email Sending. For a direct deployment, configure the plain `MAIL_PROVIDER` and `MAIL_FROM` variables in `deploy.json` under `vars` (and in `wrangler.jsonc` for local builds), using an address on your verified sender domain. These are public mail settings, not secret bindings; keep provider credentials in the deploy process environment. Managed packaging keeps its public mail settings. Managed hosting assigns the sender, relay URL and private installation credential. Assisted hosting asks for the selected provider credentials; Cloudflare Email Sending also needs `MAIL_ACCOUNT_ID`. Do not commit secrets or local state.

Create a private mode-0600 file outside the checkout with `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `OWNER_EMAIL` and the required `MAIL_API_KEY` for the selected provider. A credential injector may supply these values directly in memory instead of a file. For managed mail also provide `MAIL_RELAY_URL`; never put its private credential in `deploy.json`. Use a real owner mailbox for hosted sign-in. RER can generate the session and first-owner setup secrets; it retires the setup token after claiming the owner.

```sh
rer dev --stop
rer deploy --dry-run --env-file /absolute/path/to/private-deploy.env
rer deploy --environment production --env-file /absolute/path/to/private-deploy.env
```

The dry run builds and validates, then reads the target secret bindings using the supplied Cloudflare credentials. It does not deploy. The real command provisions D1 and R2, applies migrations, deploys the Worker and claims the first owner. Open the printed application address, sign in through the delivered email link and finish setup. Reuse the same environment and private deployment state for subsequent deployments. Builds and deployment do not run tests. This repository's validation uses local Cloudflare runtimes; live provider delivery is outside this first release's test boundary.

## Develop

```sh
rer build
rer run typecheck
rer run test:evidence
rer verify
```

Run touched test files during development; GitHub Verify runs all public-door checks. `tests/import.mjs` and `tests/agent.mjs` cover the new trust boundaries. Browser journeys use Chromium (`pnpm exec playwright install chromium`) at 1440 and 390. The integration checks use real local D1/R2, native sessions and the production HTTP handler. [ACCEPTANCE.md](ACCEPTANCE.md) is the first-release scope; [CONTRACT.md](CONTRACT.md) describes receipt and review semantics.

Local data is in `.wrangler/state`; credentials and runtime state are ignored. Research and acceptance screenshots are kept outside this public repository. No policy templates, framework mappings, certification, live collectors or payment features are included.

The product carries forward private Evidence revision `a65a3cbd193f35b9ab8a8a639fea430aeb6b110d`. Current Base runtime and import-kit source start at `4a7833932a723c203191e84f1de905d84e4cbf1c`; `base-copies.json` records exact copies, and historical migrations retain their original pins.

See [DEMO.md](DEMO.md) for local and hosted throwaway demos.
