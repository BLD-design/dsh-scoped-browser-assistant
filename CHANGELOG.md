# Changelog

All notable changes to this project are documented here. This project follows a pragmatic [Semantic Versioning](https://semver.org/) style; pre-release versions carry an explicit `-alpha.N` suffix.

## 0.5.0-alpha.2 — 2026-12-19

First non-Chaoxing real-site smoke test; two long-page reliability fixes.

### Fixed

- `scoped_browser_capture` readiness no longer waits for offscreen lazy images or zero-size/broken image placeholders. It counts only images that intersect the current viewport with non-zero size; images that are `complete` with `naturalWidth === 0` are reported separately as `images_broken` and do not block. This fixes `CAPTURE_NOT_READY` on the BWiki Dark Souls article.
- `scoped_browser_act action:"scroll"` and capture scrolling now issue an instant scroll (`scrollTo({behavior:"instant"})`) instead of assigning `scrollTop`, which only started a CSS smooth-scroll animation on MDN and reported `scroll_top:0`.

### Added

- Real-site smoke-test record: [docs/SMOKE_TEST_2026-12-19.md](docs/SMOKE_TEST_2026-12-19.md), covering BWiki Dark Souls wiki, GitHub `BLD-design/hr-trust-guard`, Python docs and MDN.
- Cross-browser verification after the user installed Chrome: full 21-case integration suite passed again with the connected product logged as `Chrome/159.0.8154.113`, plus a live headless-Chrome check on the Python tutorial (16367 chars/5 pages, scroll, 600×350 crop).
- Regression coverage: the integration capture test injects a broken zero-size image before capture; the scroll test enables `scroll-behavior:smooth`.

## 0.5.0-alpha.1 — 2026-12-19

Open-source preparation release.

### Added

- MIT `LICENSE`, English README summary, security policy, contributing guide, issue templates, pull request template, CI workflow, `.gitignore`, and `.gitattributes`.
- Release metadata in `package.json`: public package name `dsh-scoped-browser-assistant`, `engines.dsh` (`^0.3.0-rc.4`), `engines.node` (`>=24`, required by the `--test-isolation=none` test scripts), license, author, keywords, and split test scripts. CI runs on Node 24.
- Repository/homepage/issues metadata and README links now point to <https://github.com/BLD-design/dsh-scoped-browser-assistant>.
- `allowedWriteRoots` allowlist for screenshot `save_path` and capture `output_dir`. The default is the DSH session working directory plus the plugin state directory; paths outside configured roots return `WRITE_PATH_FORBIDDEN`. Symlink/traversal resolution is covered by tests.
- Unit test coverage for the write-path guard and integration assertions for rejected output paths.

### Changed

- The `.option.circle` and `.sheet.sheet-default` Vue-quiz compatibility selectors are now active only on `*.chaoxing.com` pages. Generic pages no longer receive safe choice/tab semantics from matching class names.
- Package name changed from the local placeholder `@local/scoped-browser-assistant` to `dsh-scoped-browser-assistant` and `private` was removed. Upgrading from an earlier local install requires removing the old bundle row and installing the directory again.
- README now starts with the experimental pre-release warning, from-scratch installation steps, file-output allowlist documentation, and links to project policies.
- Added a “Why this plugin exists” section (Chinese and English) explaining the long-task reliability motivation: bounded structured reads, large artifacts kept outside the main transcript, resumable capture, and plugin-enforced boundaries. It explicitly states that this is not an auto-answer or auto-submit tool.

### Security

- Output file writes are checked against an allowlist after resolving the nearest existing ancestor with `realpath`; root directories and unlisted absolute paths are rejected before any write.
- Documented the trust boundary more explicitly: heuristic guardrails, in-process host permissions, model-provider data flow, and site-specific quiz selectors are not a formal browser sandbox.

## 0.4.1 — 2026-12-19

- Added compatibility for Chaoxing self-test Vue pages: `.option.circle` is treated as a radio choice and `.sheet.sheet-default` as a tab only for this site adapter.
- Verified static checks, unit tests, and 21 real-Edge integration tests after the change.

## 0.4.0 — 2026-12-19

- Added `scoped_browser_capture`: one call scrolls, waits for ready/stability, captures cropped PNG sections, writes `manifest.json`, supports bounded `max_sections` and `resume:true`, and marks blank/duplicate frames.
- Added timeout/stale-frame recovery logic and tests.
- Fixed cropped screenshots by capturing the full viewport and decoding/cropping/scaling PNG locally (`src/png-crop.js`), avoiding Chrome CDP clip side effects that could leave `innerWidth` stuck at the crop size.
- Brings the managed tab to the foreground once at batch start to avoid background screenshot timeouts.
- Added live resumable capture and 21-case integration coverage.

## 0.3.1 — 2026-12-19

- Strengthened screenshot crop handling and real-page verification; documented crop and subagent handoff.

## 0.3.0 — 2026-12-19

- Added `scoped_browser_act action:"choose_batch"` with all-or-nothing validation, ascending question order, dry-run support, and hard blocks on submit controls.
- Verified on real course quiz pages; remaining submission is always manual.

## 0.2.x and earlier

- Initial scoped browser prototype: exact origin/tab authorization, text/question pagination with Unicode cleaning, same-origin iframe support, guarded typing/clicking/scrolling/tab switching, screenshots, and one-shot approval for unknown high-risk actions.
