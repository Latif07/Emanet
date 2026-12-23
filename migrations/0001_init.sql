CREATE TABLE units (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE users (
  id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('admin','user')), unit_id INTEGER REFERENCES units(id),
  salt TEXT NOT NULL, pass TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
CREATE TABLE login_fails (key TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX login_fails_key ON login_fails(key, at);
-- status: uploading | pending | transferring | approved | rejected | deleted | expired
CREATE TABLE files (
  id TEXT PRIMARY KEY, unit_id INTEGER NOT NULL REFERENCES units(id), user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, hash TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', event_date TEXT NOT NULL, status TEXT NOT NULL,
  -- in_waiting: the Drive file is (or may be) in the "Bekleyen" folder, i.e. never approved and not yet cleaned up
  in_waiting INTEGER NOT NULL DEFAULT 1, has_thumb INTEGER NOT NULL DEFAULT 0,
  drive_id TEXT, drive_session TEXT, drive_parent TEXT,
  replaces_id TEXT, reject_reason TEXT, created_at INTEGER NOT NULL,
  decided_at INTEGER, decided_by INTEGER, deleted_at INTEGER, deleted_by INTEGER);
CREATE INDEX files_list ON files(status, unit_id, created_at);
CREATE INDEX files_hash ON files(unit_id, hash);
CREATE TABLE thumbs (file_id TEXT PRIMARY KEY, data BLOB NOT NULL);
CREATE TABLE log (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, user_id INTEGER, user_name TEXT NOT NULL,
  action TEXT NOT NULL, file_id TEXT, unit_id INTEGER, detail TEXT NOT NULL DEFAULT '');
CREATE INDEX log_at ON log(at);
CREATE INDEX log_action ON log(action, at);
CREATE TABLE settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
INSERT INTO units (name) VALUES ('Eğitim'), ('Hac'), ('Cenaze'), ('İrşat');
