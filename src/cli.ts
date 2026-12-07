#!/usr/bin/env node
/**
 * memlogaudit - audit an agent's raw SQLite event log.
 * Zero dependencies, 100% local, read-only on the log. No LLM, no network.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { runAudit } from "./audit.js";
import { loadClaimsFile } from "./claims.js";
import { diffReports, parseBaseline } from "./diff.js";
import { TOPICS, listTopics } from "./explain.js";
import { initScaffold, seedLog } from "./init.js";
import { renderGateLine, renderJson, renderText } from "./report.js";
import { LogLoadError, loadLog } from "./store.js";
import type { AuditConfig, AuditOptions, AuditReport, Claim } from "./types.js";
import { VERSION } from "./types.js";

const HELP = `memlogaudit ${VERSION} - audit an agent's raw SQLite event log

Usage:
  memlogaudit init [--dir <path>]            scaffold memlogaudit.json + claims.json
  memlogaudit seed <path.db> [--format jsonl] build the seeded dirty demo log
  memlogaudit audit <log.db|log-dir|log.jsonl> [options]
  memlogaudit check [--config <path>]        one-line CI gate from memlogaudit.json
  memlogaudit diff <log> --baseline <path> [options]
  memlogaudit explain [topic]                rule docs with source + check date

Audit options:
  --claims <path>      claims file (default: claims from --config or ./claims.json)
  --config <path>      config file (default: ./memlogaudit.json when present)
  --stale-days N       stale threshold in days (default 90)
  --serve-top-n N      FTS top-N for the serve simulation (default 3)
  --max-mb N           log size budget in MB (default 50)
  --as-of YYYY-MM-DD   pin the audit date (default: today, UTC)
  --save-baseline <path>  write the JSON report for later diff
  --input-format sqlite|jsonl  force the log format (default: by extension)
  --format text|json   output format (default text)
  --json               shorthand for --format json

Verdicts: GOVERNED (exit 0), GAPS (exit 1), UNGOVERNED (exit 1), UNKNOWN (exit 2).
The log is never written to. Secret values are never printed.
`;

function fail(message: string, code = 2): never {
  console.error(`memlogaudit: ${message}`);
  process.exit(code);
}

function parseFlags(args: string[]): {
  positional: string[];
  flags: Map<string, string | true>;
} {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg.startsWith("--")) {
      const name = arg.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags.set(name, next);
        i += 1;
      } else {
        flags.set(name, true);
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function flagStr(
  flags: Map<string, string | true>,
  name: string,
): string | undefined {
  const v = flags.get(name);
  return typeof v === "string" ? v : undefined;
}

function flagNum(
  flags: Map<string, string | true>,
  name: string,
): number | undefined {
  const v = flagStr(flags, name);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) fail(`--${name} must be a number, got "${v}"`);
  return n;
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function loadConfig(path: string | undefined): AuditConfig {
  if (!path) return {};
  if (!existsSync(path)) fail(`config not found: ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8")) as AuditConfig;
  } catch {
    fail(`config ${path}: not valid JSON`);
  }
}

function resolveOptions(
  flags: Map<string, string | true>,
  config: AuditConfig,
): AuditOptions {
  const staleDays = flagNum(flags, "stale-days") ?? config.stale_days ?? 90;
  const serveTopN = flagNum(flags, "serve-top-n") ?? config.serve_top_n ?? 3;
  const maxMb = flagNum(flags, "max-mb") ?? config.max_mb ?? 50;
  const retentionDays =
    config.retention_days === undefined ? null : config.retention_days;
  const lastRedaction =
    config.last_redaction === undefined ? null : config.last_redaction;
  const asOf = flagStr(flags, "as-of") ?? todayUtc();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || Number.isNaN(Date.parse(asOf))) {
    fail(`--as-of must be YYYY-MM-DD, got "${asOf}"`);
  }
  return { asOf, staleDays, serveTopN, maxMb, retentionDays, lastRedaction };
}

function unknownReport(asOf: string): AuditReport {
  return {
    tool: "memlogaudit",
    version: VERSION,
    verdict: "UNKNOWN",
    exitCode: 2,
    asOf,
    log: { files: [], turns: 0, spanDays: null, sizeBytes: 0 },
    counts: { errors: 0, warnings: 0, byRule: {} },
    findings: [],
    serveChecks: [],
  };
}

function doAudit(
  target: string,
  flags: Map<string, string | true>,
  config: AuditConfig,
): AuditReport {
  const opts = resolveOptions(flags, config);
  const claimsPath =
    flagStr(flags, "claims") ??
    config.claims ??
    (existsSync("claims.json") ? "claims.json" : undefined);
  let claims: Claim[] = [];
  try {
    if (claimsPath) claims = loadClaimsFile(claimsPath);
  } catch (err) {
    fail((err as Error).message);
  }
  try {
    const inputFormat = flagStr(flags, "input-format");
    const format =
      inputFormat === "jsonl"
        ? "jsonl"
        : inputFormat === "sqlite"
          ? "sqlite"
          : undefined;
    const log = loadLog(target, format);
    return runAudit(log, claims, opts);
  } catch (err) {
    if (err instanceof LogLoadError) {
      const report = unknownReport(opts.asOf);
      const asJson = flags.has("json") || flagStr(flags, "format") === "json";
      if (asJson) {
        console.log(JSON.stringify({ ...report, error: err.message }, null, 2));
      } else {
        console.log(`memlogaudit audit: ${target} (as of ${opts.asOf})`);
        console.log(`Verdict: UNKNOWN - ${err.message}`);
      }
      process.exit(2);
    }
    throw err;
  }
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
    console.log(HELP);
    return;
  }
  if (args[0] === "--version" || args[0] === "-v") {
    console.log(`memlogaudit ${VERSION}`);
    return;
  }
  const cmd = args[0] as string;
  const { positional, flags } = parseFlags(args.slice(1));
  const asJson = flags.has("json") || flagStr(flags, "format") === "json";

  if (cmd === "init") {
    const dir = flagStr(flags, "dir") ?? ".";
    const made = initScaffold(dir);
    if (made.length === 0) {
      console.log(
        "init: memlogaudit.json and claims.json already exist, nothing changed",
      );
    } else {
      for (const f of made) console.log(`init: wrote ${f}`);
      console.log(
        "init: edit memlogaudit.json (log path, retention_days, last_redaction), then run: memlogaudit audit <log>",
      );
    }
    return;
  }

  if (cmd === "seed") {
    const target = positional[0];
    if (!target)
      fail("seed needs a path: memlogaudit seed <path.db> [--format jsonl]");
    const format = flagStr(flags, "format") === "jsonl" ? "jsonl" : "sqlite";
    try {
      const made = seedLog(target, format);
      for (const f of made) console.log(`seed: wrote ${f}`);
      const claimsFile = made[1] as string;
      console.log(
        `seed: dirty demo log ready - run: memlogaudit audit ${target} --claims ${claimsFile} --as-of 2026-07-01`,
      );
    } catch (err) {
      fail((err as Error).message);
    }
    return;
  }

  if (cmd === "audit") {
    const target = positional[0];
    if (!target)
      fail("audit needs a log: memlogaudit audit <log.db|log-dir|log.jsonl>");
    const configPath = flagStr(flags, "config");
    const config = loadConfig(
      configPath ??
        (existsSync("memlogaudit.json") ? "memlogaudit.json" : undefined),
    );
    const report = doAudit(target, flags, config);
    if (asJson) {
      console.log(renderJson(report));
    } else {
      console.log(renderText(report, target));
    }
    const savePath = flagStr(flags, "save-baseline");
    if (savePath) {
      writeFileSync(savePath, renderJson(report));
      console.log(`baseline saved: ${savePath}`);
    }
    process.exit(report.exitCode);
  }

  if (cmd === "check") {
    const configPath = flagStr(flags, "config") ?? "memlogaudit.json";
    const config = loadConfig(configPath);
    const target = config.log;
    if (!target) fail(`check: config ${configPath} has no "log" path`);
    const resolved = resolve(dirname(configPath), target);
    const flagsWithClaims = new Map(flags);
    if (!flagsWithClaims.has("claims") && config.claims) {
      flagsWithClaims.set(
        "claims",
        resolve(dirname(configPath), config.claims),
      );
    }
    const report = doAudit(resolved, flagsWithClaims, config);
    if (asJson) {
      console.log(renderJson(report));
    } else {
      console.log(renderGateLine(report));
    }
    process.exit(report.exitCode);
  }

  if (cmd === "diff") {
    const target = positional[0];
    const baselinePath = flagStr(flags, "baseline");
    if (!target)
      fail("diff needs a log: memlogaudit diff <log> --baseline <path>");
    if (!baselinePath) fail("diff needs --baseline <path>");
    const configPath = flagStr(flags, "config");
    const config = loadConfig(
      configPath ??
        (existsSync("memlogaudit.json") ? "memlogaudit.json" : undefined),
    );
    const baseline = parseBaseline(
      readFileSync(baselinePath, "utf8"),
      baselinePath,
    );
    const current = doAudit(target, flags, config);
    const result = diffReports(current, baseline);
    if (asJson) {
      console.log(
        JSON.stringify(
          { ...result, baseline: baselinePath, verdict: current.verdict },
          null,
          2,
        ),
      );
    } else {
      if (result.regressions.length === 0) {
        console.log("diff: no regressions against the baseline");
      } else {
        console.log("diff: REGRESSIONS against the baseline:");
        for (const r of result.regressions) console.log(`  - ${r}`);
      }
      for (const f of result.fixed) console.log(`  + ${f}`);
      console.log(
        `verdict: ${current.verdict} (baseline: ${baseline.verdict})`,
      );
    }
    process.exit(result.exitCode);
  }

  if (cmd === "explain") {
    const topic = positional[0];
    if (!topic) {
      console.log("explain topics: " + listTopics().join(", "));
      console.log("usage: memlogaudit explain <topic>");
      return;
    }
    const t = TOPICS[topic];
    if (!t)
      fail(`unknown topic "${topic}"; topics: ${listTopics().join(", ")}`);
    if (asJson) {
      console.log(JSON.stringify({ topic, ...t }, null, 2));
      return;
    }
    console.log(`explain: ${t.title}`);
    console.log("");
    for (const line of t.lines) console.log(line);
    console.log("");
    console.log(`Source: ${t.source}`);
    console.log(`Checked: ${t.checked}`);
    return;
  }

  fail(`unknown command "${cmd}"; run memlogaudit --help`);
}

main();
