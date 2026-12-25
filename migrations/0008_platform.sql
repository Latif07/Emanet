-- Each organisation names its own board and weekly lesson; the existing one keeps its names.
ALTER TABLE orgs ADD COLUMN board_label TEXT NOT NULL DEFAULT 'Yönetim Kurulu';
ALTER TABLE orgs ADD COLUMN lesson_label TEXT NOT NULL DEFAULT '';
ALTER TABLE orgs ADD COLUMN suspended_at INTEGER;
UPDATE orgs SET board_label='ŞYK', lesson_label='Rıdvan Dersi' WHERE id=1;
-- One-time password reset links the owner of the installation gives to an administrator. Only the hash is kept.
CREATE TABLE resets (hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL, used_at INTEGER);
