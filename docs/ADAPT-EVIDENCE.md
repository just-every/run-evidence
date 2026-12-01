# Adapt Evidence for one business

Start with a branch in an existing Evidence checkout and run `rer dev` from
that checkout. The [Harbour & Vine example](../examples/harbour-and-vine/README.md)
shows a two-venue business using the extension points below.

## Set the name, colour and wording

`APP_NAME` and `PRIMARY_COLOR` are the installer branding answers in
`rer-setup.json`. Local setup reads and saves them in `src/branding.json`.
For an adaptation kept in Git, commit the business's name and six-digit hex
colour in that file. The installed Lobby, sign-in, setup and app chrome use
the configured name and primary action colour. Keep the project,
package, Worker, database and run-site identities as declared.

Restart dev to apply edits in an already configured checkout. If you rerun
`rer setup` in that checkout, saved installer answers take precedence over
source defaults. To use the new branding in that setup, put the matching
`APP_NAME` and `PRIMARY_COLOR` in a private JSON answers file with mode
`0600` and run `rer setup --answers PATH --non-interactive`.

Set `purpose` and `deskIntro` in `src/evidence-profile.json`. For a named
business, the claimed Lobby substitutes its name for `{deployment}` in
`purpose`. The Proof desk displays `deskIntro` underneath the page heading.
Restart the app after changing the profile. These files contain
public presentation settings. Keep staff details and private credentials in
the installation.

## Choose a scope category

Keep the seed's built-in control groups. Use `initialScope` in
`src/evidence-profile.json` for a business category that describes where a
control applies, such as a venue, warehouse or system. Set a `label` and
one to 25 distinct, single-line `choices` of up to 200 characters each. Set
`initialScope` to `null` to omit the create-form selector.

The desk saves a selected value as an attributed control-scope addition in
the same transaction as the control and its first requirement. The control
definition's **Scope** section manages later additions and removals with a
reason. The Proof desk displays scope at the selected UTC date and searches
control names, proof names, groups and scope values case-insensitively.
`GET /api/desk?date=YYYY-MM-DD&q=fitzroy` uses the same search with an
authenticated session. Scope values already recorded remain available if
the selector choices change.

Use **Export definitions and mappings (JSON)** on a control for a snapshot
of its current scope. Evidence restores controls from the complete archive.
The full Evidence archive preserves scope history and
its original actor attribution. A new kind of record outside existing scope
needs a migration and a portability change. See the archive registry and
schema in `src/evidence/archive/` and test export and restore together.

## Set the starting cadence

`defaultCadence` preselects a cadence in **Add a control** on the Proof desk.
Choose `daily`, `weekly`, `monthly`, `quarterly`, `semi-annual` or `annual`.
The owner can choose a different cadence before saving. Existing requirements
retain their recorded schedules. Use the requirement's **Renewal** form to
change one prospectively and record the reason. Weekly calendar periods run
Monday through Sunday in UTC.

## Back up and rehearse an upgrade

Commit your branding, profile, lockfile and migrations with the adapted
source. Stage intentional changes, regenerate the edition recipe and check
the source lock as described in [Operations](../OPERATIONS.md). Keep the
exact adaptation commit with the archive and latest erasure journal in the
private [recovery set](BACKUP-RESTORE.md). The archive carries scope and
selected cadences. The checkout carries the form options, wording and default
cadence.

1. Stop the original installation and make the archive and journal described
   in the recovery guide. Retain that checkout and its storage.
2. Create a new local worktree from your adapted commit. Fetch and merge the
   desired upstream Evidence revision there. Resolve any conflicts in the
   branding, profile and migrations, then regenerate the source lock.
3. From the worktree, run `rer install` and `rer setup` to prepare a separate
   local owner and empty D1 and R2 storage with the target migrations. Leave
   dev stopped for the archive commands. Dry-run and restore the archive with
   its journal using the recovery guide.
4. Start the upgraded worktree with `rer dev`. Verify the branding and new
   control default, search for a restored value, inspect its control export
   and compare a restored proof receipt's fingerprint. Also run the touched
   checks under **Develop** in the [README](../README.md).
5. Switch to the upgraded installation only after those checks pass. Keep the
   original stopped installation and matched recovery set until you have
   verified the cutover. If you roll back, preserve and reconcile any records
   added since the cutover. Use the latest erasure journal for a restore.
