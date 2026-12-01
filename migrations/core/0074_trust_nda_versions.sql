CREATE TABLE trust_nda_versions (
 version INTEGER PRIMARY KEY CHECK(version > 0),
 body TEXT NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 10000),
 drafted_by TEXT NOT NULL,
 drafted_name TEXT NOT NULL,
 drafted_at TEXT NOT NULL,
 approved_by TEXT,
 approved_name TEXT,
 approved_at TEXT,
 approval_reason TEXT,
 CHECK((approved_at IS NULL AND approved_by IS NULL AND approved_name IS NULL AND approval_reason IS NULL)
    OR (approved_at IS NOT NULL AND approved_by IS NOT NULL AND approved_name IS NOT NULL AND length(trim(COALESCE(approval_reason,''))) BETWEEN 1 AND 1000))
);
