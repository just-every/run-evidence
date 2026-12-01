# Saltmarsh Outdoor Co.

Saltmarsh sells hiking and camping gear online and dispatches from a small warehouse in Biddeford, Maine. The warehouse lead files receiving and dispatch checks. The installation owner reviews them and keeps access to exports and recovery.

From the Evidence checkout, stop dev if it is running, then activate the example:

```sh
cp examples/saltmarsh-outdoor/business.json business.local.json
rer dev
```

Finish setup with the private local owner link. The installed Lobby, sign-in and proof desk show the Saltmarsh name. The desk uses a dark green accent and warehouse wording. Under **Add a control**, choose **Warehouse operations**, enter `Check that damaged stock is quarantined`, name the proof `Receiving exception log` and select a weekly cadence. In the desk search, enter `warehouse operations`. From the control definition, **Export definitions and mappings (JSON)** shows `group_name: Operations` and `group_label: Warehouse operations`. The archive carries the stable group key, so keep the profile with the checkout to get the same wording after restore.

Open the requirement as the owner. The upload form defaults to **Sensitive** because stock exception logs can include shipping labels or staff details. Select **Standard** for proof designed to be shared, such as a redacted checklist. Classification on an existing receipt is a separate decision.

Create a second control, `Review storefront refund overrides`, with the **Access** group. Open the **Access** page, invite warehouse lead Rowan Ellis at `rowan@example.test`, and grant **Contributor** for **One control**, selecting the damaged-stock control. From the private dev browser, open `/signin` and switch to Rowan. Open the Proof desk to upload a synthetic receiving log. Rowan sees the assigned control and receipt history for ordinary proof. The refund control, retained-file downloads and the archive stay outside this grant. Revoke the grant on Access and try the previous requirement address again.

Use a disposable copy for [upgrade and recovery](../../docs/ADAPTING-EVIDENCE.md). Keep real logs, invitation material and recovery files outside Git.

## Release rehearsal

The repository had one published tag, `v0.1.0`. The rehearsal kept the Saltmarsh profile in a business-only `config/business.json` commit at that tag, then merged the newer branch candidate. Git kept the profile automatically. A separate rehearsal with business wording written directly into `src/evidence/view.ts` produced a content conflict there. Keep the release's renderer and move that wording to `deskIntro` in the profile.
