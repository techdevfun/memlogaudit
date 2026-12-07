# Contributing

Issues and pull requests are welcome. Keep it small and evidence-first:

- Bug reports: include the exact command, the log shape (`.db` or `.jsonl`), and the full output. A reproduction against the seeded demo log (`memlogaudit seed demo.db`, then `memlogaudit audit demo.db --claims demo-claims.json --as-of 2026-07-01`) helps most.
- Code: TypeScript strict, zero runtime dependencies. Run `npm run build`, `npm test`, and `npm run lint` before opening a PR.
- Tests: every rule and every new flag needs a test. Live tests in `test/live.test.js` must soft-skip on 403/429 so CI stays green when a remote is unreachable.
- Docs: public content is English only, ASCII only. Never add install instructions for a package manager publish that has not happened yet.
- Secrets: never paste a real secret into an issue, a test, or a fixture. The demo log's token is a planted fake value (`sk-ant-api03-FAKE...`); use the same pattern for new fixtures.
