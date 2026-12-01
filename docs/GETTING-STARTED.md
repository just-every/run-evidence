# Getting started

Evidence keeps audit evidence for one business. You write the controls, add proof and share selected records through an expiring review folder. A stored fingerprint proves unchanged bytes; it does not prove that a control operated or certify your business.

## Run Evidence on your computer

These commands work on macOS, Linux or Windows with WSL2.

First install the shared Run Edit Run command:

```sh
curl -fsSL https://runeditrun.com/install.sh | sh
```

Run the PATH line printed by the installer, then clone and start Evidence:

```sh
rer dev just-every/run-evidence
```

Git is required; rer brings Node and pnpm. If you already have Node 22 or later, `npx -y @runeditrun/rer dev just-every/run-evidence` is an alternative.

To start it again later, run `cd run-evidence && rer dev`.

`rer dev` installs the pinned dependencies, selects the required Node version, applies local migrations, prepares a local owner and starts the app. Open the private `RER_OPEN` link it prints on this computer. Keep this link private: it signs you in as the local owner.

## Confirm your installation

On **Finish setup**, review the owner name and email. Select **I confirm this owner account is ready to use.**, then **Finish setup**. The **Proof desk** is the main workspace.

To open an employee’s or contractor’s training and policy tasks without email, find the person in **People** and select **Create local invitation**. Copy the link into a private window or a fresh browser on this computer and select **Open my tasks**. The link works once and expires after 15 minutes. The learner session opens their own tasks for up to eight hours. Creating another link ends their previous local session.

No provider account is needed to run locally. To use your own mailbox as the local owner, run `rer install just-every/run-evidence`, then this from the checkout before the first launch:

```sh
rer setup --owner-email you@example.com
```

## Keep your first proof

1. On the Proof desk, use **Add a control**. Write what you do in plain words, choose a group, name the proof you want to keep and choose its cadence.
2. Open **Upload proof & view history** on that control.
3. Choose a nonempty file up to 10 MiB. State where it came from and its inclusive **Covered from (UTC)** and **Covered through (UTC)** dates.
4. Select **Store proof & issue receipt**. Open the receipt to inspect its SHA-256 fingerprint, attribution and covered period. Use **Download retained file** to retrieve the stored bytes.

Your installation starts empty. The examples on the public site are illustrations; Evidence does not seed business records for you.

## Stop and return

Stop the managed development server when you are done:

```sh
rer dev --stop
```

Run `rer dev` from the same checkout to return. A compatible repeat invocation reuses the running app and prints its addresses. Your local data stays in `.wrangler/state`; do not delete this directory to restart the app.

Next, read [Controls, proof and review folders](MAIN-FLOWS.md). Before moving or replacing an installation, read [Backup and restore](BACKUP-RESTORE.md).
