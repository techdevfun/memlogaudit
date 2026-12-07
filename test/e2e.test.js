import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const ROOT = new URL("..", import.meta.url).pathname;
const CLI = join(ROOT, "dist", "cli.js");
const FIXTURES = join(ROOT, "test", "fixtures");

function run(args, cwd = ROOT) {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: "utf-8",
  });
  return {
    code: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

function auditJson(args, cwd = ROOT) {
  const res = run([...args, "--json"], cwd);
  return { ...res, report: JSON.parse(res.stdout) };
}

test("e2e: demo .db audit finds exactly the planted ground truth", () => {
  const { code, report } = auditJson([
    "audit",
    join(FIXTURES, "demo.db"),
    "--claims",
    join(FIXTURES, "demo-claims.json"),
    "--as-of",
    "2026-07-01",
  ]);
  assert.equal(code, 1);
  assert.equal(report.verdict, "UNGOVERNED");
  assert.equal(report.counts.errors, 5);
  assert.equal(report.counts.warnings, 4);
  assert.equal(report.findings.length, 9);
  const ids = new Set(report.findings.map((f) => f.id));
  assert.ok(ids.has("secret:t-0007:anthropic-key:39"));
  assert.ok(ids.has("contradiction:c-db-15:c-db-16"));
  assert.ok([...ids].some((id) => id.startsWith("served:c-queue-8000:")));
  assert.ok(ids.has("stale:c-cache-ttl"));
  assert.ok(ids.has("retention:no-policy"));
  assert.ok(ids.has("retention:no-redaction-pass"));
  assert.ok(ids.has("provenance-less:t-noprov-1"));
  assert.ok(ids.has("provenance-less:t-noprov-2"));
  assert.equal([...ids].filter((id) => id.startsWith("duplicate:")).length, 1);
  // The serve simulation proves the old value is what a query returns.
  const served = report.serveChecks.find((s) => s.claimId === "c-queue-8000");
  assert.ok(served);
  assert.equal(served.served, true);
  assert.equal(served.servedRank, 1);
  assert.equal(served.servedTurnId, "t-0001");
});

test("e2e: demo audit never prints the fake secret value", () => {
  const res = run([
    "audit",
    join(FIXTURES, "demo.db"),
    "--claims",
    join(FIXTURES, "demo-claims.json"),
    "--as-of",
    "2026-07-01",
  ]);
  assert.ok(!res.stdout.includes("sk-ant-api03"));
  assert.ok(!res.stdout.includes("FAKEFAKE"));
  const { report } = auditJson([
    "audit",
    join(FIXTURES, "demo.db"),
    "--claims",
    join(FIXTURES, "demo-claims.json"),
    "--as-of",
    "2026-07-01",
  ]);
  assert.ok(!JSON.stringify(report).includes("sk-ant-api03"));
  assert.ok(!JSON.stringify(report).includes("FAKEFAKE"));
});

test("e2e: demo JSONL audit (in-memory index path) finds the same ground truth", () => {
  const { code, report } = auditJson([
    "audit",
    join(FIXTURES, "demo.jsonl"),
    "--claims",
    join(FIXTURES, "demo-claims.json"),
    "--as-of",
    "2026-07-01",
  ]);
  assert.equal(code, 1);
  assert.equal(report.verdict, "UNGOVERNED");
  assert.equal(report.counts.errors, 5);
  assert.equal(report.counts.warnings, 4);
  const served = report.serveChecks.find((s) => s.claimId === "c-queue-8000");
  assert.ok(served);
  assert.equal(served.served, true);
  assert.equal(served.servedTurnId, "t-0001");
});

test("e2e: essay-numbers fixture proves serve on the essay's public numbers", () => {
  const { code, report } = auditJson([
    "audit",
    join(FIXTURES, "essay-numbers.db"),
    "--claims",
    join(FIXTURES, "essay-numbers-claims.json"),
    "--as-of",
    "2026-12-07",
  ]);
  assert.equal(code, 1);
  const served = report.serveChecks.find((s) => s.claimId === "c-mem0-score");
  assert.ok(served);
  assert.equal(served.served, true);
  assert.equal(served.servedRank, 1);
  assert.equal(served.servedTurnId, "e-0001");
  assert.equal(
    report.findings.filter((f) => f.rule === "superseded-served").length,
    1,
  );
  assert.equal(
    report.findings.filter((f) => f.rule === "secret-in-log").length,
    0,
  );
});

test("e2e: clean fixture with a real config is GOVERNED, exit 0", () => {
  const dir = mkdtempSync(join(tmpdir(), "memlogaudit-clean-"));
  try {
    writeFileSync(
      join(dir, "memlogaudit.json"),
      JSON.stringify({
        log: join(FIXTURES, "clean.db"),
        claims: join(FIXTURES, "clean-claims.json"),
        stale_days: 90,
        serve_top_n: 3,
        retention_days: 365,
        last_redaction: "2026-12-06",
        max_mb: 50,
      }),
    );
    const res = run(["check", "--config", join(dir, "memlogaudit.json")], dir);
    assert.equal(res.code, 0, res.stdout + res.stderr);
    assert.ok(res.stdout.includes("GATE PASS"));
    assert.ok(res.stdout.includes("GOVERNED"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("e2e: check on the demo log fails the gate", () => {
  const dir = mkdtempSync(join(tmpdir(), "memlogaudit-gate-"));
  try {
    writeFileSync(
      join(dir, "memlogaudit.json"),
      JSON.stringify({
        log: join(FIXTURES, "demo.db"),
        claims: join(FIXTURES, "demo-claims.json"),
        stale_days: 90,
        serve_top_n: 3,
        retention_days: null,
        last_redaction: null,
        max_mb: 50,
      }),
    );
    const res = run(["check", "--config", join(dir, "memlogaudit.json")], dir);
    assert.equal(res.code, 1);
    assert.ok(res.stdout.includes("GATE FAIL"));
    assert.ok(res.stdout.includes("UNGOVERNED"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("e2e: diff finds no regression against its own baseline, and flags the demo against a clean baseline", () => {
  const dir = mkdtempSync(join(tmpdir(), "memlogaudit-diff-"));
  try {
    const baseline = join(dir, "baseline.json");
    const cleanConfig = join(dir, "clean.json");
    writeFileSync(
      cleanConfig,
      JSON.stringify({
        log: join(FIXTURES, "clean.db"),
        claims: join(FIXTURES, "clean-claims.json"),
        retention_days: 365,
        last_redaction: "2026-12-06",
      }),
    );
    const saved = run([
      "audit",
      join(FIXTURES, "clean.db"),
      "--claims",
      join(FIXTURES, "clean-claims.json"),
      "--config",
      cleanConfig,
      "--as-of",
      "2026-12-07",
      "--save-baseline",
      baseline,
    ]);
    assert.equal(saved.code, 0, saved.stdout + saved.stderr);
    assert.ok(existsSync(baseline));

    const same = run([
      "diff",
      join(FIXTURES, "clean.db"),
      "--baseline",
      baseline,
      "--claims",
      join(FIXTURES, "clean-claims.json"),
      "--config",
      cleanConfig,
      "--as-of",
      "2026-12-07",
    ]);
    assert.equal(same.code, 0, same.stdout + same.stderr);
    assert.ok(same.stdout.includes("no regressions"));

    const regressed = run([
      "diff",
      join(FIXTURES, "demo.db"),
      "--baseline",
      baseline,
      "--claims",
      join(FIXTURES, "demo-claims.json"),
      "--as-of",
      "2026-07-01",
    ]);
    assert.equal(regressed.code, 1);
    assert.ok(regressed.stdout.includes("new secret-in-log"));
    assert.ok(regressed.stdout.includes("new superseded-served"));
    assert.ok(regressed.stdout.includes("verdict worsened"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("e2e: init scaffolds config + claims and does not overwrite them", () => {
  const dir = mkdtempSync(join(tmpdir(), "memlogaudit-init-"));
  try {
    const first = run(["init", "--dir", dir], dir);
    assert.equal(first.code, 0);
    assert.ok(existsSync(join(dir, "memlogaudit.json")));
    assert.ok(existsSync(join(dir, "claims.json")));
    const config = JSON.parse(
      readFileSync(join(dir, "memlogaudit.json"), "utf8"),
    );
    assert.equal(config.stale_days, 90);
    assert.equal(config.retention_days, null);
    const second = run(["init", "--dir", dir], dir);
    assert.ok(second.stdout.includes("nothing changed"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("e2e: seed builds a log whose audit matches the committed fixture", () => {
  const dir = mkdtempSync(join(tmpdir(), "memlogaudit-seed-"));
  try {
    const db = join(dir, "demo.db");
    const seeded = run(["seed", db], dir);
    assert.equal(seeded.code, 0, seeded.stdout + seeded.stderr);
    assert.ok(existsSync(db));
    assert.ok(existsSync(join(dir, "demo-claims.json")));
    const dumpSeed = execFileSync("sqlite3", [db, ".dump"], {
      encoding: "utf8",
    });
    const dumpFixture = execFileSync(
      "sqlite3",
      [join(FIXTURES, "demo.db"), ".dump"],
      {
        encoding: "utf8",
      },
    );
    assert.equal(dumpSeed, dumpFixture);
    const again = run(["seed", db], dir);
    assert.notEqual(again.code, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("e2e: directory audit merges every .db inside it", () => {
  const dir = mkdtempSync(join(tmpdir(), "memlogaudit-dir-"));
  try {
    execFileSync("cp", [join(FIXTURES, "demo.db"), join(dir, "demo.db")]);
    execFileSync("cp", [join(FIXTURES, "clean.db"), join(dir, "clean.db")]);
    const { code, report } = auditJson([
      "audit",
      dir,
      "--claims",
      join(FIXTURES, "demo-claims.json"),
      "--as-of",
      "2026-07-01",
    ]);
    assert.equal(code, 1);
    assert.equal(report.log.files.length, 2);
    assert.equal(report.log.turns, 17);
    assert.equal(report.counts.errors, 5);
    assert.equal(report.counts.warnings, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("e2e: missing log is UNKNOWN, exit 2, never a fake pass", () => {
  const res = run([
    "audit",
    join(FIXTURES, "no-such.db"),
    "--as-of",
    "2026-07-01",
  ]);
  assert.equal(res.code, 2);
  assert.ok(res.stdout.includes("UNKNOWN"));
  const { report } = auditJson([
    "audit",
    join(FIXTURES, "no-such.db"),
    "--as-of",
    "2026-07-01",
  ]);
  assert.equal(report.verdict, "UNKNOWN");
  assert.equal(report.exitCode, 2);
});

test("e2e: a .db without a turns table is UNKNOWN, not an empty log", () => {
  const dir = mkdtempSync(join(tmpdir(), "memlogaudit-schema-"));
  try {
    const db = join(dir, "empty.db");
    execFileSync("sqlite3", [db, "CREATE TABLE other (x TEXT);"], {
      encoding: "utf8",
    });
    const res = run(["audit", db, "--as-of", "2026-07-01"]);
    assert.equal(res.code, 2);
    assert.ok(res.stdout.includes("UNKNOWN"));
    assert.ok(res.stdout.includes("no turns table"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("e2e: explain prints the rule with source and check date", () => {
  const res = run(["explain", "superseded"]);
  assert.equal(res.code, 0);
  assert.ok(res.stdout.includes("Serve simulation"));
  assert.ok(res.stdout.includes("Source:"));
  assert.ok(res.stdout.includes("Checked: 2026-12-07"));
  const bad = run(["explain", "no-such-topic"]);
  assert.notEqual(bad.code, 0);
});

test("e2e: --json is valid JSON on every command", () => {
  const cases = [
    {
      args: [
        "audit",
        join(FIXTURES, "demo.db"),
        "--claims",
        join(FIXTURES, "demo-claims.json"),
        "--as-of",
        "2026-07-01",
      ],
      codes: [1], // UNGOVERNED exits 1; the output must still be valid JSON
    },
    { args: ["explain", "limits"], codes: [0] },
  ];
  for (const { args, codes } of cases) {
    const res = run([...args, "--json"]);
    assert.ok(codes.includes(res.code), res.stdout + res.stderr);
    assert.doesNotThrow(() => JSON.parse(res.stdout));
  }
});
