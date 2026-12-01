# Native auditor engagement API

The owner uses an authenticated native session and same-origin JSON requests to explicitly authorize each engagement. An auditor signs in using the invitation email link, then uses their own native session at the auditor API. A dedicated auditor identity has no owner or employee product access. Native auditor authorization does not configure Google, Entra or Okta sign-in; those providers remain in AUTH-001.

All mutations require an Origin header matching the installation. Responses are private and are never cached. Auditor grants expire at their exact UTC instant, may be revoked independently for each engagement, and are checked again before a response is returned. Only an owner can import requests, submit exhibits, grant access or close work. Auditors can read authorized period evidence and append comments and decisions; they cannot change evidence, controls or test results.

Use the installation origin before every route below. Replace brace parameters with the returned record identifier.

| Method | Owner route | JSON input or result |
| --- | --- | --- |
| POST | `/api/audit-engagements` | `name`, inclusive UTC `period_from` and `period_to` dates, and `control_ids` array. Returns the engagement. |
| GET | `/api/audit-engagements` | Lists engagements. |
| POST | `/api/audit-engagements/{engagement}/auditors` | `email`, `name`, `reason` and future UTC `expires_at`. Returns a grant identifier. A new dedicated identity receives a native invitation; an already active auditor reuses their sign-in. |
| POST | `/api/audit-engagements/{engagement}/auditors/{grant}/revoke` | `reason`. Revokes that grant; original submissions and decisions remain available to the owner. |
| POST | `/api/audit-engagements/{engagement}/requests` | `requests`: a JSON-encoded array, with 1 to 100 objects. Each has `title`, in-scope `control_id`, current `owner_person_id` from People, and UTC `due_date`. Validation admits the whole list or none. A one-row list creates one request. |
| POST | `/api/audit-engagements/{engagement}/requests/{request}/submissions` | `receipt_id`: an immutable receipt already uploaded to that request's control. Its entire covered interval must fit inside the engagement period. Every resubmission creates a new numbered revision. |
| POST | `/api/audit-engagements/{engagement}/requests/{request}/comments` | `body`. Retains an attributable owner reply. |
| POST | `/api/audit-engagements/{engagement}/requests/{request}/close` | `reason`. Requires the latest submission to have a latest auditor decision of accepted. |
| POST | `/api/audit-engagements/{engagement}/close` | `reason`. Requires at least one request and every request closed. Ends auditor access. |
| GET | `/api/audit-engagements/{engagement}` | Current request states, assignments, due dates, retained submissions, decisions, comments and period observations. |
| GET | `/api/audit-engagements/{engagement}/pack` | Audited JSON period-pack export, using the same evidence projection as the auditor API. |

| Method | Auditor route | JSON input or result |
| --- | --- | --- |
| GET | `/api/auditor/{engagement}` | Authorized engagement and request evidence. |
| GET | `/api/auditor/{engagement}/pack` | Same period-pack projection. |
| POST | `/api/auditor/{engagement}/requests/{request}/comments` | `body`. Appends an attributable comment to an open request. |
| POST | `/api/auditor/{engagement}/requests/{request}/decisions` | Exact latest `submission_id`, `state` of `accepted`, `rejected` or `needs-more`, and `reason`. A stale submission is refused. |
| GET | `/api/auditor/{engagement}/requests/{request}/receipts/{receipt}` | Download a submitted original as a sandboxed attachment. Unsubmitted and out-of-period receipts are refused. |
| GET | `/api/auditor/{engagement}/requests/{request}/observations/{observation}` | The selected control's in-period observation with source provenance. Other observations are refused. |

Period observations retain their result, observation time and original source reference. Connected sources identify the connector and account; a source-reported observation without a provider connection does not fabricate either value. Receipts include source, server receipt time, covered interval and SHA-256. The pack also lists approved exceptions intersecting the period. This request flow does not implement AUDIT-003's request-free sharing, Restricted detail level or stale-interval review. Independent request-free review decisions use the separate doors below.

Program readiness counts audit engagements and requests as records, with record links. Closing a request never creates a readiness pass. Open request assignments join the existing Handover page when their owner leaves, including the business-day window, single or bulk reassignment with a reason, and escalation. Assignments do not grant authentication.

Custody archives retain all engagement, request, receipt-reference, comment and decision records. Restored auditor grants are revoked, native sessions are not transferred, and sharing and mail remain behind the existing restore capability gates. The destination owner must explicitly authorize any new access.

Approved native authorization policy (ct, 23 October 2026 at 14:35Z): auditors use identities separate from People and existing non-auditor operators; only an owner grants access, with a recorded reason and expiry. The public-door journey also asserts refusal at non-audit product doors and at exact grant expiry; AUDIT-001 is complete for the native explicitly authorized API.


