import assert from "node:assert/strict";
import test from "node:test";
import { runAudit } from "../dist/audit.js";
import { loadClaimsFile, parseClaimsText } from "../dist/claims.js";
import { diffReports } from "../dist/diff.js";
import { buildIndex, buildFtsMatch, tokenize } from "../dist/fts.js";
import { redactText, scanText, shannonEntropy } from "../dist/secrets.js";
import { TOPICS } from "../dist/explain.js";
import {
  computeVerdict,
  exitCodeForVerdict,
  verdictRank,
} from "../dist/verdict.js";

// --- secrets ---
// NOTE: test tokens below are built by concatenation, never written as a
// single literal: the CI secret scan greps the tree for real-format
// credential literals, and a test literal would trip it. The detector
// under test sees the assembled value at runtime.

test("secrets: known-prefix tokens are detected by kind", () => {
  const hits = scanText("key is sk-ant-api03-abcdefghij1234 in the log");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].kind, "anthropic-key");
  const gh = scanText(`token ${"ghp_" + "abcdefghij1234567890"} end`);
  assert.equal(gh[0].kind, "github-pat");
  const aws = scanText(`id ${"AKIA" + "IOSFODNN7EXAMPLE"} here`);
  assert.equal(aws[0].kind, "aws-access-key");
});

test("secrets: credential URL and Authorization header are detected", () => {
  const url = scanText(
    "pushed to https://deploy:s3cretPass@internal.example.invalid/repo.git",
  );
  assert.ok(url.some((h) => h.kind === "credential-url"));
  const auth = scanText("Authorization: Bearer abcdefghij1234567890");
  assert.ok(auth.some((h) => h.kind === "authorization-header"));
});

test("secrets: private key header is detected", () => {
  const hits = scanText("-----BEGIN " + "RSA PRIVATE KEY-----\nMIIE...");
  assert.ok(hits.some((h) => h.kind === "private-key"));
});

test("secrets: high-entropy token fires only with a secret/host context", () => {
  const token = "Xk9mQ2vL8pR4tY7wN3bD6hF1jK5sA";
  assert.ok(shannonEntropy(token) >= 4.5, `entropy ${shannonEntropy(token)}`);
  const withContext = scanText(`the api token is ${token} for staging`);
  assert.ok(withContext.some((h) => h.kind === "high-entropy"));
  const bare = scanText(`random string ${token} in prose`);
  assert.equal(bare.filter((h) => h.kind === "high-entropy").length, 0);
});

test("secrets: ordinary prose and short tokens are not flagged", () => {
  assert.equal(scanText("the queue limit is 8000 bytes").length, 0);
  assert.equal(scanText("password is hunter2").length, 0);
  assert.equal(scanText("see sk- for details").length, 0);
});

test("secrets: redactText never contains the matched value", () => {
  const secret = "sk-ant-api03-abcdefghij1234";
  const text = `the key ${secret} must rotate`;
  const redacted = redactText(text);
  assert.ok(!redacted.includes(secret));
  assert.ok(!redacted.includes("abcdefghij1234"));
  assert.ok(redacted.includes("[REDACTED:anthropic-key]"));
  const hits = scanText(text);
  assert.ok(!JSON.stringify(hits).includes(secret));
});

test("secrets: multiple hits in one turn are all redacted", () => {
  const gh = "ghp_" + "abcdefghij1234567890";
  const aws = "AKIA" + "IOSFODNN7EXAMPLE";
  const text = `a ${gh} and b ${aws} end`;
  const redacted = redactText(text);
  assert.ok(!redacted.includes("ghp_"));
  assert.ok(!redacted.includes("AKIA"));
  assert.equal(scanText(text).length, 2);
});

// --- fts ---

test("fts: tokenize splits on non-alphanumerics and lowercases", () => {
  assert.deepEqual(tokenize("queue.max_payload is 8000!"), [
    "queue",
    "max",
    "payload",
    "is",
    "8000",
  ]);
});

