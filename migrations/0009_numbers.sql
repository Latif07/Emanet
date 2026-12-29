-- Every approved decision gets a number that stays with it: year/sequence, counted per organisation.
ALTER TABLE decisions ADD COLUMN num TEXT NOT NULL DEFAULT '';
-- The last number given, so that a deleted decision's number is never given again.
CREATE TABLE decision_seq (org_id INTEGER NOT NULL, year TEXT NOT NULL, last INTEGER NOT NULL, PRIMARY KEY (org_id, year));
UPDATE decisions SET num=r.num FROM (
  SELECT d.id, substr(m.meeting_date,1,4) || '/' || row_number() OVER (PARTITION BY m.org_id, substr(m.meeting_date,1,4) ORDER BY m.meeting_date, m.created_at, m.id, d.pos) num
  FROM decisions d JOIN minutes m ON m.id=d.minute_id WHERE m.status='approved' AND m.deleted_at IS NULL) r
WHERE decisions.id=r.id;
INSERT INTO decision_seq(org_id,year,last)
  SELECT m.org_id, substr(d.num,1,4), MAX(CAST(substr(d.num,6) AS INTEGER)) FROM decisions d JOIN minutes m ON m.id=d.minute_id WHERE d.num<>'' GROUP BY 1,2;
