-- The ŞYK meeting report: the list of posts (görev) with who holds them, attendance per minute, the report logo.
CREATE TABLE roster (pos INTEGER PRIMARY KEY, title TEXT NOT NULL, name TEXT NOT NULL DEFAULT '');
-- A copy of the roster with each mark, taken when the minute is written, so later changes leave old reports alone.
ALTER TABLE minutes ADD COLUMN attendance TEXT NOT NULL DEFAULT '';
ALTER TABLE minutes ADD COLUMN lesson TEXT NOT NULL DEFAULT '';
CREATE TABLE logo (id INTEGER PRIMARY KEY CHECK (id=1), mime TEXT NOT NULL, data BLOB NOT NULL);
