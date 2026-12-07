/** Text and JSON rendering of an audit report. */
import type { AuditReport } from "./types.js";

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1_000_000) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1_000_000).toFixed(1)} MB`;
}

export function renderText(report: AuditReport, targetLabel: string): string {
  const lines: string[] = [];
  lines.push(`memlogaudit audit: ${targetLabel} (as of ${report.asOf})`);
  const span =
    report.log.spanDays === null ? "n/a" : `${report.log.spanDays} days`;
  lines.push(
    `log: ${report.log.files.length} file(s), ${report.log.turns} turns, ` +
      `span ${span}, ${formatBytes(report.log.sizeBytes)}`,
  );
  lines.push(
    `Verdict: ${report.verdict} (${report.counts.errors} errors, ` +
      `${report.counts.warnings} warnings) - exit ${report.exitCode}`,
  );
  lines.push("");
  if (report.findings.length === 0) {
    lines.push("No findings. The log is governed.");
  } else {
    for (const f of report.findings) {
      lines.push(`[${f.severity}] ${f.rule} - ${f.message}`);
    }
  }
  const served = report.serveChecks.filter((s) => s.served).length;
  lines.push("");
  lines.push(
    `Serve simulation: ${report.serveChecks.length} superseded claim(s) ` +
      `checked, ${served} still served` +
      (report.log.files.some((f) => f.format === "sqlite")
        ? ""
        : " (in-memory index: no FTS5 table in the log)"),
  );
  return lines.join("\n");
}

export function renderJson(report: AuditReport): string {
  return JSON.stringify(report, null, 2);
}

export function renderGateLine(report: AuditReport): string {
  const ok = report.verdict === "GOVERNED";
  const label = ok ? "GATE PASS" : "GATE FAIL";
  return (
    `${label} - ${report.verdict} ` +
    `(${report.counts.errors} errors, ${report.counts.warnings} warnings)`
  );
}
