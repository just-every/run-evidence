CREATE TABLE vector_issue_sources (
 id TEXT PRIMARY KEY,
 api_base TEXT NOT NULL,
 workspace_id TEXT NOT NULL,
 workspace_name TEXT NOT NULL,
 secret_ciphertext TEXT,
 secret_iv TEXT,
 revision TEXT NOT NULL,
 project_id TEXT,
 project_name TEXT,
 label_id TEXT,
 label_name TEXT,
 read_id TEXT,
 read_at TEXT,
 UNIQUE (api_base, workspace_id)
);
CREATE TABLE vector_security_issues (
 source_id TEXT NOT NULL REFERENCES vector_issue_sources(id),
 id TEXT NOT NULL,
 identifier TEXT NOT NULL,
 title TEXT NOT NULL,
 created_at TEXT NOT NULL,
 severity TEXT NOT NULL,
 status TEXT NOT NULL,
 category TEXT NOT NULL,
 resolved_at TEXT,
 sla_policy_id TEXT REFERENCES sla_policies(id),
 sla_days INTEGER NOT NULL CHECK (sla_days BETWEEN 1 AND 365),
 due_at TEXT NOT NULL,
 history_json TEXT NOT NULL CHECK (json_valid(history_json)),
 read_id TEXT NOT NULL,
 PRIMARY KEY (source_id, id)
);
CREATE INDEX vector_security_issues_current ON vector_security_issues(source_id, read_id);
CREATE TRIGGER portable_generation_vector_issue_sources_insert AFTER INSERT ON vector_issue_sources BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
CREATE TRIGGER portable_generation_vector_issue_sources_update AFTER UPDATE ON vector_issue_sources BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
CREATE TRIGGER portable_generation_vector_security_issues_insert AFTER INSERT ON vector_security_issues BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
CREATE TRIGGER portable_generation_vector_security_issues_update AFTER UPDATE ON vector_security_issues BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
