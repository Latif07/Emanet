-- The branch board ("Şube Yönetim Kurulu", ŞYK) writes minutes that concern every unit. It is kept as one special
-- unit row that only the minutes screens know: no accounts, files, reports or unit management.
ALTER TABLE units ADD COLUMN board INTEGER NOT NULL DEFAULT 0;
-- A unit with the same name may already exist and stays an ordinary unit; the board then takes another name.
INSERT OR IGNORE INTO units (name, board) VALUES ('Şube Yönetim Kurulu (ŞYK)', 1);
INSERT OR IGNORE INTO units (name, board) SELECT 'ŞYK Şube Yönetim Kurulu', 1 WHERE NOT EXISTS (SELECT 1 FROM units WHERE board=1);
INSERT INTO units (name, board) SELECT 'Şube Yönetim Kurulu (ŞYK) ' || (SELECT MAX(id)+1 FROM units), 1 WHERE NOT EXISTS (SELECT 1 FROM units WHERE board=1);
CREATE UNIQUE INDEX units_board ON units(board) WHERE board=1;
-- The unit a decision is for. NULL: no specific unit, it is shown under the minute's own unit.
ALTER TABLE decisions ADD COLUMN unit_id INTEGER REFERENCES units(id);
