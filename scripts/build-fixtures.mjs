/**
 * Rebuild test fixtures from their sources. Run after `npm run build`:
 *   node scripts/build-fixtures.mjs
 * - demo.sql / demo.jsonl / demo-claims.json: generated from src/seed-data.ts
 * - demo.db / essay-numbers.db / clean.db: built with the sqlite3 CLI
 *   from the matching .sql files (existing .db files are removed first).
 * The committed .db files are the fixtures the tests audit; the .sql files
 * are the human-readable source so anyone can rebuild and diff them.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { buildDemoJsonl, buildDemoSql, DEMO_CLAIMS } from "../dist/seed-data.js";

const FIX = new URL("../test/fixtures/", import.meta.url).pathname;

writeFileSync(`${FIX}demo.sql`, buildDemoSql());
writeFileSync(`${FIX}demo.jsonl`, buildDemoJsonl());
writeFileSync(`${FIX}demo-claims.json`, JSON.stringify(DEMO_CLAIMS, null, 2) + "\n");

for (const name of ["demo", "essay-numbers", "clean"]) {
  const db = `${FIX}${name}.db`;
  rmSync(db, { force: true });
  const sql = readFileSync(`${FIX}${name}.sql`, "utf8");
  execFileSync("sqlite3", [db], { input: sql, encoding: "utf8" });
  console.log(`built ${db}`);
}
console.log("fixtures rebuilt");
