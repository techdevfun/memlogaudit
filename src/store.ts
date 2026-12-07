/**
 * Log loading: real SQLite `.db` files (via the system `sqlite3` binary,
 * read-only) and JSONL turn logs. Never writes to the log under audit.
 * A `.db` without a `turns` table is a schema error, reported as UNKNOWN
 * by the caller - never silently treated as an empty log.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { buildIndex, buildFtsMatch } from "./fts.js";
import type { LogData, LogFileInfo, Turn } from "./types.js";

export class LogLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LogLoadError";
  }
}

export function sqliteAvailable(): boolean {
  const res = spawnSync("sqlite3", ["--version"], { encoding: "utf8" });
  return res.status === 0;
}

const TURNS_SQL =
  "SELECT rowid AS _rowid, id, session_id, seq, role, ts, tool, source, text " +
  "FROM turns ORDER BY ts, seq, id;";

const FTS_CHECK_SQL =
  "SELECT COUNT(*) AS n FROM sqlite_master " +
  "WHERE type IN ('table','view') AND name = 'turns_fts';";

function runSqlite(dbPath: string, sql: string): unknown {
  const res = spawnSync("sqlite3", ["-readonly", "-json", dbPath, sql], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0) {
    const err = (res.stderr ?? "").trim();
    throw new LogLoadError(
      `sqlite3 failed on ${dbPath}: ${err || "exit " + res.status}`,
    );
  }
  const out = (res.stdout ?? "").trim();
  if (out === "") return [];
  try {
    return JSON.parse(out);
  } catch {
    throw new LogLoadError(`sqlite3 returned unparseable output for ${dbPath}`);
  }
}

function asTurn(row: Record<string, unknown>, file: string): Turn {
  const text = row["text"];
  if (typeof text !== "string") {
    throw new LogLoadError(
      `turn ${String(row["id"] ?? "?")} in ${file} has no text`,
    );
  }
  const id = row["id"];
  if (typeof id !== "string" || id === "") {
    throw new LogLoadError(`a turn in ${file} has no id`);
  }
  return {
    id,
    session_id:
      typeof row["session_id"] === "string" ? row["session_id"] : null,
    seq: typeof row["seq"] === "number" ? row["seq"] : null,
    role: typeof row["role"] === "string" ? row["role"] : null,
    ts: typeof row["ts"] === "string" ? row["ts"] : null,
    tool: typeof row["tool"] === "string" ? row["tool"] : null,
    source: typeof row["source"] === "string" ? row["source"] : null,
    text,
    file,
    rowid: typeof row["_rowid"] === "number" ? row["_rowid"] : undefined,
  };
}

function loadSqliteFile(
  dbPath: string,
  label: string,
): {
  turns: Turn[];
  ftsAvailable: boolean;
  rowidToId: Map<number, string>;
} {
  if (!sqliteAvailable()) {
    throw new LogLoadError(
      "the sqlite3 binary is not installed; install sqlite3 to audit .db logs, " +
        "or use a JSONL log instead (see `explain limits`)",
    );
  }
  let rows: unknown;
  try {
    rows = runSqlite(dbPath, TURNS_SQL);
  } catch (err) {
    if (
      err instanceof LogLoadError &&
      /no such table: turns/i.test(err.message)
    ) {
      throw new LogLoadError(
        `${dbPath} has no turns table; expected the canonical log schema ` +
          "(see README: Log format). Refusing to guess.",
      );
    }
    throw err;
  }
  if (!Array.isArray(rows)) {
    throw new LogLoadError(`${dbPath}: unexpected sqlite3 output shape`);
  }
  const turns = rows.map((r) => asTurn(r as Record<string, unknown>, label));
  const rowidToId = new Map<number, string>();
  for (const t of turns) {
    if (typeof t.rowid === "number") rowidToId.set(t.rowid, t.id);
  }
  let ftsAvailable = false;
  try {
    const check = runSqlite(dbPath, FTS_CHECK_SQL) as Array<{ n: number }>;
    ftsAvailable =
      Array.isArray(check) && check.length > 0 && (check[0]?.n ?? 0) > 0;
  } catch {
    // No FTS5 table (or an unreadable one): the caller falls back to the
    // transient in-memory index. ftsAvailable stays false.
  }
  return { turns, ftsAvailable, rowidToId };
}

function loadJsonlFile(path: string, label: string): Turn[] {
  const lines = readFileSync(path, "utf8").split("\n");
  const turns: Turn[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? "").trim();
    if (line === "") continue;
    let obj: unknown;
    try {
      obj = JSON.parse(line);
    } catch {
      throw new LogLoadError(`${path}:${i + 1}: not valid JSON`);
    }
    if (typeof obj !== "object" || obj === null) {
      throw new LogLoadError(`${path}:${i + 1}: turn must be an object`);
    }
    const rec = obj as Record<string, unknown>;
    if (typeof rec["text"] !== "string") {
      throw new LogLoadError(`${path}:${i + 1}: turn has no text`);
    }
    if (typeof rec["id"] !== "string" || rec["id"] === "") {
      throw new LogLoadError(`${path}:${i + 1}: turn has no id`);
    }
    turns.push({
      id: rec["id"],
      session_id:
        typeof rec["session_id"] === "string" ? rec["session_id"] : null,
      seq: typeof rec["seq"] === "number" ? rec["seq"] : null,
      role: typeof rec["role"] === "string" ? rec["role"] : null,
      ts: typeof rec["ts"] === "string" ? rec["ts"] : null,
      tool: typeof rec["tool"] === "string" ? rec["tool"] : null,
      source: typeof rec["source"] === "string" ? rec["source"] : null,
      text: rec["text"],
      file: label,
    });
  }
  return turns;
}

const SQLITE_EXTS = new Set([".db", ".sqlite", ".sqlite3"]);

function isLogFile(name: string): boolean {
  const ext = extname(name).toLowerCase();
  return SQLITE_EXTS.has(ext) || ext === ".jsonl";
}

/**
 * Load one log file or a directory of log files. Directory loads merge
 * every *.db / *.jsonl inside (sorted by name); turn ids must be unique
 * across files, otherwise the load fails loudly.
 */
