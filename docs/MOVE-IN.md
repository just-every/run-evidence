# Move in to Evidence

Evidence reads each incumbent separately and makes no provider calls. The import tests use synthetic fixtures based on the published formats. Live tenant exports remain unverified. Keep credentials out of the source files and reconnect each source from **Connections** to start fresh observations.

## Vanta Documents

In Vanta, open **Documents → More options → Export All**. In Evidence, open **Move in** and upload the downloaded ZIP under **Vanta Documents ZIP**. Review the file paths, sizes and SHA-256 digests. Select **Save review for approval**, confirm the inventory and select **Approve and import**. [Vanta export guide](https://help.vanta.com/en/articles/14998654-exporting-your-data-from-vanta)

The ZIP and every document's original bytes and path are retained. After approval, select **Original exhibits** to download individual files. Evidence records the documents as imported history and leaves the proof desk unchanged. ZIP header metadata stays in the original ZIP. Vanta record IDs, owners, upload timestamps, control links and audit periods cannot be established from this export. Use the API pages import for available Vanta records and links.

The ZIP may have up to 150 entries, 20 MiB compressed, 25 MiB expanded and 10 MiB per file. Unsafe paths, duplicate paths, encrypted entries, links and damaged archives are refused before staging. Uploading the same bytes reopens the existing review. **Undo** removes its active links while retaining the original files and import history.

## Vanta People CSV

In **People → … → Export**, Vanta downloads a personnel CSV. Upload it directly to the Vanta move-in form or send it as the multipart `file` to `POST /api/import/vanta`. The owner uses the same review and approval steps as for API pages. Evidence reads UTF-8 CSV up to 2 MiB and 2,000 rows, with a name and an email column. It also accepts first and last name columns together. The review lists unusable rows individually. Every admitted personnel record keeps its original columns and values. Download the original bytes from the review. Use the active users response for sign-in access. [Vanta export guide](https://help.vanta.com/en/articles/14998654-exporting-your-data-from-vanta)

## Vanta and Secureframe API pages

Upload one ZIP per incumbent under **Move in**. It holds the API list responses exactly as returned, one JSON file per page, under `vanta/` or `secureframe/` (see **Supported export shapes** in the product for the folder layout), plus any downloaded files (`vanta/documents/<id>/files/<upload id>`, `secureframe/files/<evidence id>`) and an optional `export-info.json` with `exported_at`. A malformed page refuses the whole ZIP; a malformed record is refused alone.

The preview reconciles ten record classes separately: frameworks, controls and mappings; test history; policies with approval history and attestations; people; vendors; risks; access-review decisions; audit requests; trust-center and answer-library content; and original exhibits. Each shows what the export holds, what will be admitted, what is **unsupported** (a record the incumbent exports that Evidence cannot carry, with its reason) and what is **refused** (invalid or internally inconsistent, with its reason). Where an incumbent exports no records of a class, the preview names what is missing and the authorized API or manual route to bring it in.

People who share an email in the export, and people whose email already exists in People, are groups you decide (same person, different people, or link to the existing person). Each source record keeps its own ID. The Vanta account and subscription rules below are reviewed separately.

After approval the records are history: labeled imported, with the incumbent's name, original ids, original timestamps and the export date, never verified, never current proof and never counted as a source observation. **Export imported records** downloads them (JSON or CSV, audited); original exhibit bytes download with their SHA-256. **Undo** removes the live links and keeps the retained additions, the source ZIP and every later decision. Import custody travels in the Evidence archive.

### Vanta access and consent

Use the documented read-only Manage API responses below. Save the complete, unedited JSON responses as `page-1.json`, `page-2.json` and so on in their respective directories. For uploads, save the media response as bytes. Evidence uses a ZIP to carry these separate exports together. Vanta does not offer a single full-account download. [Vanta data export guide](https://help.vanta.com/en/articles/14998654-exporting-your-data-from-vanta)

| Source | ZIP path under `vanta/` | Destination |
| --- | --- | --- |
| [List people](https://developer.vanta.com/api-reference/people/list-people) | `people/` | Original name, lifecycle, employment, group and task data in People import history. Separate attestation rows retain acceptance by policy name. |
| [List active users](https://developer.vanta.com/api-reference/users/list-active-users) | `users/` | After owner approval, an active account can sign in as an Evidence member with its source name and email. Evidence adds a People entry of kind Other when needed because the users response has no employment type. |
| [List Trust Center subscribers](https://developer.vanta.com/api-reference/trust-centers/list-trust-center-subscribers) | `trust-centers/<slug>/subscribers/` | Verified subscribers arrive active for that center's audience and their documented groups. Their signup date and group IDs are kept. The API reports verification as a boolean. Evidence records when it admitted that source verification. |
| [List controls](https://developer.vanta.com/api-reference/controls/list-controls) and [List deactivated controls](https://developer.vanta.com/api-reference/controls/list-deactivated-controls) | `controls/` and `controls/deactivated/` | Control language, custom fields, owners and deactivation stay in imported history. The owner still chooses named proof and cadence for live controls. |
| [List documents](https://developer.vanta.com/api-reference/documents/list-documents), [uploads](https://developer.vanta.com/api-reference/documents/list-documents-uploads) and [links](https://developer.vanta.com/api-reference/documents/list-documents-links) | `documents/`, `documents/<id>/uploads/`, `documents/<id>/links/` | Retain document metadata and supplied original bytes with SHA-256. The receipt lists deleted files, missing bytes and external URLs with no file. |

Personnel alone do not authorize sign-in. The users response has no role or sign-in provider mapping, so new access is limited to Evidence member permissions. Former, inactive, upcoming and departed personnel, conflicting accounts and duplicate access addresses are reported. Shared mailboxes need a same-person decision for member activation. An existing People entry requires an explicit link to that person. Existing destination accounts keep their role and status. Importing a member creates no invitation, session, sign-in message or policy assignment.

Only Vanta's verified subscriber records are eligible. Existing destination consent is preserved, including withdrawals. Evidence creates separate categories for each Vanta Trust Center audience and group so that an import does not subscribe people to any other Evidence category. Imported audience names are private and visitors cannot select them on the public signup form. No confirmations, notifications or private Trust Center grants are created. Verify the export again before cutover to catch withdrawals and departures made after the file was captured.

Undo revokes access created by the import when it is still under the import's control. People entries, source records, original bytes and subscription consent history remain in custody.

### Agent HTTP workflow

An agent using an authorized owner session can stage the file and prepare the plan on the same origin. The owner reviews and approves the exact saved fingerprint. Request bodies and session credentials stay private.

1. Send `POST /api/import/vanta` as multipart form data with the ZIP in the `file` field. Keep the returned `review.id`.
2. Read `GET /api/import/<id>` for counts, identity conflicts and planned access. Read `GET /api/import/<id>/issues` for every issue, including reasons beyond the first 50 shown per class on the page.
3. Send `POST /api/import/<id>/mapping` with `{"mapping":{"identity":[]}}`, filling the array with a `group` and `decision` for every conflict. Use `separate` if the source cannot establish a match. Record the returned `review.fingerprint`.
4. On owner approval, send `POST /api/import/<id>/commit` with `{"approve":"commit","fingerprint":"<reviewed fingerprint>"}`. Send `POST /api/import/<id>/resume` with `{}` while the job is queued or applying. Stop on failure and keep the review ID.
5. Read the completed review and `GET /api/import/<id>/records` to reconcile the live records. The review reports actual active member status and active subscription categories. Every POST requires the installation origin in the `Origin` header.

The same Vanta API ZIP reopens its original review, and replaying an approved job adds no records, invitations or mail. The audit log records requests. An incomplete or inconsistent sequence of Vanta pages refuses the ZIP with the affected path. An unhandled resource or unmatched file appears in the receipt with a reason and remains in the retained original.

## Sprinto Controls report

In **Reports**, create a **Controls** report with **Control name**, **Status**, **Framework**, **Owner** and **Last checked**. Upload the original UTF-8 CSV under **Move in → Sprinto**. Review the counts, refused rows and columns retained only in the original CSV. Select **Save review for approval** and **Approve and import**. [Sprinto report builder](https://sprinto.com/features/reports/)

Evidence preserves those five fields as imported control history and retains the original CSV. Blank optional fields stay unknown. **Last checked** stays as written. Duplicate rows are refused. Uploading the same bytes reopens the existing review. The CSV can hold up to 2 MiB and 2,000 rows.

## Drata

## Before you start

Keep the original ZIP private and unmodified. The supported package contains `evidence_manifest.html` and shortened files directly under `Evidence/`. The manifest table has Requirement, Control, Original Path and Abbreviated Filename (/Evidence) columns.

Input is limited to 20 MiB, with at most 150 ZIP entries, 50 controls and 100 manifest rows. Total expanded bytes are limited to 25 MiB; each evidence file is at most 10 MiB and the manifest is at most 512 KiB. Unsupported layouts are refused rather than guessed.

## Check the ZIP

Open **Move in** in your own installation. Under Drata, choose the **Audit evidence ZIP**, then **Check Drata ZIP and review**.

The dry run shows control and evidence counts, files available and missing, unreferenced files and fingerprints for the package, manifest and available referenced files. At this stage, no controls or receipts have been admitted. The original ZIP is retained in custody.

## Review the mapping

For every source control, choose one of **Create plain control**, **Map to existing proof** or **Leave out**. A new control needs a plain-words name, named proof, group and cadence.

Assign historical covered dates to every included mapping. These dates are your claims, not dates verified or supplied by Drata. Source account and export and collection times remain unknown for this documented manifest shape. Evidence does not infer them from ZIP timestamps or filenames.

Review all counts, the reconciliation by record class, missing-file diagnostics (refused) and digests. Drata's evidence package holds controls and their files only, so every other class is named as not exported with its manual route. Missing files remain diagnostics and source records; they never receive a receipt. Unreferenced files remain in the retained original ZIP.

## Approve admission

After reviewing the mapping, select **Approve this import**, then **Approve and import** in your owner session. Approval applies to the exact prepared fingerprint. Use **Continue** if the import needs more than one batch.

Admitted receipts have imported origin. Their files, source paths, manifest relationships and package fingerprints retain their provenance. Imported historical coverage never satisfies a current proof gap or claims an observed control operated. Add native proof separately when you have it.

## Inspect history or undo

Open **Import history**, then the import's **Durable import journal** to inspect its progress and retained originals.

**Undo imported additions** removes active links admitted by that import. It preserves the original ZIP, manifest, immutable receipts, files, actors, provenance and approvals. It does not delete later native uploads, control edits or decisions. Repeated Undo or Continue actions resume the recorded reversal direction.

For exact parser limits and technical custody behavior, read [Drata evidence move-in](DRATA-IMPORT.md). Include import custody in your [Evidence archive](BACKUP-RESTORE.md).

## Comp AI

In the Comp AI auditor view, choose **Export All Evidence** and enable **Include raw JSON files** if you want structured automation runs. In Evidence, open **Move in → Comp AI**, upload the downloaded ZIP, and check the counts and any refused rows. Choose **Save review for approval**, then **Approve and import**. Check **Import history** to view or export the admitted records and download the original ZIP. [Comp AI export dialog](https://github.com/trycompai/comp/blob/333225283685cd4e1cc1c8b70df3c102a9530f59/apps/app/src/app/%28app%29/%5BorgId%5D/auditor/%28overview%29/components/ExportEvidenceButton.tsx)

Evidence reads the organization’s `manifest.json`, task summaries, attachments, automation reports and available run JSON. It keeps dates and source IDs and labels the records as imported history. The preview lists missing-file notices, failed task IDs, invalid or duplicate runs, and unrecognized files. The original manifest keeps any failure reasons. Structured run records omit evaluation reasons, logs, output, errors and detailed results. Those fields are in the original ZIP and in the complete automation JSON files downloadable from **Original exhibits** after approval. Uploading the same ZIP again opens the existing review. **Undo imported additions** unlinks the records and preserves the ZIP. Evidence accepts up to 20 MiB compressed, 25 MiB expanded, 10 MiB per file, 3,000 ZIP entries and 20,000 records. Compatibility was tested with invented exports matching Comp AI’s published exporter. [ZIP layout](https://github.com/trycompai/comp/blob/333225283685cd4e1cc1c8b70df3c102a9530f59/apps/api/src/trigger/evidence-export/export-organization-evidence.ts) [Run JSON shape](https://github.com/trycompai/comp/blob/333225283685cd4e1cc1c8b70df3c102a9530f59/apps/api/src/tasks/evidence-export/evidence-json-builder.ts)
