# Scoped Browser Assistant

[中文说明（完整）](README.md)

> **Status: experimental alpha pre-release (`0.5.0-alpha.2`).** Not independently security-audited. This is a set of heuristic guardrails for DeepSeek Harness, not a browser sandbox and not a guarantee that every high-impact control is recognized. Do not use it to handle payments, passwords/credentials, exam submissions, or other high-stakes flows.

A host-only plugin for DeepSeek Harness that lets a model read only user-authorized pages and perform bounded browser interactions.

Repository: <https://github.com/BLD-design/dsh-scoped-browser-assistant> · Issues: <https://github.com/BLD-design/dsh-scoped-browser-assistant/issues>

## Why this exists

General-purpose computer control is valuable, but it gives a model a very wide surface. Long browser workflows — reading a large page, scrolling continuously, inspecting many questions/options, charts and formulas — can produce consecutive tool results of unpredictable size. In one real long-running task, a tool result grew to roughly 400k characters and the request sent to the model provider failed JSON parsing because of an incomplete Unicode escape; the bad message stayed in conversation history, so retries failed as well. The exact bad content can vary, but the lesson is general: **dumping all raw intermediate output from “see the page + act continuously” into the model conversation is fragile and hard to recover from.**

This plugin narrows those workflows into a browser-specific, bounded channel:

- **Bounded, structured reads** — Unicode-cleaned text paginated by grapheme; question records with only stem, type, option keys and selection state; no HTML, scripts, raw input values, or hidden nodes.
- **Large artifacts stay outside the main transcript** — screenshots use DSH image attachments or files; scrolling/capture runs inside the plugin with a `manifest.json`, and a subagent can read image paths.
- **Recoverable long tasks** — wait for readiness, retry timeouts/blank frames/stale frames, keep completed sections, and continue with `resume:true`.
- **Guardrails in the plugin** — exact origin/tab grants, navigation blocking, hard blocks for payment/credential/exam-submit controls, one-shot approval for unknown risky actions, and an output-path allowlist.

It is **not an auto-answer or auto-submit tool**: `choose_batch` only clicks single-choice options for explicitly supplied answers and never touches save/submit controls. Whether to answer, how to answer, and any final submission remain the user's decision after reviewing the page. Intended uses include study-material organization, public learning-page reading, accessibility assistance, and structured content extraction; it should not be used for impersonation, cheating, or bypassing access controls. General computer control remains appropriate for non-browser and cross-application tasks; this plugin complements it for **long, repetitive browser workflows that need traceability and resume**.

## What it provides

Seven tools:

- `scoped_browser_scope` — request exact origins or individual tabs from the user, inspect status, and revoke session grants.
- `scoped_browser_tabs` — list only tabs granted to this DSH session.
- `scoped_browser_open` — open an `http(s)` page or navigate an authorized tab.
- `scoped_browser_read` — extract Unicode-cleaned visible text or structured question lists with pagination (same-origin iframes only).
- `scoped_browser_look` — explicit screenshot of an authorized tab; optional viewport-relative crop/scale and `deliver:"file"` handoff to a subagent.
- `scoped_browser_capture` — backend loop that scrolls, waits for stability, captures cropped PNG sections, writes a `manifest.json`, and supports `resume:true`/`max_sections`.
- `scoped_browser_act` — guarded click, text input, scroll, tab switch, and all-or-nothing single-choice `choose_batch`.

## Install (from source)

Requirements: DSH `0.3.0-rc.4` on the verified path (Windows desktop; Node 24+; Edge/Chrome installed). Other platforms are not yet verified.

1. Clone or download this directory. No build step and no runtime dependencies are required.
2. In DSH, install this directory as a local plugin bundle — for example ask the assistant:

   > Install `C:\path\to\dsh-scoped-browser-assistant` as a local DSH plugin bundle and enable it.

   This corresponds to the plugin manager's `install_bundle` action with the absolute directory path.
3. Confirm the plugin named **守界浏览器助手 / Scoped Browser Assistant** is enabled and the seven `scoped_browser_*` tools appear.
4. On updates, re-enable the plugin row or reinstall the directory. Reload clears in-memory session grants.

## Safety model in one minute

- Only explicitly authorized origins/tabs are readable or actionable. Widening scope triggers a real DSH user question.
- Payment/purchase, password/OTP/credential, exam-submit, upload/download controls are hard-blocked. Login/credential pages and payment/exam contexts fail closed.
- Unknown or risky clicks require one-shot human approval. Choosing a radio option/normal navigation is the narrow safe set.
- Read tool output excludes HTML, cookies, localStorage, and input values. Explicit screenshots do enter the model context (and may contain visible sensitive content).
- Screenshot `save_path` and capture `output_dir` must be inside `allowedWriteRoots` (defaults to the DSH working directory, plus the plugin state directory). Outside paths return `WRITE_PATH_FORBIDDEN`. This is a path guardrail, not an OS sandbox.
- The plugin never submits an exam or quiz for you; any final submit must be done manually by the user.

Full details, limitations (Chinese), and threat model: [README.md](README.md), [SECURITY.md](SECURITY.md).

## Development

```powershell
npm run check
npm run test:unit
npm run test:integration   # real headless Edge/Chrome against local 127.0.0.1 fixtures only
```

The integration suite needs a normal desktop/DSH host process that may launch a real headless browser. CI runs checks and pure unit tests only; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Project status and limitations

- Verified on Windows 11 + DSH `0.3.0-rc.4` with **Edge 159** (real-site smoke plus local fixtures) and **Chrome 159** (21/21 real-browser integration suite plus a real-site read/scroll/crop check).
- `endpoint` attach mode and non-Windows platforms are unverified.
- DOM heuristics may block benign pages (fail-closed) or miss disguised controls; they are not a formal security boundary.
- Quiz-answer correctness is not guaranteed; the plugin is not a solver. Site-specific Vue quiz selectors are enabled only on `*.chaoxing.com`.
- Multiple test attempts showed variable answer accuracy. Treat it as assistive tooling, not an exam aid or reliable answer key.
- First non-Chaoxing smoke test (2026-12-19) covered BWiki Dark Souls wiki, GitHub `BLD-design/hr-trust-guard`, Python docs and MDN; results and remaining gaps: [docs/SMOKE_TEST_2026-12-19.md](docs/SMOKE_TEST_2026-12-19.md).

## License

MIT. See [LICENSE](LICENSE).
