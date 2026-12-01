-- Preserve separation of duties if the drafter signs in on a restored installation.
ALTER TABLE policy_revisions ADD COLUMN drafted_by_email TEXT;
UPDATE policy_revisions
SET drafted_by_email=(SELECT lower(o.email) FROM oa_operators o WHERE o.id=policy_revisions.drafted_by_id)
WHERE EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=policy_revisions.drafted_by_id);
