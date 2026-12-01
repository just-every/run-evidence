CREATE TABLE leaver_access_items (
 person_id TEXT NOT NULL REFERENCES people_departures(person_id),
 account_row_id TEXT NOT NULL REFERENCES population_rows(id),
 PRIMARY KEY (person_id, account_row_id)
);
