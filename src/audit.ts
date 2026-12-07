/**
 * The six audit rules. All deterministic, no LLM, no network, read-only
 * on the log. Every finding carries a stable id so `diff --baseline`
 * can tell a new finding from an old one.
 */
import { createHash } from "node:crypto";
import { redactText, scanText } from "./secrets.js";
import type {
  AuditOptions,
  AuditReport,
  Claim,
  Finding,
  LogData,
  ServeCheck,
  Turn,
} from "./types.js";
import { VERSION } from "./types.js";
import { computeVerdict, exitCodeForVerdict } from "./verdict.js";

export function daysBetween(aIso: string, bIso: string): number {
  return (Date.parse(bIso) - Date.parse(aIso)) / 86_400_000;
}

function normalizeText(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function subjectTerms(claim: Claim): string {
  return claim.subject.replace(/[^A-Za-z0-9]+/g, " ").trim();
}

function windowsOverlap(a: Claim, b: Claim): boolean {
  const aFrom = a.valid_from ?? "0000-01-01";
  const aTo = a.valid_to ?? "9999-12-31";
  const bFrom = b.valid_from ?? "0000-01-01";
  const bTo = b.valid_to ?? "9999-12-31";
  return aFrom <= bTo && bFrom <= aTo;
}

function snippetAround(text: string, needle: string, width = 160): string {
  const idx = text.toLowerCase().indexOf(needle.toLowerCase());
  const start = idx < 0 ? 0 : Math.max(0, idx - 40);
  const raw = text.slice(start, start + width);
  return redactText(raw).replace(/\s+/g, " ").trim();
}

export function runAudit(
  log: LogData,
  claims: Claim[],
  opts: AuditOptions,
): AuditReport {
  const findings: Finding[] = [];
  const serveChecks: ServeCheck[] = [];
  const turnById = new Map(log.turns.map((t) => [t.id, t]));

  // Rule 1 - secrets in raw turns. The finding never carries the value.
  for (const turn of log.turns) {
    for (const hit of scanText(turn.text)) {
      findings.push({
        rule: "secret-in-log",
        severity: "error",
        id: `secret:${turn.id}:${hit.kind}:${hit.offset}`,
        message:
          `secret in turn ${turn.id} (${turn.file}): ${hit.kind} at offset ` +
          `${hit.offset}, ${hit.length} chars - value redacted, rotate it`,
        turnId: turn.id,
        detail: {
          kind: hit.kind,
          offset: hit.offset,
          length: hit.length,
          file: turn.file,
        },
      });
    }
  }

  // Rule 2a - contradiction pairs: two current claims, same subject +
  // predicate, different values, overlapping validity windows.
  const current = claims.filter((c) => c.status === "current");
  for (let i = 0; i < current.length; i++) {
    for (let j = i + 1; j < current.length; j++) {
      const a = current[i] as Claim;
      const b = current[j] as Claim;
      if (a.subject !== b.subject || a.predicate !== b.predicate) continue;
      if (a.value === b.value) continue;
      if (!windowsOverlap(a, b)) continue;
      findings.push({
        rule: "superseded-served",
        severity: "error",
        id: `contradiction:${a.id}:${b.id}`,
        message:
          `contradiction: ${a.subject} ${a.predicate} is both "${a.value}" ` +
          `(${a.id}, ${a.observed_at}) and "${b.value}" (${b.id}, ${b.observed_at})`,
        claimId: a.id,
        detail: {
          claimA: a.id,
          claimB: b.id,
          valueA: a.value,
          valueB: b.value,
        },
      });
    }
  }

  // Rule 2b - superseded-but-served: run the log's own FTS for the
  // subject and check whether a turn stating the OLD value is served.
  const supersededIds = new Set<string>();
  for (const c of claims) {
    if (c.status === "superseded") supersededIds.add(c.id);
    if (c.supersedes) supersededIds.add(c.supersedes);
  }
  for (const claim of claims) {
    if (!supersededIds.has(claim.id)) continue;
    const query = subjectTerms(claim);
    const top = log.serveQuery(query, opts.serveTopN);
    const check: ServeCheck = {
      claimId: claim.id,
      subject: claim.subject,
      predicate: claim.predicate,
      oldValue: claim.value,
      query,
      topTurns: top,
      served: false,
    };
    for (const hit of top) {
      const turn = turnById.get(hit.turnId) as Turn | undefined;
      if (!turn) continue;
      if (turn.text.toLowerCase().includes(claim.value.toLowerCase())) {
        check.served = true;
        check.servedTurnId = turn.id;
        check.servedRank = hit.rank;
        check.snippet = snippetAround(turn.text, claim.value);
        findings.push({
          rule: "superseded-served",
          severity: "error",
          id: `served:${claim.id}:${turn.id}`,
          message:
            `superseded fact still served: ${claim.subject} = "${claim.value}" ` +
            `(${claim.id}) is returned at rank ${hit.rank} for query "${query}" ` +
            `by turn ${turn.id}`,
          turnId: turn.id,
          claimId: claim.id,
          detail: {
            query,
            rank: hit.rank,
            snippet: check.snippet,
            file: turn.file,
          },
        });
        break;
      }
    }
    serveChecks.push(check);
  }

  // Rule 3 - stale: a current claim older than staleDays with no newer
  // claim on the same subject + predicate and no supporting turn after
  // observed_at that restates the value.
  for (const claim of current) {
    const ageDays = daysBetween(claim.observed_at, opts.asOf + "T00:00:00Z");
    if (ageDays <= opts.staleDays) continue;
    const hasNewer = claims.some(
      (c) =>
        c.id !== claim.id &&
        c.subject === claim.subject &&
        c.predicate === claim.predicate &&
        Date.parse(c.observed_at) > Date.parse(claim.observed_at),
    );
    if (hasNewer) continue;
    const supported = log.turns.some(
      (t) =>
        t.ts !== null &&
        // Compare calendar dates, not timestamps: a turn from the same
        // day the claim was observed is the claim's own evidence, not a
        // later corroboration.
        t.ts.slice(0, 10) > claim.observed_at.slice(0, 10) &&
        t.text.toLowerCase().includes(claim.value.toLowerCase()),
    );
    if (supported) continue;
    findings.push({
      rule: "stale",
      severity: "warning",
      id: `stale:${claim.id}`,
      message:
        `stale: ${claim.subject} ${claim.predicate} = "${claim.value}" ` +
        `(${claim.id}) observed ${claim.observed_at}, ${Math.floor(ageDays)} days ago, ` +
        `never restated or replaced`,
      claimId: claim.id,
      detail: { ageDays: Math.floor(ageDays), staleDays: opts.staleDays },
    });
  }

  // Rule 4 - retention / size / redaction.
  const sizeBytes = log.files.reduce((sum, f) => sum + f.sizeBytes, 0);
  if (opts.retentionDays === null) {
    findings.push({
      rule: "retention",
      severity: "warning",
      id: "retention:no-policy",
      message:
        "retention: no retention_days in config - the log grows without a " +
        "deletion policy (set retention_days in memlogaudit.json)",
    });
  } else {
    const dated = log.turns.filter((t) => t.ts !== null) as Turn[];
    if (dated.length > 0) {
      const minTs = dated.reduce((a, b) => (a.ts! < b.ts! ? a : b))
        .ts as string;
      const maxTs = dated.reduce((a, b) => (a.ts! > b.ts! ? a : b))
        .ts as string;
      const spanDays = daysBetween(minTs, maxTs);
      if (spanDays > opts.retentionDays) {
        findings.push({
          rule: "retention",
          severity: "warning",
          id: "retention:span",
          message:
            `retention: log spans ${Math.floor(spanDays)} days, longer than ` +
            `retention_days=${opts.retentionDays} - turns older than the window ` +
            `are still present`,
          detail: {
            spanDays: Math.floor(spanDays),
            retentionDays: opts.retentionDays,
          },
        });
      }
    }
  }
  if (sizeBytes > opts.maxMb * 1_000_000) {
    findings.push({
      rule: "retention",
      severity: "warning",
      id: "retention:size",
      message:
        `retention: log is ${(sizeBytes / 1_000_000).toFixed(1)} MB, over ` +
        `max_mb=${opts.maxMb} - no size budget is enforced`,
      detail: { sizeBytes, maxMb: opts.maxMb },
    });
  }
  if (opts.lastRedaction === null) {
    findings.push({
      rule: "retention",
      severity: "warning",
      id: "retention:no-redaction-pass",
      message:
        "retention: no redaction pass recorded (last_redaction is null) - " +
        "secrets found by rule 1 have never been scrubbed from the log",
    });
  } else if (daysBetween(opts.lastRedaction, opts.asOf + "T00:00:00Z") > 90) {
    findings.push({
      rule: "retention",
      severity: "warning",
      id: "retention:redaction-stale",
      message:
        `retention: last redaction pass was ${opts.lastRedaction}, more than ` +
        `90 days ago`,
      detail: { lastRedaction: opts.lastRedaction },
    });
  }

  // Rule 5 - provenance-less turns: no session, no tool, no source, or no ts.
  for (const turn of log.turns) {
    const missingSession = !turn.session_id;
    const missingTool = !turn.tool;
    const missingSource = !turn.source;
    const missingTs = !turn.ts;
    if ((missingSession && missingTool && missingSource) || missingTs) {
      const missing = [
        missingSession ? "session_id" : null,
        missingTool ? "tool" : null,
        missingSource ? "source" : null,
        missingTs ? "ts" : null,
      ]
        .filter(Boolean)
        .join(", ");
      findings.push({
        rule: "provenance-less",
        severity: "error",
        id: `provenance-less:${turn.id}`,
        message: `provenance-less turn ${turn.id} (${turn.file}): missing ${missing} - it cannot be traced back or re-checked`,
        turnId: turn.id,
        detail: { missing, file: turn.file },
      });
    }
  }

  // Rule 6 - duplicate turns: identical normalized text, 2+ times.
  // Short turns (< 20 chars) are excluded: "OK" twice is not bloat.
  const byText = new Map<string, Turn[]>();
  for (const turn of log.turns) {
    const norm = normalizeText(turn.text).toLowerCase();
    if (norm.length < 20) continue;
    const list = byText.get(norm) ?? [];
    list.push(turn);
    byText.set(norm, list);
  }
  for (const [norm, dupes] of byText) {
    if (dupes.length < 2) continue;
    const hash = createHash("sha256").update(norm).digest("hex").slice(0, 12);
    findings.push({
      rule: "duplicate-turn",
      severity: "warning",
      id: `duplicate:${hash}`,
      message:
        `duplicate turn text ${dupes.length}x (turns ${dupes.map((t) => t.id).join(", ")}): ` +
        `"${redactText(norm).slice(0, 80)}"`,
      detail: { turnIds: dupes.map((t) => t.id), count: dupes.length },
    });
  }

  const verdict = computeVerdict(findings);
  const byRule: Record<string, number> = {};
  for (const f of findings) byRule[f.rule] = (byRule[f.rule] ?? 0) + 1;
  const dated = log.turns.filter((t) => t.ts !== null);
  let spanDays: number | null = null;
  if (dated.length > 0) {
    const minTs = dated.reduce((a, b) => (a.ts! < b.ts! ? a : b)).ts as string;
    const maxTs = dated.reduce((a, b) => (a.ts! > b.ts! ? a : b)).ts as string;
    spanDays = Math.floor(daysBetween(minTs, maxTs));
  }
  return {
    tool: "memlogaudit",
    version: VERSION,
    verdict,
    exitCode: exitCodeForVerdict(verdict),
    asOf: opts.asOf,
    log: {
      files: log.files,
      turns: log.turns.length,
      spanDays,
      sizeBytes,
    },
    counts: {
      errors: findings.filter((f) => f.severity === "error").length,
      warnings: findings.filter((f) => f.severity === "warning").length,
      byRule,
    },
    findings,
    serveChecks,
  };
}
