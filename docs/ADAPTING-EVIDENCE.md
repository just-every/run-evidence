# Adapt and upgrade Evidence

Treat the Evidence release as your upstream. Keep business settings in a file you can carry to a new checkout and keep business code changes in their own commits. The [Saltmarsh Outdoor Co. example](../examples/saltmarsh-outdoor/README.md) takes the settings path.

## Set up a business profile

From an existing checkout, run `rer dev` without a repository argument. Complete first-run setup in the private development browser. The installed Lobby is at `/`, the Proof desk at `/app` and the public run site has its own address.

Start with `examples/saltmarsh-outdoor/business.json`. Put the active profile at `business.local.json` in the checkout root. This file is ignored by Git and read when Vite starts or builds the app. Stop and restart dev after editing it and rebuild production output for the new settings. Keep the file with your organization's source or configuration backup. It is plain application configuration and must contain no secrets.

| Key | Effect |
| --- | --- |
| `name` | Installed Lobby, authentication and app name |
| `primaryColor` | Six-digit hex accent for the installed app buttons |
| `deskIntro` | Introductory text on the Proof desk |
| `groupLabels` | Display labels for existing groups. Keys are Access, Data, Change, People, Vendors, Operations and Governance |
| `ownerUploadSensitivity` | Initial owner upload choice, `standard` or `sensitive`. The uploader can change the choice before submitting |

Omitted settings use the installation's saved branding or the seed defaults. Group names used by storage, library controls and integrations stay stable. The create and edit forms, control card and search use the label. The individual control JSON is a reference export and carries both the stored `group_name` and the installation's display `group_label`. To move records, use the Evidence archive. It restores the stored group key and cadence, and the destination profile supplies the label. Copy `business.local.json` separately if the destination should use the same wording. A new stored group requires a schema change and matching archive readers. Remove the local file and restart to return to the setup branding and generic labels.

## Rehearse a release upgrade

1. Add the Evidence repository as an upstream remote in your business clone (skip this if it is already the upstream). Fetch with Git and select the published tag you intend to adopt.

   ```sh
   git remote add upstream https://github.com/just-every/run-evidence.git
   git fetch upstream --tags
   git tag --list 'v*' --sort=-version:refname
   ```

2. Record the business source SHA and target tag. Stop the source app and use the [offline backup commands](BACKUP-RESTORE.md#recover-offline-with-the-local-command) to export the archive and erasure journal. Keep those and the active profile in your private recovery set. The archive carries domain records and files. Source and build configuration travel separately.
3. In a separate worktree, merge the target tag into a rehearsal branch from your business revision. Replace `RELEASE_TAG` with the tag you chose.

   ```sh
   git worktree add -b upgrade-rehearsal ../evidence-upgrade HEAD
   cd ../evidence-upgrade
   git merge --no-ff RELEASE_TAG
   ```

   The ignored profile stays outside the merge. Files in a business-only directory merge cleanly when upstream has no changes there. Committing extra files to the seed checkout changes the edition's source inventory even after a clean merge. Regenerate the recipe and lock for a customized edition using AGENTS.md. For a profile-only adaptation, keeping its source copy outside the checkout lets you use the release's lock directly.

   Direct edits to shared source can conflict with the same upstream lines. Use `git status --short` and `git diff --name-only --diff-filter=U` to locate them. Keep the release's schema and archive readers together. Move supported customizations to the profile, reapply any remaining behavior against the new code, and stage resolved files. Use `git merge --abort` to discard an unresolved rehearsal.
4. Copy the saved profile into the rehearsal checkout. Run `rer install` and `rer setup --owner-email recovery-owner@example.test` for a fresh local installation, using the recovery owner's address. Keep the rehearsal app stopped while you dry-run and restore the archive with the journal. Start it and confirm the desk, records, retained file hashes and the intended teammate permissions. Restored authority must be re-established on the destination. See [Restore execution authority separately](BACKUP-RESTORE.md#restore-execution-authority-separately).
5. Run touched tests and the seed's verification in the rehearsal checkout. Keep the original source and recovery set while validating the target. Promote only after checking the restore against the source and rehearsing account and connector setup.

A never-launched worktree has no independent installation state yet. Run setup in that worktree before invoking its offline archive restore. Avoid using the source installation's `--state` path in the rehearsal.
