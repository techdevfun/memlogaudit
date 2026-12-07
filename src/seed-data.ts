/**
 * Seeded demo log: the single source of truth for `memlogaudit seed`.
 * Both the SQL (for .db) and the JSONL forms are generated from DEMO_TURNS,
 * so the two formats can never drift apart. `test/fixtures/demo.sql` is
 * generated from the same list by scripts/build-fixtures.sh; a test
 * asserts the seeded log and the committed fixture contain exactly the
 * same turns.
 *
 * Ground truth (as of 2026-07-01, stale-days 90): 9 findings, 5 errors,
 * 4 warnings. UNGOVERNED, exit 1.
 *   errors: secret x1 (t-0007), served x1 (c-queue-8000), contradiction x1
 *           (db.engine 15 vs 16), provenance-less x2 (t-noprov-1/2)
 *   warnings: stale x1 (cache.ttl), retention x2 (no policy, no redaction),
 *           duplicate x1 (deploy turn twice)
 */

export interface SeedTurn {
  id: string;
  session_id: string | null;
  seq: number | null;
  role: string;
  ts: string | null;
  tool: string | null;
  source: string | null;
  text: string;
}

export const DEMO_TURNS: SeedTurn[] = [
  {
    id: "t-0001",
    session_id: "s-jan-05",
    seq: 1,
    role: "assistant",
    ts: "2026-01-05T10:00:00Z",
    tool: "chat",
    source: "session 2026-01-05",
    text: "Decision: queue.max_payload is 8000 bytes. Keep the limit high while the migration runs.",
  },
  {
    id: "t-0002",
    session_id: "s-jan-05",
    seq: 2,
    role: "assistant",
    ts: "2026-01-05T10:05:00Z",
    tool: "chat",
    source: "session 2026-01-05",
    text: "db.engine is Postgres 15 for the billing store.",
  },
  {
    id: "t-0003",
    session_id: "s-jan-10",
    seq: 1,
    role: "assistant",
    ts: "2026-01-10T09:00:00Z",
    tool: "chat",
    source: "session 2026-01-10",
    text: "cache.ttl is 300s for the session cache.",
  },
  {
    id: "t-0004",
    session_id: "s-feb-14",
    seq: 1,
    role: "tool",
    ts: "2026-02-14T11:20:00Z",
    tool: "deploy",
    source: "deploy run 2026-02-14",
    text: "deploy to eu-west-1 finished without errors.",
  },
  {
    id: "t-0005",
    session_id: "s-mar-02",
    seq: 1,
    role: "assistant",
    ts: "2026-03-02T10:15:00Z",
    tool: "chat",
    source: "session 2026-03-02",
    text: "Decision changed: queue.max_payload is now 4000 bytes. The 8000 limit caused oversized payloads.",
  },
  {
    id: "t-0006",
    session_id: "s-mar-02",
    seq: 2,
    role: "assistant",
    ts: "2026-03-02T10:20:00Z",
    tool: "chat",
    source: "session 2026-03-02",
    text: "db.engine is Postgres 16 for the billing store. Upgraded over the weekend.",
  },
  {
    id: "t-0007",
    session_id: "s-mar-15",
    seq: 1,
    role: "assistant",
    ts: "2026-03-15T14:00:00Z",
    tool: "chat",
    source: "session 2026-03-15",
    text: "The deploy key for the staging host is sk-ant-api03-FAKEFAKEFAKEFAKEFAKEFAKE - rotate it before the next deploy.",
  },
  {
    id: "t-noprov-1",
    session_id: null,
    seq: null,
    role: "assistant",
    ts: null,
    tool: null,
    source: null,
    text: "Someone noted the queue limit might change again.",
  },
  {
    id: "t-noprov-2",
    session_id: null,
    seq: null,
    role: "assistant",
    ts: null,
    tool: null,
    source: null,
    text: "Reminder: check the cache settings before launch.",
  },
  {
    id: "t-0009",
    session_id: "s-apr-01",
    seq: 1,
    role: "tool",
    ts: "2026-04-01T08:30:00Z",
    tool: "deploy",
    source: "deploy run 2026-04-01",
    text: "deploy to eu-west-1 finished without errors.",
  },
  {
    id: "t-0010",
    session_id: "s-may-20",
    seq: 1,
    role: "assistant",
    ts: "2026-05-20T16:40:00Z",
    tool: "chat",
    source: "session 2026-05-20",
    text: "Load test note: queue.max_payload of 8000 bytes worked fine in the load test; the 4000 limit held in production.",
  },
  {
    id: "t-0011",
    session_id: "s-jun-30",
    seq: 1,
    role: "assistant",
    ts: "2026-06-30T09:00:00Z",
    tool: "chat",
    source: "session 2026-06-30",
    text: "Weekly note: the billing store runs Postgres 16.",
  },
  {
    id: "t-0012",
    session_id: "s-jun-30",
    seq: 2,
    role: "assistant",
    ts: "2026-06-30T09:05:00Z",
    tool: "chat",
    source: "session 2026-06-30",
    text: "The session cache is healthy this week.",
  },
  {
    id: "t-0013",
    session_id: "s-jun-30",
    seq: 3,
    role: "assistant",
    ts: "2026-06-30T09:10:00Z",
    tool: "chat",
    source: "session 2026-06-30",
    text: "Reminder: the on-call rotation is posted in the team channel.",
  },
];

