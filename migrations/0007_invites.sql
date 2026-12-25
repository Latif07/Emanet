-- New organisations join only through an invitation from the owner of this installation.
ALTER TABLE users ADD COLUMN owner INTEGER NOT NULL DEFAULT 0;
UPDATE users SET owner=1 WHERE id=(SELECT MIN(id) FROM users WHERE role='admin' AND active=1 AND org_id=1);
ALTER TABLE orgs ADD COLUMN setup_done INTEGER NOT NULL DEFAULT 0;
UPDATE orgs SET setup_done=1 WHERE id=1;
-- Only the hash of an invitation is kept; used_at makes it work once.
CREATE TABLE invites (hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires INTEGER NOT NULL, used_at INTEGER);
