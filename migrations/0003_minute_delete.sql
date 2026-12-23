-- A wrongly approved minute can be removed by an admin. The row stays, hidden from everyone.
ALTER TABLE minutes ADD COLUMN deleted_at INTEGER;
