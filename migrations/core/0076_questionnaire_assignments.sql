CREATE TABLE questionnaire_assignments (
 id TEXT PRIMARY KEY,
 questionnaire_id TEXT NOT NULL REFERENCES questionnaires(id),
 question_id TEXT NOT NULL,
 draft_id TEXT NOT NULL REFERENCES questionnaire_drafts(id),
 person_id TEXT NOT NULL REFERENCES people(id),
 due_date TEXT NOT NULL,
 assigned_at TEXT NOT NULL,
 response TEXT,
 submitted_at TEXT,
 UNIQUE(questionnaire_id,question_id),
 CHECK((response IS NULL) = (submitted_at IS NULL)),
 CHECK(response IS NULL OR length(trim(response)) BETWEEN 1 AND 10000)
);
CREATE INDEX questionnaire_assignments_person ON questionnaire_assignments(person_id,due_date);
CREATE TRIGGER generation_questionnaire_assignments_insert AFTER INSERT ON questionnaire_assignments BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
CREATE TRIGGER generation_questionnaire_assignments_update AFTER UPDATE ON questionnaire_assignments BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
CREATE TRIGGER generation_questionnaire_assignments_delete AFTER DELETE ON questionnaire_assignments BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
