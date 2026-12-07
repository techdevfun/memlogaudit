/**
 * Claims file parsing and validation. A claims file is JSON:
 *   { "claims": [ { id, subject, predicate, value, observed_at,
 *                   source?, status, supersedes?, valid_from?, valid_to? } ] }
 * Invalid files fail loudly with the exact problem - a claims file that
 * cannot be trusted must never silently audit as clean.
 */
import { readFileSync } from "node:fs";
import type { Claim } from "./types.js";

export function parseClaimsText(text: string, sourceName: string): Claim[] {
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new Error(`claims file ${sourceName}: not valid JSON`);
  }
  if (
    typeof obj !== "object" ||
    obj === null ||
    !Array.isArray((obj as Record<string, unknown>)["claims"])
  ) {
    throw new Error(`claims file ${sourceName}: expected { "claims": [...] }`);
  }
  const raw = (obj as Record<string, unknown>)["claims"] as unknown[];
  const claims: Claim[] = [];
  const ids = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const rec = raw[i] as Record<string, unknown>;
    const where = `${sourceName}:claims[${i}]`;
    const id = rec["id"];
    if (typeof id !== "string" || id === "")
      throw new Error(`${where}: missing id`);
    if (ids.has(id)) throw new Error(`${where}: duplicate claim id ${id}`);
    ids.add(id);
    const subject = rec["subject"];
    const predicate = rec["predicate"];
    const value = rec["value"];
    const observedAt = rec["observed_at"];
    if (typeof subject !== "string" || subject === "") {
      throw new Error(`${where}: missing subject`);
    }
    if (typeof predicate !== "string" || predicate === "") {
      throw new Error(`${where}: missing predicate`);
    }
    if (typeof value !== "string" || value === "") {
      throw new Error(`${where}: missing value`);
    }
    if (
      typeof observedAt !== "string" ||
      Number.isNaN(Date.parse(observedAt))
    ) {
      throw new Error(`${where}: observed_at must be an ISO date`);
    }
    const status = rec["status"];
    if (status !== "current" && status !== "superseded") {
      throw new Error(`${where}: status must be "current" or "superseded"`);
    }
    const claim: Claim = {
      id,
      subject,
      predicate,
      value,
      observed_at: observedAt,
      status,
    };
    if (typeof rec["source"] === "string") claim.source = rec["source"];
    if (typeof rec["supersedes"] === "string")
      claim.supersedes = rec["supersedes"];
    if (typeof rec["valid_from"] === "string" || rec["valid_from"] === null) {
      claim.valid_from = rec["valid_from"] as string | null;
    }
    if (typeof rec["valid_to"] === "string" || rec["valid_to"] === null) {
      claim.valid_to = rec["valid_to"] as string | null;
    }
    claims.push(claim);
  }
  for (const claim of claims) {
    if (claim.supersedes && !ids.has(claim.supersedes)) {
      throw new Error(
        `claims file ${sourceName}: claim ${claim.id} supersedes unknown id ${claim.supersedes}`,
      );
    }
  }
  return claims;
}

export function loadClaimsFile(path: string): Claim[] {
  return parseClaimsText(readFileSync(path, "utf8"), path);
}

export function loadClaimsFileIfExists(path: string | undefined): Claim[] {
  if (!path) return [];
  return loadClaimsFile(path);
}
