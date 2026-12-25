-- Several organisations (mosque, association, institution) in one app. No organisation may see another's rows.
-- What exists becomes organisation 1. New columns default to 0, which is nobody's: a row written
-- without its organisation is invisible instead of showing up in someone else's.
PRAGMA defer_foreign_keys = true;
CREATE TABLE orgs (id INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'cami' CHECK (kind IN ('cami','dernek','kurum')), created_at INTEGER NOT NULL DEFAULT 0);
INSERT INTO orgs (id) VALUES (1);

ALTER TABLE users ADD COLUMN org_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE files ADD COLUMN org_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE minutes ADD COLUMN org_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE log ADD COLUMN org_id INTEGER NOT NULL DEFAULT 0;
UPDATE users SET org_id=1;
UPDATE files SET org_id=1;
UPDATE minutes SET org_id=1;
UPDATE log SET org_id=1;
CREATE INDEX users_org ON users(org_id);
CREATE INDEX files_org ON files(org_id, status, created_at);
CREATE INDEX minutes_org ON minutes(org_id, status, meeting_date);
CREATE INDEX log_org ON log(org_id, id);

-- Unit names are unique per organisation, and each has its own board. SQLite cannot drop a constraint: rebuild.
CREATE TABLE units_copy AS SELECT * FROM units;
DROP TABLE units;
CREATE TABLE units (id INTEGER PRIMARY KEY, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, board INTEGER NOT NULL DEFAULT 0,
  org_id INTEGER NOT NULL DEFAULT 0, UNIQUE (org_id, name));
INSERT INTO units (id, name, active, board, org_id) SELECT id, name, active, board, 1 FROM units_copy;
DROP TABLE units_copy;
CREATE UNIQUE INDEX units_board ON units(org_id) WHERE board=1;

CREATE TABLE roster_new (org_id INTEGER NOT NULL, pos INTEGER NOT NULL, title TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', PRIMARY KEY (org_id, pos));
INSERT INTO roster_new SELECT 1, pos, title, name FROM roster;
DROP TABLE roster;
ALTER TABLE roster_new RENAME TO roster;

CREATE TABLE logo_new (org_id INTEGER PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL);
INSERT INTO logo_new SELECT 1, mime, data FROM logo;
DROP TABLE logo;
ALTER TABLE logo_new RENAME TO logo;

-- Google connection, Drive folders and summary state belong to one organisation.
CREATE TABLE org_settings (org_id INTEGER NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (org_id, k));
INSERT INTO org_settings SELECT 1, k, v FROM settings;
DROP TABLE settings;
