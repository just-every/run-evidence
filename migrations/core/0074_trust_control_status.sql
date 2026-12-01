CREATE TABLE trust_control_categories (
 id TEXT PRIMARY KEY NOT NULL,
 name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK(length(trim(name)) BETWEEN 1 AND 80),
 published INTEGER NOT NULL CHECK(published IN (0,1))
);
CREATE TABLE trust_control_tests (
 category_id TEXT NOT NULL REFERENCES trust_control_categories(id),
 test_id TEXT NOT NULL REFERENCES tests(id),
 PRIMARY KEY(category_id,test_id)
);

CREATE TRIGGER portable_generation_trust_control_categories_insert AFTER INSERT ON trust_control_categories BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
CREATE TRIGGER portable_generation_trust_control_categories_update AFTER UPDATE ON trust_control_categories BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
CREATE TRIGGER portable_generation_trust_control_categories_delete AFTER DELETE ON trust_control_categories BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
CREATE TRIGGER portable_generation_trust_control_tests_insert AFTER INSERT ON trust_control_tests BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
CREATE TRIGGER portable_generation_trust_control_tests_update AFTER UPDATE ON trust_control_tests BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
CREATE TRIGGER portable_generation_trust_control_tests_delete AFTER DELETE ON trust_control_tests BEGIN UPDATE portable_state SET generation=generation+1 WHERE singleton=1; END;