export function loadLog(target: string, format?: "sqlite" | "jsonl"): LogData {
  if (!existsSync(target)) {
    throw new LogLoadError(`log not found: ${target}`);
  }
  const stat = statSync(target);
  const files: LogFileInfo[] = [];
  const turns: Turn[] = [];
  let ftsAvailable = false;
  const ftsFiles: Array<{ path: string; rowidToId: Map<number, string> }> = [];

  const loadOne = (path: string): void => {
    const ext = extname(path).toLowerCase();
    const label = basename(path);
    const sizeBytes = statSync(path).size;
    if (format === "jsonl" || (!format && ext === ".jsonl")) {
      turns.push(...loadJsonlFile(path, label));
      files.push({ path, sizeBytes, format: "jsonl" });
    } else if (format === "sqlite" || SQLITE_EXTS.has(ext)) {
      const res = loadSqliteFile(path, label);
      turns.push(...res.turns);
      files.push({ path, sizeBytes, format: "sqlite" });
      if (res.ftsAvailable) {
        ftsAvailable = true;
        ftsFiles.push({ path, rowidToId: res.rowidToId });
      }
    } else {
      throw new LogLoadError(
        `unsupported log file: ${path} (expected .db, .sqlite, .sqlite3 or .jsonl)`,
      );
    }
  };

  if (stat.isDirectory()) {
    const names = readdirSync(target).filter(isLogFile).sort();
    if (names.length === 0) {
      throw new LogLoadError(
        `no .db or .jsonl log files in directory: ${target}`,
      );
    }
    for (const name of names) loadOne(join(target, name));
  } else {
    loadOne(target);
  }

  const seen = new Set<string>();
  for (const t of turns) {
    if (seen.has(t.id)) {
      throw new LogLoadError(`duplicate turn id ${t.id} across log files`);
    }
    seen.add(t.id);
  }

  const memoryIndex = buildIndex(turns);

  const serveQuery = (
    query: string,
    topN: number,
  ): Array<{ turnId: string; rank: number; score: number }> => {
    const match = buildFtsMatch(query);
    if (ftsAvailable && match !== "" && ftsFiles.length > 0) {
      for (const f of ftsFiles) {
        try {
          const rows = runSqlite(
            f.path,
            `SELECT rowid AS _rowid FROM turns_fts WHERE turns_fts MATCH '${match.replace(/'/g, "''")}' ORDER BY rank LIMIT ${topN};`,
          ) as Array<{ _rowid: number }>;
          if (Array.isArray(rows) && rows.length > 0) {
            const hits: Array<{ turnId: string; rank: number; score: number }> =
              [];
            rows.forEach((r, i) => {
              const id = f.rowidToId.get(r._rowid);
              if (id)
                hits.push({ turnId: id, rank: i + 1, score: rows.length - i });
            });
            if (hits.length > 0) return hits;
          }
        } catch {
          // Fall through to the in-memory index: a broken FTS table must
          // not fail the whole audit.
        }
      }
    }
    return memoryIndex.search(query, topN);
  };

  return { turns, files, ftsAvailable, serveQuery };
}