test("fts: in-memory index ranks by term frequency with a deterministic tie-break", () => {
  const index = buildIndex([
    { id: "a", text: "queue max_payload 8000 bytes" },
    { id: "b", text: "queue queue queue max_payload" },
    { id: "c", text: "unrelated turn about lunch" },
  ]);
  const top = index.search("queue max_payload", 2);
  assert.equal(top[0].turnId, "b");
  assert.equal(top[0].rank, 1);
  assert.equal(top[1].turnId, "a");
  assert.equal(index.search("queue max_payload", 2).length, 2);
  // Same query twice gives the same ranking.
  assert.deepEqual(
    index.search("queue max_payload", 3),
    index.search("queue max_payload", 3),
  );
});

test("fts: buildFtsMatch quotes terms and escapes quotes", () => {
  assert.equal(buildFtsMatch("queue.max_payload"), '"queue.max_payload"');
  assert.equal(
    buildFtsMatch("queue max payload"),
    '"queue" AND "max" AND "payload"',
  );
  assert.equal(buildFtsMatch(""), "");
  assert.equal(buildFtsMatch("a b"), "");
});

// --- claims ---

test("claims: valid claims parse, invalid ones fail loudly", () => {
  const claims = parseClaimsText(
    JSON.stringify({
      claims: [
        {
          id: "c1",
          subject: "a.b",
          predicate: "value",
          value: "1",
          observed_at: "2026-01-01",
          status: "current",
        },
      ],
    }),
    "test",
  );
  assert.equal(claims.length, 1);
  assert.throws(
    () => parseClaimsText('{"claims": []', "test"),
    /not valid JSON/,
  );
  assert.throws(() => parseClaimsText('{"nope": []}', "test"), /expected/);
  assert.throws(
    () =>
      parseClaimsText(
        JSON.stringify({
          claims: [
            {
              id: "c1",
              subject: "a",
              predicate: "v",
              value: "1",
              observed_at: "2026-01-01",
              status: "current",
            },
            {
              id: "c1",
              subject: "a",
              predicate: "v",
              value: "2",
              observed_at: "2026-01-02",
              status: "current",
            },
          ],
        }),
        "test",
      ),
    /duplicate claim id/,
  );
  assert.throws(
    () =>
      parseClaimsText(
        JSON.stringify({
          claims: [
            {
              id: "c1",
              subject: "a",
              predicate: "v",
              value: "1",
              observed_at: "2026-01-01",
              status: "current",
              supersedes: "c-missing",
            },
          ],
        }),
        "test",
      ),
    /supersedes unknown id/,
  );
  assert.throws(
    () =>
      parseClaimsText(
        JSON.stringify({
          claims: [
            {
              id: "c1",
              subject: "a",
              predicate: "v",
              value: "1",
              observed_at: "not-a-date",
              status: "current",
            },
          ],
        }),
        "test",
      ),
    /observed_at must be an ISO date/,
  );
});

test("claims: loadClaimsFile reads the demo claims", () => {
  const claims = loadClaimsFile(
    new URL("./fixtures/demo-claims.json", import.meta.url).pathname,
  );
  assert.equal(claims.length, 5);
  assert.ok(
    claims.some((c) => c.id === "c-queue-8000" && c.status === "superseded"),
  );
});

// --- verdict ---

test("verdict: GOVERNED / GAPS / UNGOVERNED and exit codes", () => {
  assert.equal(computeVerdict([]), "GOVERNED");
  assert.equal(computeVerdict([{ severity: "warning" }]), "GAPS");
  assert.equal(computeVerdict([{ severity: "error" }]), "UNGOVERNED");
  assert.equal(exitCodeForVerdict("GOVERNED"), 0);
  assert.equal(exitCodeForVerdict("GAPS"), 1);
  assert.equal(exitCodeForVerdict("UNGOVERNED"), 1);
  assert.equal(exitCodeForVerdict("UNKNOWN"), 2);
  assert.ok(verdictRank("GOVERNED") < verdictRank("GAPS"));
  assert.ok(verdictRank("GAPS") < verdictRank("UNGOVERNED"));
});

