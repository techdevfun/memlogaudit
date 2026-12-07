/**
 * `diff --baseline`: regression check of a fresh audit against a saved
 * baseline audit (JSON from a previous `audit --save-baseline` run).
 * A regression is: a new secret finding, a new superseded-served finding,
 * a new retention finding, log size growth over 10%, or a worsened verdict.
 * Fixes (findings present in the baseline but gone now) are reported but
 * never count as regressions.
 */
import type { AuditReport, Finding } from "./types.js";
import { verdictRank } from "./verdict.js";

export interface DiffResult {
  regressions: string[];
  fixed: string[];
  verdictWorsened: boolean;
  exitCode: number;
}

const REGRESSION_RULES = new Set([
  "secret-in-log",
  "superseded-served",
  "retention",
]);

export function diffReports(
  current: AuditReport,
  baseline: AuditReport,
): DiffResult {
  const baseIds = new Set(baseline.findings.map((f) => f.id));
  const curIds = new Set(current.findings.map((f) => f.id));
  const regressions: string[] = [];
  const fixed: string[] = [];

  for (const f of current.findings) {
    if (!baseIds.has(f.id) && REGRESSION_RULES.has(f.rule)) {
      regressions.push(`new ${f.rule}: ${f.message}`);
    }
  }
  for (const f of baseline.findings) {
    if (!curIds.has(f.id)) {
      fixed.push(`fixed ${f.rule}: ${f.message}`);
    }
  }
  if (
    current.log.sizeBytes > baseline.log.sizeBytes * 1.1 &&
    baseline.log.sizeBytes > 0
  ) {
    regressions.push(
      `retention: log grew from ${baseline.log.sizeBytes} to ${current.log.sizeBytes} bytes (>10%)`,
    );
  }
  const verdictWorsened =
    verdictRank(current.verdict) > verdictRank(baseline.verdict);
  if (verdictWorsened) {
    regressions.push(
      `verdict worsened: ${baseline.verdict} -> ${current.verdict}`,
    );
  }
  return {
    regressions,
    fixed,
    verdictWorsened,
    exitCode: regressions.length > 0 ? 1 : 0,
  };
}

export function parseBaseline(text: string, sourceName: string): AuditReport {
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new Error(`baseline ${sourceName}: not valid JSON`);
  }
  if (
    typeof obj !== "object" ||
    obj === null ||
    (obj as Record<string, unknown>)["tool"] !== "memlogaudit" ||
    !Array.isArray((obj as Record<string, unknown>)["findings"])
  ) {
    throw new Error(`baseline ${sourceName}: not a memlogaudit audit report`);
  }
  return obj as AuditReport;
}

export function findingById(
  report: AuditReport,
  id: string,
): Finding | undefined {
  return report.findings.find((f) => f.id === id);
}
