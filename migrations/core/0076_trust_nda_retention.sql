CREATE TRIGGER trust_nda_version_retained BEFORE DELETE ON trust_nda_versions
 BEGIN SELECT RAISE(ABORT,'retained_trust_nda_version'); END;
CREATE TRIGGER trust_nda_acceptance_retained BEFORE DELETE ON trust_nda_acceptances
 BEGIN SELECT RAISE(ABORT,'retained_trust_nda_acceptance'); END;
