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
INSERT INTO turns VALUES ('c-0001', 's-dec-06', 1, 'assistant', '2026-12-06T10:00:00Z', 'chat', 'session 2026-12-06', 'Decision: the deploy window is Friday 18:00 UTC.');
INSERT INTO turns VALUES ('c-0002', 's-dec-06', 2, 'assistant', '2026-12-06T10:05:00Z', 'chat', 'session 2026-12-06', 'The deploy window was confirmed by the on-call engineer.');
INSERT INTO turns VALUES ('c-0003', 's-dec-07', 1, 'assistant', '2026-12-07T09:00:00Z', 'chat', 'session 2026-12-07', 'Weekly note: no incidents this week.');
INSERT INTO turns_fts(turns_fts) VALUES('rebuild');
