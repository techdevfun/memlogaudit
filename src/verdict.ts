/** Verdict from finding counts. UNKNOWN is decided by the caller on load failure. */
import type { Finding, Verdict } from "./types.js";

export function computeVerdict(findings: Finding[]): Verdict {
  const errors = findings.filter((f) => f.severity === "error").length;
  const warnings = findings.filter((f) => f.severity === "warning").length;
  if (errors > 0) return "UNGOVERNED";
  if (warnings > 0) return "GAPS";
  return "GOVERNED";
}

export function exitCodeForVerdict(verdict: Verdict): number {
  switch (verdict) {
    case "GOVERNED":
      return 0;
    case "GAPS":
    case "UNGOVERNED":
      return 1;
    case "UNKNOWN":
      return 2;
  }
}

/** Verdict ordering for `diff --baseline` (worsened = higher number). */
export function verdictRank(verdict: Verdict): number {
  switch (verdict) {
    case "GOVERNED":
      return 0;
    case "GAPS":
      return 1;
    case "UNGOVERNED":
      return 2;
    case "UNKNOWN":
      return 3;
  }
}
