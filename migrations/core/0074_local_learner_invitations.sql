-- Local learner credentials are installation authority and stay out of archives.
CREATE TABLE local_learner_invitations (
 person_id TEXT PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
 issuer_id TEXT NOT NULL,
 invitation_hash TEXT NOT NULL UNIQUE,
 invitation_expires_at INTEGER NOT NULL,
 session_hash TEXT UNIQUE,
 session_expires_at INTEGER
);