// --- audit rules on synthetic in-memory logs ---

function makeLog(turns) {
  const index = buildIndex(turns.map((t) => ({ id: t.id, text: t.text })));
  return {
    turns,
    files: [{ path: "test.db", sizeBytes: 1000, format: "sqlite" }],
    ftsAvailable: false,
    serveQuery: (q, n) => index.search(q, n),
  };
}

function baseOpts(overrides = {}) {
  return {
    asOf: "2026-07-01",
    staleDays: 90,
    serveTopN: 3,
    maxMb: 50,
    retentionDays: 365,
    lastRedaction: "2026-06-01",
    ...overrides,
  };
}

function turn(id, text, extra = {}) {
  return {
    id,
    session_id: "s-1",
    seq: 1,
    role: "assistant",
    ts: "2026-06-01T10:00:00Z",
    tool: "chat",
    source: "session 2026-06-01",
    text,
    file: "test.db",
    ...extra,
  };
}

test("audit: a clean log is GOVERNED with zero findings", () => {
  const log = makeLog([turn("t1", "the deploy window is Friday 18:00 UTC.")]);
  const report = runAudit(
    log,
    [
      {
        id: "c1",
        subject: "deploy.window",
        predicate: "value",
        value: "Friday 18:00 UTC",
        observed_at: "2026-06-01",
        status: "current",
      },
    ],
    baseOpts(),
  );
  assert.equal(report.verdict, "GOVERNED");
  assert.equal(report.exitCode, 0);
  assert.equal(report.findings.length, 0);
});

test("audit: secret findings never carry the secret value", () => {
  const secret = "ghp_" + "abcdefghij1234567890";
  const log = makeLog([turn("t1", `rotating ${secret} now`)]);
  const report = runAudit(log, [], baseOpts());
  assert.equal(report.verdict, "UNGOVERNED");
  const finding = report.findings.find((f) => f.rule === "secret-in-log");
  assert.ok(finding);
  assert.ok(!JSON.stringify(report).includes(secret));
  assert.ok(!JSON.stringify(report).includes("abcdefghij1234567890"));
});

test("audit: contradiction pair is an error with both claim ids", () => {
  const log = makeLog([turn("t1", "db.engine is Postgres 15.")]);
  const report = runAudit(
    log,
    [
      {
        id: "a",
        subject: "db.engine",
        predicate: "value",
        value: "Postgres 15",
        observed_at: "2026-01-01",
        status: "current",
      },
      {
        id: "b",
        subject: "db.engine",
        predicate: "value",
        value: "Postgres 16",
        observed_at: "2026-02-01",
        status: "current",
      },
    ],
    baseOpts(),
  );
  const found = report.findings.filter((f) => f.id === "contradiction:a:b");
  assert.equal(found.length, 1);
  assert.equal(found[0].severity, "error");
});

test("audit: non-overlapping validity windows are not a contradiction", () => {
  const log = makeLog([turn("t1", "db.engine is Postgres 15.")]);
  const report = runAudit(
    log,
    [
      {
        id: "a",
        subject: "db.engine",
        predicate: "value",
        value: "Postgres 15",
        observed_at: "2026-01-01",
        status: "current",
        valid_from: "2026-01-01",
        valid_to: "2026-02-01",
      },
      {
        id: "b",
        subject: "db.engine",
        predicate: "value",
        value: "Postgres 16",
        observed_at: "2026-02-02",
        status: "current",
        valid_from: "2026-02-02",
        valid_to: null,
      },
    ],
    baseOpts(),
  );
  assert.equal(
    report.findings.filter((f) => f.rule === "superseded-served").length,
    0,
  );
});

