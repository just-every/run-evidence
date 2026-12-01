CREATE TABLE policy_onboarding_audiences (
 policy_id TEXT PRIMARY KEY REFERENCES policies(id),
 audience TEXT NOT NULL CHECK(audience IN ('everyone','employees','contractors','off'))
);
CREATE TABLE onboarding_checklists (
 id TEXT PRIMARY KEY,
 person_id TEXT NOT NULL UNIQUE REFERENCES people(id),
 population_row_id TEXT NOT NULL UNIQUE REFERENCES population_rows(id),
 start_date TEXT NOT NULL,
 opened_at TEXT NOT NULL
);
CREATE TABLE onboarding_tasks (
 checklist_id TEXT NOT NULL REFERENCES onboarding_checklists(id),
 policy_assignment_id TEXT REFERENCES policy_assignments(id),
 training_assignment_id TEXT REFERENCES training_assignments(id),
 CHECK((policy_assignment_id IS NULL) <> (training_assignment_id IS NULL)),
 UNIQUE(checklist_id,policy_assignment_id),
 UNIQUE(checklist_id,training_assignment_id)
);
