# Contributing

Thanks for considering a contribution. This is an experimental DSH host-only plugin; small, well-tested changes are easiest to review.

## Development setup

Requirements:

- Node.js 22 or newer (the DSH bundled runtime is fine);
- DSH `0.3.0-rc.4` for the verified environment (see `engines.dsh`);
- a Chromium-based browser (Edge or Chrome) that the test process is allowed to launch headlessly.

The package has no third-party runtime dependencies and no build step.

```powershell
npm run check
npm run test:unit
npm run test:integration
```

`npm run test:integration` launches a real headless Chromium browser against only the local `127.0.0.1` fixture servers. It is not part of the default CI workflow because some sandboxed terminals cannot start a responsive renderer; run it on a normal desktop session before opening a pull request. If a sandbox blocks it, run from a permitted DSH host or ordinary desktop terminal.

## What to change where

| Area | File(s) |
|---|---|
| Tool schemas and descriptions | `src/tools.js` |
| Scope, permissions, interaction orchestration | `src/controller.js` |
| CDP browser lifecycle and navigation guard | `src/browser.js` |
| Injected page helpers (text, questions, clicks, scroll) | `src/page-runtime.js` |
| Deterministic safety policy | `src/policy.js` |
| Output path allowlist | `src/write-paths.js` |
| Unicode / pagination / scope | `src/unicode.js`, `src/pagination.js`, `src/scope.js` |
| Local test fixtures | `tests/fixture-server.mjs`, `tools/live-fixture-server.mjs` |

When changing a tool schema or behavior, update the Chinese README table and the relevant details section. Both `locale/zh.json` and `locale/en.json` must keep a recognizable title and description. If you add a module or asset, add it to `package.json#files` and `scripts/check.mjs` if it is required for loading.

## Safety-sensitive changes

Please treat these as security changes and describe the threat model in the pull request:

- selectors or rules that classify a click as a safe choice/navigation;
- origin/tab scope checks and redirect handling;
- payment, credential, exam-submit, upload/download blocks;
- approval prompt semantics;
- `allowedWriteRoots`, `save_path`, or `output_dir` handling.

Do not add a generic shortcut that turns arbitrary `button` elements into safe choices. Site-specific compatibility shims must be scoped to their exact host(s) or an explicit opt-in setting. Do not weaken a hard block; add regression coverage instead.

## Tests and fixtures

- Never add real account credentials, cookies, tokens, or captured private pages. Use synthetic pages served by the local fixture.
- Tests must not contact the internet or a real third-party account.
- Add a unit test for pure logic where possible; add an integration assertion for browser behavior.
- Keep existing evidence in test names and assertions meaningful rather than only increasing test count.

## Pull requests

- Keep each pull request focused; include before/after behavior and the tests you ran.
- Update `CHANGELOG.md` under an `Unreleased` or new version heading when the change is user visible.
- Do not include generated archives (`.zip`), logs, screenshots, `.sba-*` temporary directories, or personal paths.
- By contributing, you agree that your contribution is licensed under the repository's MIT License.

## Commit / review tone

Be precise about what was verified and what remains unverified. State platform, DSH version, and whether browser integration was actually run. Experimental features should remain clearly labeled until they have regression coverage and real-browser verification.