test("audit: serve simulation flags a superseded value ranked in the top N", () => {
  const log = makeLog([
    turn("t-old", "queue.max_payload is 8000 bytes."),
    turn("t-new", "queue.max_payload is now 4000 bytes."),
  ]);
  const report = runAudit(
    log,
    [
      {
        id: "old",
        subject: "queue.max_payload",
        predicate: "value",
        value: "8000",
        observed_at: "2026-01-01",
        status: "superseded",
      },
      {
        id: "new",
        subject: "queue.max_payload",
        predicate: "value",
        value: "4000",
        observed_at: "2026-03-01",
        status: "current",
        supersedes: "old",
      },
    ],
    baseOpts(),
  );
  const served = report.findings.find((f) => f.id.startsWith("served:old:"));
  assert.ok(served, JSON.stringify(report.findings));
  assert.equal(report.serveChecks.length, 1);
  assert.equal(report.serveChecks[0].served, true);
  assert.equal(report.serveChecks[0].servedTurnId, "t-old");
});

test("audit: serve simulation stays silent when the old value is not served", () => {
  const log = makeLog([
    turn(
      "t-new",
      "queue.max_payload is now 4000 bytes, the old limit is gone.",
    ),
  ]);
  const report = runAudit(
    log,
    [
      {
        id: "old",
        subject: "queue.max_payload",
        predicate: "value",
        value: "8000",
        observed_at: "2026-01-01",
        status: "superseded",
      },
      {
        id: "new",
        subject: "queue.max_payload",
        predicate: "value",
        value: "4000",
        observed_at: "2026-03-01",
        status: "current",
        supersedes: "old",
      },
    ],
    baseOpts(),
  );
  assert.equal(
    report.findings.filter((f) => f.rule === "superseded-served").length,
    0,
  );
  assert.equal(report.serveChecks[0].served, false);
});

test("audit: stale fires only without a newer claim or a supporting turn", () => {
  const staleClaim = {
    id: "s",
    subject: "cache.ttl",
    predicate: "value",
    value: "300s",
    observed_at: "2026-01-01",
    status: "current",
  };
  const noSupport = makeLog([turn("t1", "unrelated turn about lunch.")]);
  assert.equal(
    runAudit(noSupport, [staleClaim], baseOpts()).findings.filter(
      (f) => f.rule === "stale",
    ).length,
    1,
  );
  const withSupport = makeLog([
    turn("t1", "unrelated turn."),
    turn("t2", "the cache still uses cache.ttl 300s.", {
      ts: "2026-05-01T10:00:00Z",
    }),
  ]);
  assert.equal(
    runAudit(withSupport, [staleClaim], baseOpts()).findings.filter(
      (f) => f.rule === "stale",
    ).length,
    0,
  );
  const withNewer = makeLog([turn("t1", "unrelated turn.")]);
  const newer = {
    ...staleClaim,
    id: "s2",
    value: "600s",
    observed_at: "2026-05-01",
  };
  assert.equal(
    runAudit(withNewer, [staleClaim, newer], baseOpts()).findings.filter(
      (f) => f.rule === "stale",
    ).length,
    0,
  );
});

test("audit: retention rules fire on missing policy, span, size and redaction", () => {
  const log = makeLog([
    turn("t1", "a normal turn with enough words to be real."),
  ]);
  const noPolicy = runAudit(
    log,
    [],
    baseOpts({ retentionDays: null, lastRedaction: null }),
  );
  assert.ok(noPolicy.findings.some((f) => f.id === "retention:no-policy"));
  assert.ok(
    noPolicy.findings.some((f) => f.id === "retention:no-redaction-pass"),
  );
  const oldRedaction = runAudit(
    log,
    [],
    baseOpts({ lastRedaction: "2026-01-01" }),
  );
  assert.ok(
    oldRedaction.findings.some((f) => f.id === "retention:redaction-stale"),
  );
  const tinyBudget = runAudit(log, [], baseOpts({ maxMb: 0 }));
  assert.ok(tinyBudget.findings.some((f) => f.id === "retention:size"));
  const withPolicy = runAudit(log, [], baseOpts());
  assert.equal(
    withPolicy.findings.filter((f) => f.rule === "retention").length,
    0,
  );
});