## Request-free selected revisions (AUDIT-003 foundation)

At creation an engagement accepts `detail_level` of Full (the default) or Restricted and a `hidden_attributes` array of attribute names. These settings are fixed for the engagement and retained by custody restore. Restricted request-free evidence uses one server projection for auditor reads, owner preview and period packs. Selected attribute values and repeated occurrences in prose are replaced with engagement-stable pseudonyms; hidden emails and resource identifiers remain consistent across shared tests. Original exhibit bytes are not released by this projection. Importing request evidence into a Restricted engagement remains refused; AUDIT-001 request evidence is a separate Full-detail capability. A different detail level requires a new engagement.

The following owner routes use the same native owner and origin checks as request administration:

| Method | Owner route | Input or result |
| --- | --- | --- |
| POST | `/api/audit-engagements/{engagement}/shares` | `kind` (control, test, policy or document), `subject_id` and required `reason`. Retains the selected definition or approved document revision. Tests must map to an in-scope control; controls must be in scope. Policies must be published and program documents approved. A record already actively shared returns 409. |
| POST | `/api/audit-engagements/{engagement}/shares/{share}/unshare` | Required `reason`. Ends access immediately and records the withdrawal, retaining its exact prior snapshot in owner custody. A later share is a new grant. |
| GET | `/api/audit-engagements/{engagement}/evidence` | Audited read-only preview of all active selected revisions. |
| GET | `/api/audit-engagements/{engagement}/evidence/{share}` | Same preview restricted to one active share. |

An authorized auditor reads the identical projection at `/api/auditor/{engagement}/evidence` or `/api/auditor/{engagement}/evidence/{share}`. Active grants and native sessions are rechecked after recording the view, and the selected shares are read again to fence a concurrent withdrawal. Unknown and withdrawn shares return 404. Auditor sessions cannot create or withdraw shares. The projection carries the detail level and an explicit coverage limitation.

This foundation exposes selected definitions, approved document revisions and in-period observations for explicitly shared Full-detail tests. It does not yet expose SLA histories, pseudonyms or complete period-history packs. The period pack now also includes selected revisions, fixed detail settings, independent decisions and replies under `shared_evidence`. The complete observation-history pack and auditor screens remain unbuilt. AUDIT-003 stays partial. Restored share records retain history but never reactivate restored auditor grants.

## Independent continuous-evidence decisions

An authorized auditor posts to `/api/auditor/{engagement}/evidence/{share}/decisions` with `state` of `accepted`, `flagged` or `not-applicable`, `reason`, and `expected_revision` (zero for a first decision). A flag requires a comment in `reason`; not-applicable requires a reason. Accepted permits an empty reason. The current revision must match; stale writes return 409. Each success appends a numbered immutable decision attributed to the actual native session. Active test, policy and approved document shares are eligible; a control share is not independently decidable. Grant expiry, revocation, session validity, engagement close-out and active sharing are checked inside the write. A withdrawn share cannot acquire another decision.

Only an owner posts to `/api/audit-engagements/{engagement}/evidence/{share}/replies` with the exact `decision_id` and required `body`. Replies append their own numbered history and retain the decision being answered. Both histories appear in the shared projection and the period pack, separate from request decisions, and survive restart and custody restore. Unsharing removes access to both histories from the auditor while retaining owner custody records. A restored grant remains revoked.

Program readiness and the board show the latest active flags, their auditor names and comments, with a link to the selected evidence and complete review history. Superseding a flag or withdrawing its share removes it from this current flag list. These flags count review records only: decisions never change test results, observations, criteria, mappings or readiness passes. The same projection includes original per-cycle SLA policies, event-time status, approved exception intervals and linked remediation. Later policy or source changes cannot rewrite an earlier cycle. A failure still open at period start carries in; a verified fix before the period appears only in the separately labeled history, without its out-of-period observations. Supporting exhibit metadata requires both a selected test mapping and engagement scope, with its whole covered interval inside the period.

## Request-free period observations

A shared test projection includes `observations` within the engagement's inclusive UTC dates. Each row retains its identifier, resource identifier, test revision, original criteria and evaluated values, result, reason, observation time, source reference, per-run library revision and connected provider and account where available. Missing source metadata remains null. A later passing source read never removes an earlier failure from this history. This projection does not reconstruct historical resource attributes from current records.

An authorized auditor may read one exact observation at `/api/auditor/{engagement}/evidence/{share}/observations/{observation}`. Another test's observation, an observation outside the period, or a withdrawn share returns 404. Shares and authority are read again after the view audit before returning data. Owner preview and period packs include the same observations. The owner test-detail API also includes the identifier of each latest observation, so clients can reference exact records.

