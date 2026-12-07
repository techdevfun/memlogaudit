# memlogaudit

Audit an agent's raw SQLite event log for what the benchmarks do not measure: secrets in the log, superseded facts still being served, stale facts, unbounded retention, and turns with no provenance.

![demo](demo/memlogaudit-demo.gif)

## Why

A raw log plus full-text search beats memory products on recall benchmarks: on DolphinBench the raw-log approach scored 85.7% for $4.73 against Mem0's 70.7% for $96.21 (Hatchery, 2026-12-02; see the caveat below). But a log that never forgets also never corrects itself. Every superseded decision, every stale fact, every secret pasted in a hurry stays in there, searchable, ready to be served as truth. Recall is getting cheap. Governing what an agent remembers is the work that is left.

memlogaudit is the audit layer for that log. It opens a SQLite event log read-only, runs six deterministic checks, and proves the worst finding with the log's own search: for each superseded fact it runs the log's FTS index the way the agent would and shows whether the old value is what a query actually returns.

> **Read the benchmark numbers with care.** All figures above are Hatchery's own runs, not peer-reviewed, with no independent replication yet. Hatchery sells memory-benchmarking tooling, and one vendor says the DolphinBench setup was wrong for its system and will re-run it. Never quote 85.7% vs 70.7% as a settled conclusion. Replay your own traces through a bare log baseline before you pay per token for a memory layer.

## Install (from source only)

