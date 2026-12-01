CREATE TABLE trust_reports (
 id TEXT PRIMARY KEY NOT NULL,
 receipt_id TEXT NOT NULL REFERENCES receipts(id),
 title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
 published_by TEXT NOT NULL,
 published_at TEXT NOT NULL,
 withdrawn_at TEXT
);
CREATE INDEX trust_reports_receipt ON trust_reports(receipt_id);
CREATE TABLE trust_report_requests (
 id TEXT PRIMARY KEY NOT NULL,
 report_id TEXT NOT NULL REFERENCES trust_reports(id),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 200),
 email TEXT NOT NULL CHECK(length(email) BETWEEN 1 AND 254),
 company TEXT NOT NULL CHECK(length(trim(company)) BETWEEN 1 AND 200),
 requested_at TEXT NOT NULL,
 approved_by TEXT,
 approved_at TEXT,
 approval_reason TEXT,
 expires_at TEXT,
 revoked_at TEXT,
 CHECK((approved_at IS NULL AND approved_by IS NULL AND approval_reason IS NULL AND expires_at IS NULL)
    OR (approved_at IS NOT NULL AND approved_by IS NOT NULL AND length(trim(COALESCE(approval_reason,''))) BETWEEN 1 AND 1000 AND expires_at IS NOT NULL AND expires_at > approved_at))
);
CREATE INDEX trust_report_requests_report ON trust_report_requests(report_id);
CREATE TABLE trust_report_links (
 request_id TEXT PRIMARY KEY NOT NULL REFERENCES trust_report_requests(id),
 token_hash TEXT NOT NULL UNIQUE
);
CREATE TABLE trust_nda_acceptances (
 request_id TEXT NOT NULL REFERENCES trust_report_requests(id),
 version INTEGER NOT NULL REFERENCES trust_nda_versions(version),
 ip_address TEXT,
 accepted_at TEXT NOT NULL,
 assent INTEGER NOT NULL CHECK(assent=1),
 PRIMARY KEY(request_id,version)
);
CREATE TRIGGER trust_nda_version_immutable BEFORE UPDATE ON trust_nda_versions
 WHEN OLD.approved_at IS NOT NULL OR NEW.version IS NOT OLD.version OR NEW.body IS NOT OLD.body
   OR NEW.drafted_at IS NOT OLD.drafted_at OR NEW.drafted_by IS NOT OLD.drafted_by OR NEW.drafted_name IS NOT OLD.drafted_name
 BEGIN SELECT RAISE(ABORT,'immutable_trust_nda_version'); END;
CREATE TRIGGER trust_report_identity_immutable BEFORE UPDATE OF id,report_id,name,email,company,requested_at ON trust_report_requests
 BEGIN SELECT RAISE(ABORT,'immutable_trust_request_identity'); END;
CREATE TRIGGER trust_nda_acceptance_immutable BEFORE UPDATE ON trust_nda_acceptances
 BEGIN SELECT RAISE(ABORT,'immutable_trust_nda_acceptance'); END;
