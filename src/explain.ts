/**
 * `explain [topic]`: every rule with its source and the date it was
 * checked. Sources are the public documents the rule is built on; the
 * benchmark numbers carry their caveat here too.
 */
export interface Topic {
  title: string;
  lines: string[];
  source: string;
  checked: string;
}

const ESSAY =
  "Arjun Kumar (Hatchery), 'The bitter lesson for agent memory', 2026-12-02, " +
  "https://hatchery.build/blog/the-bitter-lesson-for-agent-memory";
const CHECKED = "2026-12-07";

export const TOPICS: Record<string, Topic> = {
  secrets: {
    title: "secret-in-log",
    lines: [
      "Scans every turn for known-prefix tokens (sk-, sk-ant-, ghp_,",
      "github_pat_, AKIA, xox-, sk_live_, AIza, hf_, npm_), credential URLs",
      "(scheme://user:pass@host), Authorization headers, and high-entropy",
      "strings (Shannon >= 4.5, 24+ chars) near a secret keyword or a host.",
      "A finding NEVER prints the matched value: only the kind, the turn id,",
      "the offset and the length. Snippets elsewhere are redacted the same way.",
      "A token that merely looks fake is still a finding: a real log does not",
      "distinguish a test key from a live one, and neither does this rule.",
    ],
    source:
      "Rule design: memlogaudit blueprint 2026-12-07. Secret handling follows " +
      "the same never-print rule as sessguard (#8).",
    checked: CHECKED,
  },
  superseded: {
    title: "superseded-served",
    lines: [
      "Two parts. (a) Contradiction pairs: two current claims, same subject",
      "and predicate, different values, overlapping validity windows.",
      "(b) Serve simulation: for each superseded claim, run the log's own",
      "FTS5 index (or a transient in-memory index when the log has no FTS5",
      "table) for the subject terms and take the top N turns. If a turn",
      "stating the OLD value ranks in the top N, the old fact is SERVED:",
      "the finding carries the query, the rank, the turn id and a redacted",
      "snippet. This is the proof a contradiction list alone cannot give.",
      "Deterministic checks catch same-subject conflicts. They do NOT catch",
      "semantic paraphrase contradictions; that is an explicit limit.",
    ],
    source:
      "Serve-simulation idea: the essay's closed-loop retrieval model " +
      "(agent runs FTS5 + read-only SQL over its own log). " +
      ESSAY,
    checked: CHECKED,
  },
  stale: {
    title: "stale",
    lines: [
      "A current claim older than --stale-days (default 90) with no newer",
      "claim on the same subject + predicate and no turn after observed_at",
      "that restates the value. A claim the log itself keeps confirming is",
      "not stale; a claim nobody has repeated or replaced in 90 days is.",
      "The threshold is operator-settable: pass --stale-days N.",
    ],
    source:
      "Staleness as the operator's worry: trend-log 2026-12-07 topic 1; " +
      "the same rule shape as memrot check 3 (stale, 2026-11-13).",
    checked: CHECKED,
  },
  retention: {
    title: "retention",
    lines: [
      "Four sub-checks: no retention_days in config (no deletion policy at",
      "all); log span longer than retention_days; file size over --max-mb",
      "(default 50); no redaction pass recorded (last_redaction null) or",
      "older than 90 days. A log that never forgets also never deletes, and",
      "a secret found by rule 1 stays searchable until a redaction pass",
      "removes it. Set retention_days and last_redaction in memlogaudit.json.",
    ],
    source:
      "Retention as a governance gap: the essay's L2 log is 'unlimited " +
      "capacity' by design (" +
      ESSAY +
      "). Unlimited storage is not a " +
      "retention policy.",
    checked: CHECKED,
  },
  provenance: {
    title: "provenance-less",
    lines: [
      "A turn with no session_id, no tool and no source (all three absent),",
      "or no timestamp, cannot be traced back to where it came from or",
      "re-checked against the thing it describes. Each such turn is one",
      "error-severity finding. A fact you cannot trace can never be",
      "re-checked, and a fact that cannot be re-checked can only be deleted.",
    ],
    source:
      "Provenance requirement: memrot check 5 (provenance-less fact, " +
      "2026-11-13); same principle applied to raw turns.",
    checked: CHECKED,
  },
  duplicates: {
    title: "duplicate-turn",
    lines: [
      "Identical normalized turn text (trimmed, whitespace collapsed,",
      "case-insensitive) appearing 2+ times. Short turns under 20 characters",
      "are excluded: 'OK' twice is not bloat. Repeated turns mean a log was",
      "re-ingested or a loop re-logged the same event; they inflate the",
      "retention story and can double-count evidence in serve results.",
    ],
    source: "Rule design: memlogaudit blueprint 2026-12-07.",
    checked: CHECKED,
  },
  verdicts: {
    title: "verdicts",
    lines: [
      "GOVERNED (exit 0): zero errors, zero warnings.",
      "GAPS (exit 1): warnings only; the log is usable but has known gaps.",
      "UNGOVERNED (exit 1): at least one error-severity finding.",
      "UNKNOWN (exit 2): the log could not be read (missing file, missing",
      "sqlite3 binary, unrecognized schema). UNKNOWN is never a pass.",
      "`check` exits 0 only on GOVERNED. `diff --baseline` exits 1 on any",
      "regression: a new secret, a new superseded-served finding, a new",
      "retention finding, log growth over 10%, or a worsened verdict.",
    ],
    source: "Verdict design: memlogaudit blueprint 2026-12-07.",
    checked: CHECKED,
  },
  limits: {
    title: "honest limits",
    lines: [
      "The benchmark numbers this tool is built around are Hatchery's own",
      "runs, not peer-reviewed, with no independent replication yet. One",
      "vendor disputes the DolphinBench setup. Never quote 85.7% vs 70.7%",
      "as a settled conclusion; the README carries the same caveat.",
      "Deterministic checks do not catch semantic paraphrase contradictions.",
      "The serve-simulation proves what the log's FTS returns, not what a",
      "vector retriever would return. .db logs need the sqlite3 binary;",
      "without it, use a JSONL log (see README: Log format).",
      "This tool audits a log. It never fixes one: there is no --apply, no",
      "write mode, no deletion. Fixing is the operator's job.",
    ],
    source: ESSAY + "; caveat per trend-log 2026-12-07 topic 1.",
    checked: CHECKED,
  },
};

export function listTopics(): string[] {
  return Object.keys(TOPICS);
}
