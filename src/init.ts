/**
 * `init` (scaffold config + empty claims file) and `seed` (build the
 * seeded dirty demo log). Neither command touches an existing log.
 */
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { sqliteAvailable } from "./store.js";
import { DEMO_CLAIMS, buildDemoJsonl, buildDemoSql } from "./seed-data.js";

export const DEFAULT_CONFIG = {
  log: "./demo.db",
  claims: "./claims.json",
  stale_days: 90,
  serve_top_n: 3,
  retention_days: null,
  last_redaction: null,
  max_mb: 50,
};

export function initScaffold(dir: string): string[] {
  const made: string[] = [];
  const configPath = join(dir, "memlogaudit.json");
  if (!existsSync(configPath)) {
    writeFileSync(configPath, JSON.stringify(DEFAULT_CONFIG, null, 2) + "\n");
    made.push(configPath);
  }
  const claimsPath = join(dir, "claims.json");
  if (!existsSync(claimsPath)) {
    writeFileSync(claimsPath, JSON.stringify({ claims: [] }, null, 2) + "\n");
    made.push(claimsPath);
  }
  return made;
}

export function seedLog(dbPath: string, format: "sqlite" | "jsonl"): string[] {
  if (existsSync(dbPath)) {
    throw new Error(`seed target already exists, remove it first: ${dbPath}`);
  }
  const made: string[] = [];
  if (format === "sqlite") {
    if (!sqliteAvailable()) {
      throw new Error(
        "the sqlite3 binary is not installed; install sqlite3 to seed a .db log, " +
          "or seed with --format jsonl",
      );
    }
    const res = spawnSync("sqlite3", [dbPath], {
      input: buildDemoSql(),
      encoding: "utf8",
    });
    if (res.status !== 0) {
      throw new Error(`sqlite3 seed failed: ${(res.stderr ?? "").trim()}`);
    }
    made.push(dbPath);
  } else {
    writeFileSync(dbPath, buildDemoJsonl());
    made.push(dbPath);
  }
  const claimsPath = join(
    dirname(dbPath),
    basename(dbPath).replace(/\.(db|sqlite|sqlite3)$/i, "") + "-claims.json",
  );
  writeFileSync(claimsPath, JSON.stringify(DEMO_CLAIMS, null, 2) + "\n");
  made.push(claimsPath);
  return made;
}
