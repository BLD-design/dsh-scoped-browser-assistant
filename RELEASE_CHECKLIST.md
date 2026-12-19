# Open-source release checklist

This file is for the maintainer before making the repository public. It is not part of the runtime.

## Before creating the public repository

- [x] Public repository URL and GitHub owner decided: <https://github.com/BLD-design/dsh-scoped-browser-assistant>.
- [x] Added `repository`, `homepage`, and `bugs` to `package.json`.
- [ ] Decide the copyright holder name in `LICENSE` and `author` in `package.json` (currently “Scoped Browser Assistant contributors”; change if you want your name).
- [ ] Decide whether to publish to npm. The package name `dsh-scoped-browser-assistant` should be checked for availability first; a scoped name such as `@your-name/dsh-scoped-browser-assistant` is also fine.
- [ ] If publishing to npm: update `README.md` install steps with the `npm` path and confirm the packed file list (`npm pack --dry-run` should include `README.en.md`, `LICENSE`, `src/write-paths.js`, `locale`, `icon.svg`, `cordis.patch.yml`).
- [ ] Read [SECURITY.md](SECURITY.md) and adjust the private reporting route if GitHub Security Advisories will not be enabled.

## Suggested repository settings

- [ ] Default branch `main`; enable Issues and Discussions (optional).
- [ ] Add repository description: `Experimental DeepSeek Harness plugin: scoped browser reading and guarded interaction with explicit user authorization.`
- [ ] Add topics: `deepseek-harness`, `dsh-plugin`, `browser-automation`, `cdp`, `security`, `experimental`.
- [ ] Enable private vulnerability reporting (Security tab).
- [ ] Enable branch protection for `main` (require CI) when contributors join.
- [ ] Add the zip/release artifacts only as GitHub Releases, not committed in the repository.

## First public release

- [ ] Tag `v0.5.0-alpha.1` and mark it **pre-release**.
- [ ] Include the source archive from the repository; if you attach a built zip, mention it is a snapshot and does not auto-update.
- [ ] Pin the verified environment in the release notes: DSH `0.3.0-rc.4`, Windows, Edge 159 + Chrome 159 (Chrome: 21/21 integration and real-site read/scroll/crop); attach mode and other platforms unverified.
- [ ] State clearly: experimental alpha, heuristic guardrails, not a sandbox, no guaranteed answer correctness, not for payments/credentials/exam submission.
- [ ] Mention screenshots can send visible page content to the configured model provider and are saved locally until deleted.
- [ ] Do not include private screenshots, question banks, account names, cookies, tokens, or any `.sba-*` temp files in release assets.

## Social post checklist

- [ ] Lead with what it does, not “fully safe”: scoped browser reading + guarded interaction for DSH.
- [ ] One concrete demo (local fixture or synthetic page) rather than real private course content.
- [ ] Link to the README, security policy, and known limitations.
- [ ] Invite security reports privately and invite contributors via Issues.
- [ ] Avoid claiming cost savings or answer accuracy that were not measured in a controlled way.

## Local verification before push

- [ ] `npm run check`
- [ ] `npm run test:unit` (12 tests as of this release)
- [ ] `npm run test:integration` (21 tests, real headless Edge/Chrome, local fixture only)
- [ ] Confirm the installed bundle in DSH after the package rename and reload.
- [ ] Confirm `allowedWriteRoots` rejects a path outside the working directory.
- [ ] Re-run `git status` / inspect staged files to ensure no temp artifacts or credentials.
