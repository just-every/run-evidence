CREATE INDEX access_reviews_completed_at ON access_reviews(completed_at,id) WHERE completed_at IS NOT NULL;

CREATE TABLE audit_access_sampling (
 engagement_id TEXT PRIMARY KEY NOT NULL,
 control_id TEXT NOT NULL,
 owner_person_id TEXT NOT NULL REFERENCES people(id),
 due_date TEXT NOT NULL,
 FOREIGN KEY(engagement_id,control_id) REFERENCES audit_scope(engagement_id,control_id)
);

CREATE TABLE audit_access_populations (
 id TEXT PRIMARY KEY NOT NULL,
 engagement_id TEXT NOT NULL REFERENCES audit_access_sampling(engagement_id),
 retrieved_at TEXT NOT NULL,
 source TEXT NOT NULL,
 source_query TEXT NOT NULL,
 auditor_id TEXT NOT NULL,
 gaps_json TEXT NOT NULL CHECK(json_valid(gaps_json) AND json_type(gaps_json)='array'),
 records_json TEXT NOT NULL CHECK(json_valid(records_json) AND json_type(records_json)='array')
);
CREATE INDEX audit_access_populations_engagement ON audit_access_populations(engagement_id,retrieved_at,id);

CREATE TABLE audit_access_selections (
 population_id TEXT PRIMARY KEY NOT NULL REFERENCES audit_access_populations(id),
 id TEXT NOT NULL UNIQUE,
 seed TEXT NOT NULL,
 algorithm TEXT NOT NULL CHECK(algorithm='sha256-seed-record-v1'),
 sample_size INTEGER NOT NULL CHECK(sample_size BETWEEN 1 AND 25),
 selected_at TEXT NOT NULL,
 auditor_id TEXT NOT NULL
);

CREATE TABLE audit_access_sample_requests (
 population_id TEXT NOT NULL REFERENCES audit_access_selections(population_id),
 review_id TEXT NOT NULL REFERENCES access_reviews(id),
 request_id TEXT NOT NULL UNIQUE REFERENCES audit_requests(id),
 position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 25),
 PRIMARY KEY(population_id,review_id),
 UNIQUE(population_id,position)
);

CREATE TRIGGER audit_access_populations_immutable BEFORE UPDATE ON audit_access_populations BEGIN SELECT RAISE(ABORT,'immutable_audit_population'); END;
CREATE TRIGGER audit_access_populations_retained BEFORE DELETE ON audit_access_populations BEGIN SELECT RAISE(ABORT,'retained_audit_population'); END;
CREATE TRIGGER audit_access_selections_immutable BEFORE UPDATE ON audit_access_selections BEGIN SELECT RAISE(ABORT,'immutable_audit_selection'); END;
CREATE TRIGGER audit_access_selections_retained BEFORE DELETE ON audit_access_selections BEGIN SELECT RAISE(ABORT,'retained_audit_selection'); END;
CREATE TRIGGER audit_access_sample_requests_immutable BEFORE UPDATE ON audit_access_sample_requests BEGIN SELECT RAISE(ABORT,'immutable_audit_sample_request'); END;
CREATE TRIGGER audit_access_sample_requests_retained BEFORE DELETE ON audit_access_sample_requests BEGIN SELECT RAISE(ABORT,'retained_audit_sample_request'); END;
