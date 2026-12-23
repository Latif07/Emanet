-- Meeting minutes. status: pending | approved | rejected
CREATE TABLE minutes (
  id TEXT PRIMARY KEY, unit_id INTEGER NOT NULL REFERENCES units(id), user_id INTEGER NOT NULL REFERENCES users(id),
  meeting_date TEXT NOT NULL, attendees TEXT NOT NULL DEFAULT '', agenda TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
  -- rev changes on every write, so that nobody approves or overwrites a text they have not seen
  rev TEXT NOT NULL, reject_reason TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  decided_at INTEGER, decided_by INTEGER);
CREATE INDEX minutes_list ON minutes(status, unit_id, meeting_date);
CREATE INDEX minutes_author ON minutes(user_id, meeting_date);
CREATE TABLE decisions (
  id TEXT PRIMARY KEY, minute_id TEXT NOT NULL REFERENCES minutes(id), pos INTEGER NOT NULL,
  text TEXT NOT NULL, owner TEXT NOT NULL DEFAULT '', due TEXT NOT NULL DEFAULT '',
  done INTEGER NOT NULL DEFAULT 0, done_at INTEGER, done_by INTEGER,
  -- Turkish-aware lower case of text and owner, because SQLite LIKE only folds ASCII
  search TEXT NOT NULL);
CREATE INDEX decisions_minute ON decisions(minute_id, pos);
CREATE INDEX decisions_done ON decisions(done, due);