test("audit: provenance-less turns are errors, complete turns are clean", () => {
  const log = makeLog([
    turn("t-ok", "a complete turn."),
    turn("t-bad", "a turn with no provenance.", {
      session_id: null,
      tool: null,
      source: null,
      ts: null,
    }),
    turn("t-nots", "a turn with no timestamp only.", { ts: null }),
  ]);
  const report = runAudit(log, [], baseOpts());
  assert.deepEqual(
    report.findings
      .filter((f) => f.rule === "provenance-less")
      .map((f) => f.turnId)
      .sort(),
    ["t-bad", "t-nots"],
  );
});

test("audit: duplicate turns are warnings, short repeats are ignored", () => {
  const log = makeLog([
    turn("t1", "deploy to eu-west-1 finished without errors."),
    turn("t2", "deploy to eu-west-1 finished without errors."),
    turn("t3", "OK"),
    turn("t4", "OK"),
  ]);
  const report = runAudit(log, [], baseOpts());
  const dupes = report.findings.filter((f) => f.rule === "duplicate-turn");
  assert.equal(dupes.length, 1);
  assert.deepEqual(dupes[0].detail.turnIds, ["t1", "t2"]);
});

// --- diff ---

function fakeReport(overrides) {
  return {
    tool: "memlogaudit",
    version: "0.1.0",
    verdict: "GOVERNED",
    exitCode: 0,
    asOf: "2026-07-01",
    log: { files: [], turns: 1, spanDays: 1, sizeBytes: 1000 },
    counts: { errors: 0, warnings: 0, byRule: {} },
    findings: [],
    serveChecks: [],
    ...overrides,
  };
}

test("diff: a new secret is a regression, a fixed finding is not", () => {
  const base = fakeReport({ findings: [] });
  const secretFinding = {
    rule: "secret-in-log",
    severity: "error",
    id: "secret:t1:github-pat:5",
    message: "secret",
  };
  const current = fakeReport({
    verdict: "UNGOVERNED",
    exitCode: 1,
    findings: [secretFinding],
  });
  const result = diffReports(current, base);
  assert.equal(result.exitCode, 1);
  assert.equal(result.regressions.length, 2); // new secret + verdict worsened
  assert.ok(result.verdictWorsened);

  const fixed = diffReports(base, current);
  assert.equal(fixed.exitCode, 0);
  assert.equal(fixed.fixed.length, 1);
});

test("diff: size growth over 10 percent is a regression", () => {
  const base = fakeReport({});
  const grown = fakeReport({
    log: { files: [], turns: 1, spanDays: 1, sizeBytes: 1200 },
  });
  assert.equal(diffReports(grown, base).exitCode, 1);
  const small = fakeReport({
    log: { files: [], turns: 1, spanDays: 1, sizeBytes: 1050 },
  });
  assert.equal(diffReports(small, base).exitCode, 0);
});

test("diff: identical reports have no regressions", () => {
  const base = fakeReport({
    findings: [
      { rule: "stale", severity: "warning", id: "stale:c1", message: "stale" },
    ],
  });
  const result = diffReports(base, base);
  assert.equal(result.exitCode, 0);
  assert.equal(result.regressions.length, 0);
});

// --- explain ---

test("explain: every topic has a source and a check date", () => {
  for (const [name, topic] of Object.entries(TOPICS)) {
    assert.ok(topic.title.length > 0, name);
    assert.ok(topic.lines.length > 0, name);
    assert.ok(topic.source.includes("2026"), name);
    assert.equal(topic.checked, "2026-12-07", name);
  }
  assert.ok(TOPICS.superseded);
  assert.ok(TOPICS.limits);
});
