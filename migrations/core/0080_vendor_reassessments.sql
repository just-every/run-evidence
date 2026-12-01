CREATE TABLE vendor_reassessments (
 id TEXT PRIMARY KEY NOT NULL,
 vendor_id TEXT NOT NULL REFERENCES vendors(id),
 kind TEXT NOT NULL CHECK(kind IN ('access_changed','review_due')),
 reason TEXT NOT NULL CHECK(length(trim(reason))>0),
 prior_approval_id TEXT NOT NULL REFERENCES vendor_approvals(id),
 opened_at TEXT NOT NULL,
 decision_id TEXT UNIQUE REFERENCES vendor_approvals(id),
 CHECK(decision_id IS NULL OR decision_id<>prior_approval_id)
);
CREATE UNIQUE INDEX vendor_reassessment_due_cycle ON vendor_reassessments(prior_approval_id) WHERE kind='review_due';
CREATE INDEX vendor_reassessment_vendor ON vendor_reassessments(vendor_id,decision_id);
CREATE INDEX vendor_approval_latest ON vendor_approvals(vendor_id,decided_at);
CREATE TRIGGER vendor_reassessment_retained BEFORE DELETE ON vendor_reassessments BEGIN SELECT RAISE(ABORT,'retained_vendor_reassessment'); END;
CREATE TRIGGER vendor_reassessment_immutable BEFORE UPDATE ON vendor_reassessments
 WHEN OLD.decision_id IS NOT NULL OR NEW.decision_id IS NULL OR NEW.id IS NOT OLD.id OR NEW.vendor_id IS NOT OLD.vendor_id
 OR NEW.kind IS NOT OLD.kind OR NEW.reason IS NOT OLD.reason OR NEW.prior_approval_id IS NOT OLD.prior_approval_id OR NEW.opened_at IS NOT OLD.opened_at
 BEGIN SELECT RAISE(ABORT,'immutable_vendor_reassessment'); END;
CREATE TRIGGER generation_vendor_reassessment_insert AFTER INSERT ON vendor_reassessments BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
CREATE TRIGGER generation_vendor_reassessment_update AFTER UPDATE ON vendor_reassessments BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
