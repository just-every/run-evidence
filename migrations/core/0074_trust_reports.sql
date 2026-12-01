CREATE TABLE trust_reports (
 id TEXT PRIMARY KEY, receipt_id TEXT NOT NULL REFERENCES receipts(id),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64), title TEXT NOT NULL,
 published_by TEXT NOT NULL, published_name TEXT NOT NULL, published_at TEXT NOT NULL
);
CREATE TABLE trust_report_requests (
 id TEXT PRIMARY KEY, report_id TEXT NOT NULL REFERENCES trust_reports(id),
 email TEXT NOT NULL, company TEXT NOT NULL, reason TEXT NOT NULL, requested_at TEXT NOT NULL
);
CREATE INDEX trust_report_requests_report ON trust_report_requests(report_id);
CREATE TABLE trust_report_decisions (
 request_id TEXT PRIMARY KEY REFERENCES trust_report_requests(id),
 decision TEXT NOT NULL CHECK(decision IN ('approved','denied')), reason TEXT NOT NULL,
 reviewed_by TEXT NOT NULL, reviewed_name TEXT NOT NULL, reviewed_at TEXT NOT NULL,
 expires_at TEXT, revoked_at TEXT, revoked_by TEXT,
 CHECK((decision='approved' AND expires_at IS NOT NULL AND expires_at>reviewed_at) OR
       (decision='denied' AND expires_at IS NULL AND revoked_at IS NULL AND revoked_by IS NULL))
);
-- Secrets stay on the installation that issued them, even when the review travels.
CREATE TABLE trust_report_credentials (
 request_id TEXT PRIMARY KEY REFERENCES trust_report_requests(id),
 request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
 grant_hash TEXT UNIQUE CHECK(grant_hash IS NULL OR length(grant_hash)=64)
);