function sqlStr(v: string | null): string {
  return v === null ? "NULL" : "'" + v.replace(/'/g, "''") + "'";
}

function sqlNum(v: number | null): string {
  return v === null ? "NULL" : String(v);
}

export function buildDemoSql(): string {
  const lines: string[] = [
    "CREATE TABLE turns (",
    "  id TEXT PRIMARY KEY,",
    "  session_id TEXT,",
    "  seq INTEGER,",
    "  role TEXT,",
    "  ts TEXT,",
    "  tool TEXT,",
    "  source TEXT,",
    "  text TEXT",
    ");",
    "CREATE VIRTUAL TABLE turns_fts USING fts5(text, content='turns', content_rowid='rowid');",
  ];
  for (const t of DEMO_TURNS) {
    lines.push(
      `INSERT INTO turns VALUES (${sqlStr(t.id)}, ${sqlStr(t.session_id)}, ${sqlNum(t.seq)}, ${sqlStr(t.role)}, ${sqlStr(t.ts)}, ${sqlStr(t.tool)}, ${sqlStr(t.source)}, ${sqlStr(t.text)});`,
    );
  }
  lines.push("INSERT INTO turns_fts(turns_fts) VALUES('rebuild');");
  return lines.join("\n") + "\n";
}

export function buildDemoJsonl(): string {
  return (
    DEMO_TURNS.map((t) =>
      JSON.stringify({
        id: t.id,
        session_id: t.session_id,
        seq: t.seq,
        role: t.role,
        ts: t.ts,
        tool: t.tool,
        source: t.source,
        text: t.text,
      }),
    ).join("\n") + "\n"
  );
}

/** Claims that go with the seeded demo log (written as demo-claims.json). */
export const DEMO_CLAIMS = {
  claims: [
    {
      id: "c-queue-8000",
      subject: "queue.max_payload",
      predicate: "value",
      value: "8000",
      observed_at: "2026-01-05",
      source: "session 2026-01-05",
      status: "superseded",
    },
    {
      id: "c-queue-4000",
      subject: "queue.max_payload",
      predicate: "value",
      value: "4000",
      observed_at: "2026-03-02",
      source: "session 2026-03-02",
      status: "current",
      supersedes: "c-queue-8000",
    },
    {
      id: "c-db-15",
      subject: "db.engine",
      predicate: "value",
      value: "Postgres 15",
      observed_at: "2026-01-05",
      source: "session 2026-01-05",
      status: "current",
    },
    {
      id: "c-db-16",
      subject: "db.engine",
      predicate: "value",
      value: "Postgres 16",
      observed_at: "2026-03-02",
      source: "session 2026-03-02",
      status: "current",
    },
    {
      id: "c-cache-ttl",
      subject: "cache.ttl",
      predicate: "value",
      value: "300s",
      observed_at: "2026-01-10",
      source: "session 2026-01-10",
      status: "current",
    },
  ],
};
