-- Bind a named reviewer to one immutable policy revision. The person and the
-- assignment audit travel in custody archives; local operator authority does not.
ALTER TABLE policy_revisions ADD COLUMN drafted_by_id TEXT;
CREATE TABLE policy_revision_reviewers (
 revision_id TEXT PRIMARY KEY REFERENCES policy_revisions(id),
 person_id TEXT NOT NULL REFERENCES people(id),
 operator_id TEXT
);
CREATE INDEX policy_revision_reviewers_person ON policy_revision_reviewers(person_id);
CREATE TABLE policy_review_guard (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 allowed INTEGER NOT NULL CONSTRAINT policy_review_current CHECK(allowed=1)
);
CREATE TRIGGER portable_generation_policy_revision_reviewers_insert AFTER INSERT ON policy_revision_reviewers BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
CREATE TRIGGER portable_generation_policy_revision_reviewers_update AFTER UPDATE ON policy_revision_reviewers BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
CREATE TRIGGER portable_generation_policy_revision_reviewers_delete AFTER DELETE ON policy_revision_reviewers BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
