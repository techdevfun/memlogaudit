CREATE TABLE turns (
  id TEXT PRIMARY KEY,
  session_id TEXT,
  seq INTEGER,
  role TEXT,
  ts TEXT,
  tool TEXT,
  source TEXT,
  text TEXT
);
CREATE VIRTUAL TABLE turns_fts USING fts5(text, content='turns', content_rowid='rowid');
INSERT INTO turns VALUES ('e-0001', 's-dec-02', 1, 'assistant', '2026-12-02T10:00:00Z', 'chat', 'session 2026-12-02', 'DolphinBench: raw log 85.7% at $4.73; Mem0 70.7% at $96.21.');
INSERT INTO turns VALUES ('e-0002', 's-dec-03', 1, 'assistant', '2026-12-03T10:00:00Z', 'chat', 'session 2026-12-03', 'Note: the DolphinBench numbers are Hatchery self-measured, not peer-reviewed; one vendor disputes the setup.');
INSERT INTO turns VALUES ('e-0003', 's-dec-04', 1, 'assistant', '2026-12-04T10:00:00Z', 'chat', 'session 2026-12-04', 'LongMemEval V1: raw log 94.6% (S) / 92.2% (M).');
INSERT INTO turns VALUES ('e-0004', 's-dec-05', 1, 'assistant', '2026-12-05T10:00:00Z', 'chat', 'session 2026-12-05', 'Correction: the Mem0 figure 70.7% is Hatchery''s own measurement, not a settled result. Do not quote it without the caveat.');
INSERT INTO turns_fts(turns_fts) VALUES('rebuild');