The npm package `memlogaudit` is not published yet (the name is free; publishing waits for the owner's npm token decision). Install from source:

```sh
git clone https://github.com/techdevfun/memlogaudit.git
cd memlogaudit
npm install
npm run build
```

Requires Node.js 20+ and the `sqlite3` binary (to read `.db` logs; it ships with macOS, most Linux distros, and GitHub ubuntu runners). Without it, audit JSONL logs instead (see Log format).

## Quick start

```sh
memlogaudit init                 # scaffold memlogaudit.json + claims.json
memlogaudit seed demo.db         # build a seeded dirty demo log (+ demo-claims.json)
memlogaudit audit demo.db --claims demo-claims.json --as-of 2026-07-01
memlogaudit check                # one-line CI gate from memlogaudit.json
memlogaudit explain superseded   # the rule, its source, its date
```

The demo audit reports **UNGOVERNED (5 errors, 4 warnings), exit 1**: a secret in one turn, a superseded `queue.max_payload` value still served at rank 1, a contradiction on `db.engine`, two provenance-less turns, a stale `cache.ttl`, no retention policy, no redaction pass, and one duplicated turn.

## Commands

| Command | What it does |
|---|---|
| `init [--dir <path>]` | Scaffold `memlogaudit.json` (config) + an empty `claims.json`. Never overwrites existing files. |
| `seed <path.db> [--format jsonl]` | Build the seeded dirty demo log (same ground truth as `test/fixtures/demo.*`) plus its claims file. |
| `audit <log.db\|log-dir\|log.jsonl> [options]` | Run all six rules. Exit 0/1/2. `--json` on every command. |
| `check [--config <path>]` | One-line CI gate from `memlogaudit.json`. Exits 0 only on GOVERNED. |
| `diff <log> --baseline <path> [options]` | Regression check against a saved baseline audit (`audit --save-baseline`). Exit 1 on any regression. |
| `explain [topic]` | Each rule with its source and check date. Topics: `secrets superseded stale retention provenance duplicates verdicts limits`. |

Audit options: `--claims <path>`, `--config <path>`, `--stale-days N` (default 90), `--serve-top-n N` (default 3), `--max-mb N` (default 50), `--as-of YYYY-MM-DD`, `--save-baseline <path>`, `--input-format sqlite|jsonl`, `--format text|json`.

## The six rules

| # | Rule | What it checks | Severity |
|---|---|---|---|
| 1 | `secret-in-log` | Known-prefix tokens, credential URLs, Authorization headers, high-entropy strings near a secret keyword or host. A finding **never prints the matched value** - only the kind, turn id, offset and length. | error |
| 2 | `superseded-served` | Contradiction pairs (two current claims, same subject + predicate, different values, overlapping windows) **and** a serve simulation: the log's own FTS is run for the subject terms; if a turn stating the OLD value ranks in the top N, the old fact is SERVED, with query, rank, turn id and a redacted snippet. | error |
| 3 | `stale` | A current claim older than `--stale-days` with no newer claim on the same subject + predicate and no turn after `observed_at` that restates the value. | warning |
| 4 | `retention` | No `retention_days` in config; log span longer than `retention_days`; size over `--max-mb`; no redaction pass recorded (`last_redaction` null) or older than 90 days. | warning |
| 5 | `provenance-less` | A turn with no `session_id`, `tool` and `source` (all three absent), or no timestamp. It cannot be traced back or re-checked. | error |
| 6 | `duplicate-turn` | Identical normalized turn text appearing 2+ times (short turns under 20 chars excluded). | warning |

Verdicts: **GOVERNED** (0 errors, 0 warnings, exit 0), **GAPS** (warnings only, exit 1), **UNGOVERNED** (any error, exit 1), **UNKNOWN** (unreadable log, missing `sqlite3` binary, unrecognized schema, exit 2). UNKNOWN is never a pass.

## Log format

A SQLite `.db` (or `.sqlite` / `.sqlite3`) with a `turns` table:

```sql
CREATE TABLE turns (
  id TEXT PRIMARY KEY,
  session_id TEXT,   -- may be NULL (provenance finding)
  seq INTEGER,
  role TEXT,         -- user | assistant | tool | system
  ts TEXT,           -- ISO-8601 UTC
  tool TEXT,         -- may be NULL
  source TEXT,       -- may be NULL
  text TEXT          -- verbatim turn text
);
```

An optional FTS5 virtual table `turns_fts` over `text` makes the serve simulation use the log's real index. Without it, the audit builds a transient in-memory index from the same turns at audit time (documented in the finding). Either way the log is never written to.

JSONL logs are also accepted: one turn per line, same fields. Use `--input-format jsonl` or a `.jsonl` extension.

A **claims file** (`claims.json`) lists operator-declared facts the log is checked against: `{ id, subject, predicate, value, observed_at, source?, status: "current" | "superseded", supersedes?, valid_from?, valid_to? }`. See `examples/claims.json`. A claims file that cannot be parsed fails loudly; it never silently audits as clean.

## CI gate

```yaml
- run: npm ci
- run: npm run build
- run: npx memlogaudit check
```

`check` reads `memlogaudit.json` (log path, claims path, thresholds) and exits 0 only on GOVERNED. `diff --baseline` catches regressions between runs: a new secret, a new superseded-served finding, a new retention finding, log growth over 10%, or a worsened verdict.

## Where rivals beat us

- **memory-autopsy** (brodewa369, v0.4.0) is the closest rival: it lints stored facts for duplicates, contradictions and staleness, has as-of time travel, and an optional embedding layer that catches paraphrase contradictions this tool cannot. But it audits **fact stores** (markdown / JSON / JSONL fact files), not the raw SQLite event log; it has no FTS serve-simulation, no secret-in-log rule, and no retention/size rule; and it can **mutate** stores with `--apply`, while memlogaudit is strictly read-only. Use memory-autopsy for fact files; use memlogaudit for the raw log.
- **Mem0 / Graphiti / Letta** are memory products, not auditors. Graphiti's per-fact LLM judgement is more accurate per fact than these deterministic checks; Mem0's retrieval is more token-efficient. memlogaudit is the audit layer, not a replacement memory.
- **memrot** (same author) audits a Relate `.rl` graph store: structured facts + embeddings + graph. memlogaudit audits the raw SQLite event log: unstructured turns + FTS. Different substrates, no overlap in checks: memrot cannot find a secret in a raw turn or prove a superseded turn is what a query returns; memlogaudit cannot read a `.rl` store.
- **Tardigrade's log library** is the substrate itself (describe / search / query tools over the event log), not an auditor. It is the thing being audited.

## Honest limits

- Deterministic checks catch same-subject conflicts and lexical matches. They do **not** catch semantic paraphrase contradictions. The serve-simulation proves what the log's FTS returns, not what a vector retriever would return.
- A `.db` log needs the `sqlite3` binary; without it, use a JSONL log.
- This tool audits a log. It never fixes one: there is no `--apply`, no write mode, no deletion. Fixing is the operator's job.
- The benchmark numbers in this README are Hatchery self-measured, not peer-reviewed; one vendor disputes the DolphinBench setup. See the caveat at the top.

## Roadmap

- `memlogaudit index`: build an FTS5 index on a *copy* of a log that lacks one.
- Optional semantic layer (local embeddings, off by default) for paraphrase contradictions, labelled as such.
- SARIF output for code-scanning integration.
- Watch mode: re-audit on log growth for long-running agents.

## License

MIT. See [LICENSE](LICENSE).