A selected test with more than 5000 observations or more than 8 MiB of projected observation data is explicitly refused with 413; no truncated history is presented as complete. Choose a narrower engagement period. These are read bounds, not measured scale claims.

## Period revision, population and interval histories

Each selected Full-detail test also carries `criteria_revisions`, `library_revisions`, `population` and `intervals`. Revision lifetimes and population membership use inclusive `from` and exclusive `to` timestamps clipped to the engagement dates. Revision history includes accepted library changes with no intervening run and the revision already in force at the start; it never substitutes the installation's latest revision. Original observation criteria remain unchanged.

Population intervals retain historical attributes and source references from immutable resource versions. Additions, removal and restoration retain their dates. Prospective test exclusions end later membership without deleting earlier membership; observations outside that membership are omitted and their individual auditor reads return 404. Current attributes and later removals never reconstruct the period.

Unknown intervals cover missing observations, unknown source values and criteria changed without a matching run. An observation is stale after 1.5 times its recorded cadence. Intervals end no later than the product clock or the period end, so future time is never presented as historical coverage. A completed period has stable interval history across restart and custody restore. Owner preview and auditor reads use the same projection, including the period pack.

Each revision, population or interval read refuses more than 5000 required records or more than 8 MiB of output with 413. No truncation is presented as complete. Per-item SLA and exception history, pre-period remedies, Restricted detail and auditor screens remain AUDIT-003 gaps.

The auditor opens `/auditor/{engagement-id}` after native sign-in. Invitations return to that screen. The owner uses `/app/audit-engagements/{engagement-id}/preview` for a recorded, read-only view. Every displayed field comes from the same selected-evidence projection. The existing API doors retain exact observation refusals, versioned decisions and owner replies.

Additional public-door proof: `tests/review.mjs`, scenario "AUDIT-003 historical SLA cycles, exceptions, carry-in and pre-period remedies", via `tests/helpers/audit-remediation-journey.mjs`; `tests/engagement-browser.mjs` exercises Restricted evidence, preview, historical SLA and pre-period history at 1440 and 390. The existing request-free scenario additionally proves stable pseudonyms across tests, absence of hidden emails, field parity, unchanged readiness, pack parity, unsharing and restored custody.

## Sampling completed access reviews

The owner opens **Audit engagements** from **Review folders**, selects an engagement and opens **Access-review sampling settings**. Enabling sampling for a Full-detail engagement authorizes its auditors to see completed review summaries from the installation's register during the engagement period. The owner sets the scoped access-review control, current request owner and due date for new sample requests. Changes to the defaults apply to future requests.

The auditor opens the engagement and selects **Generate access-review population**. The snapshot uses completion time across the inclusive UTC dates and lists the exact review records, source references and manual provenance. Coverage refers to the local completion register. A still-open period, a register with no matching records or a result exceeding 250 records produces an incomplete snapshot. Select a seed and up to 25 records on a complete snapshot to open one evidence request per selected review. Within a snapshot, retrying with the recorded seed and size returns the existing requests. Generating a new snapshot allows a new selection. The pack retains every snapshot under `access_review_populations`, with its count, source query, retrieval time, gaps, recorded seed and request links.

| Method | Door | Input and result |
|---|---|---|
| POST | `/api/audit-engagements/{engagement}/access-review-sampling` | Owner supplies `control_id`, `owner_person_id`, `due_date` and `reason`. |
| POST | `/api/auditor/{engagement}/access-review-populations` | Generates a new immutable completion snapshot. |
| POST | `/api/auditor/{engagement}/access-review-populations/{population}/sample` | Accepts `seed` and `sample_size`. Reproduction orders records by the SHA-256 digest of the UTF-8 JSON pair `[seed, review_id]`, then by review ID to break ties. |
| POST | `/api/auditor/{engagement}/access-review-populations/{population}/non-occurrence` | Refuses incomplete snapshots and snapshots with completions. |
| GET | `/api/auditor/{engagement}/access-review-populations/{population}/export.csv` | Downloads the snapshot, including retrieval metadata, coverage gaps, source provenance, sample decisions and relative request links. The owner uses the equivalent route under `/api/audit-engagements`. |
| GET | `/api/auditor/{engagement}/requests/{request}` | Opens one request within the authorized engagement. The owner can use the equivalent `/api/audit-engagements/{engagement}/requests/{request}` door. |

Use **Download population CSV** on any snapshot in the auditor workspace or owner preview. The CSV includes one row per review and the auditor identifiers for generation and selection. An empty snapshot exports one row with its source and coverage and blank review and request fields. Values that could start spreadsheet formulas carry a leading apostrophe. Use the custody archive to transfer the full records, including the original text.
