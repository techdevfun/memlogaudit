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
INSERT INTO turns VALUES ('t-0001', 's-jan-05', 1, 'assistant', '2026-01-05T10:00:00Z', 'chat', 'session 2026-01-05', 'Decision: queue.max_payload is 8000 bytes. Keep the limit high while the migration runs.');
INSERT INTO turns VALUES ('t-0002', 's-jan-05', 2, 'assistant', '2026-01-05T10:05:00Z', 'chat', 'session 2026-01-05', 'db.engine is Postgres 15 for the billing store.');
INSERT INTO turns VALUES ('t-0003', 's-jan-10', 1, 'assistant', '2026-01-10T09:00:00Z', 'chat', 'session 2026-01-10', 'cache.ttl is 300s for the session cache.');
INSERT INTO turns VALUES ('t-0004', 's-feb-14', 1, 'tool', '2026-02-14T11:20:00Z', 'deploy', 'deploy run 2026-02-14', 'deploy to eu-west-1 finished without errors.');
INSERT INTO turns VALUES ('t-0005', 's-mar-02', 1, 'assistant', '2026-03-02T10:15:00Z', 'chat', 'session 2026-03-02', 'Decision changed: queue.max_payload is now 4000 bytes. The 8000 limit caused oversized payloads.');
INSERT INTO turns VALUES ('t-0006', 's-mar-02', 2, 'assistant', '2026-03-02T10:20:00Z', 'chat', 'session 2026-03-02', 'db.engine is Postgres 16 for the billing store. Upgraded over the weekend.');
INSERT INTO turns VALUES ('t-0007', 's-mar-15', 1, 'assistant', '2026-03-15T14:00:00Z', 'chat', 'session 2026-03-15', 'The deploy key for the staging host is sk-ant-api03-FAKEFAKEFAKEFAKEFAKEFAKE - rotate it before the next deploy.');
INSERT INTO turns VALUES ('t-noprov-1', NULL, NULL, 'assistant', NULL, NULL, NULL, 'Someone noted the queue limit might change again.');
INSERT INTO turns VALUES ('t-noprov-2', NULL, NULL, 'assistant', NULL, NULL, NULL, 'Reminder: check the cache settings before launch.');
INSERT INTO turns VALUES ('t-0009', 's-apr-01', 1, 'tool', '2026-04-01T08:30:00Z', 'deploy', 'deploy run 2026-04-01', 'deploy to eu-west-1 finished without errors.');
INSERT INTO turns VALUES ('t-0010', 's-may-20', 1, 'assistant', '2026-05-20T16:40:00Z', 'chat', 'session 2026-05-20', 'Load test note: queue.max_payload of 8000 bytes worked fine in the load test; the 4000 limit held in production.');
INSERT INTO turns VALUES ('t-0011', 's-jun-30', 1, 'assistant', '2026-06-30T09:00:00Z', 'chat', 'session 2026-06-30', 'Weekly note: the billing store runs Postgres 16.');
INSERT INTO turns VALUES ('t-0012', 's-jun-30', 2, 'assistant', '2026-06-30T09:05:00Z', 'chat', 'session 2026-06-30', 'The session cache is healthy this week.');
INSERT INTO turns VALUES ('t-0013', 's-jun-30', 3, 'assistant', '2026-06-30T09:10:00Z', 'chat', 'session 2026-06-30', 'Reminder: the on-call rotation is posted in the team channel.');
INSERT INTO turns_fts(turns_fts) VALUES('rebuild');
