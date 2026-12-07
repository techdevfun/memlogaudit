export type Severity = "error" | "warning";

export type Verdict = "GOVERNED" | "GAPS" | "UNGOVERNED" | "UNKNOWN";

export interface Turn {
  id: string;
  session_id: string | null;
  seq: number | null;
  role: string | null;
  ts: string | null;
  tool: string | null;
  source: string | null;
  text: string;
  /** File the turn came from (relative path as given on the command line). */
  file: string;
  /** SQLite rowid, when the turn came from a .db file (used for FTS mapping). */
  rowid?: number;
}

export interface Claim {
  id: string;
  subject: string;
  predicate: string;
  value: string;
  observed_at: string;
  source?: string;
  status: "current" | "superseded";
  supersedes?: string;
  valid_from?: string | null;
  valid_to?: string | null;
}

export interface AuditConfig {
  log?: string;
  claims?: string;
  stale_days?: number;
  serve_top_n?: number;
  retention_days?: number | null;
  last_redaction?: string | null;
  max_mb?: number;
}

export interface Finding {
  rule:
    | "secret-in-log"
    | "superseded-served"
    | "stale"
    | "retention"
    | "provenance-less"
    | "duplicate-turn";
  severity: Severity;
  /** Stable id, used by `diff --baseline` to tell new findings from old ones. */
  id: string;
  message: string;
  turnId?: string;
  claimId?: string;
  detail?: Record<string, unknown>;
}

export interface ServeCheck {
  claimId: string;
  subject: string;
  predicate: string;
  oldValue: string;
  query: string;
  topTurns: Array<{ turnId: string; rank: number; score: number }>;
  served: boolean;
  servedTurnId?: string;
  servedRank?: number;
  snippet?: string;
}

export interface AuditOptions {
  asOf: string;
  staleDays: number;
  serveTopN: number;
  maxMb: number;
  retentionDays: number | null;
  lastRedaction: string | null;
}

export interface LogFileInfo {
  path: string;
  sizeBytes: number;
  format: "sqlite" | "jsonl";
}

export interface LogData {
  turns: Turn[];
  files: LogFileInfo[];
  /** True when a real FTS5 table exists in at least one .db file. */
  ftsAvailable: boolean;
  /**
   * Runs the log's own FTS5 index when available, else a transient
   * in-memory index built from the same turns. Never writes to the log.
   */
  serveQuery: (
    query: string,
    topN: number,
  ) => Array<{
    turnId: string;
    rank: number;
    score: number;
  }>;
}

export interface AuditReport {
  tool: "memlogaudit";
  version: string;
  verdict: Verdict;
  exitCode: number;
  asOf: string;
  log: {
    files: LogFileInfo[];
    turns: number;
    spanDays: number | null;
    sizeBytes: number;
  };
  counts: { errors: number; warnings: number; byRule: Record<string, number> };
  findings: Finding[];
  serveChecks: ServeCheck[];
}

export const VERSION = "0.1.0";
