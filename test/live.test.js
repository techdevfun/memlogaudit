import assert from "node:assert/strict";
import test from "node:test";

function softSkip(res) {
  return res.status === 403 || res.status === 429;
}

test("live: npm package name memlogaudit is still unclaimed (404)", async () => {
  let res;
  try {
    res = await fetch("https://registry.npmjs.org/memlogaudit");
  } catch {
    console.log("# SKIP npm name check: registry unreachable (soft skip)");
    return;
  }
  if (softSkip(res)) {
    console.log(
      `# SKIP npm name check: registry returned ${res.status} (soft skip)`,
    );
    return;
  }
  assert.equal(res.status, 404, `npm memlogaudit returned ${res.status}`);
});

test("live: org repo techdevfun/memlogaudit is 404 now or 200 after flip", async () => {
  let res;
  try {
    res = await fetch("https://api.github.com/repos/techdevfun/memlogaudit", {
      headers: { "User-Agent": "memlogaudit-live-test" },
    });
  } catch {
    console.log("# SKIP org repo check: GitHub API unreachable (soft skip)");
    return;
  }
  if (softSkip(res)) {
    console.log(
      `# SKIP org repo check: GitHub API returned ${res.status} (soft skip)`,
    );
    return;
  }
  assert.ok(
    res.status === 404 || res.status === 200,
    `org repo returned ${res.status}`,
  );
});

test("live: the Hatchery essay URL still serves (source of the benchmark numbers)", async () => {
  let res;
  try {
    res = await fetch(
      "https://hatchery.build/blog/the-bitter-lesson-for-agent-memory",
      { headers: { "User-Agent": "memlogaudit-live-test" } },
    );
  } catch {
    console.log("# SKIP essay check: hatchery.build unreachable (soft skip)");
    return;
  }
  if (softSkip(res)) {
    console.log(
      `# SKIP essay check: hatchery.build returned ${res.status} (soft skip)`,
    );
    return;
  }
  assert.equal(res.status, 200, `essay returned ${res.status}`);
});

test("live: the benchmark code repo still exists", async () => {
  let res;
  try {
    res = await fetch(
      "https://api.github.com/repos/clavia-labs/agent-memory-benchmarks",
      {
        headers: { "User-Agent": "memlogaudit-live-test" },
      },
    );
  } catch {
    console.log(
      "# SKIP benchmark repo check: GitHub API unreachable (soft skip)",
    );
    return;
  }
  if (softSkip(res)) {
    console.log(
      `# SKIP benchmark repo check: GitHub API returned ${res.status} (soft skip)`,
    );
    return;
  }
  assert.equal(res.status, 200, `benchmark repo returned ${res.status}`);
});
