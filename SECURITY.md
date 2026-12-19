# Security policy

## Status

This plugin is **experimental pre-release software** (currently `0.5.0-alpha.2`). It has not received an independent security audit. Do not treat it as a browser sandbox or as a guarantee that a payment, login, exam, or other high-impact flow cannot be triggered.

The security model and known limitations are documented in [README.md](README.md#安全设计) (Chinese) and summarized in [README.en.md](README.en.md). Read them before deploying the plugin.

## Reporting a vulnerability

Please report security issues **privately** through the repository's GitHub **Security → Report a vulnerability** flow at <https://github.com/BLD-design/dsh-scoped-browser-assistant/security/advisories/new>. If private reporting is unavailable, open a minimal issue asking the maintainer for a private channel; do not post exploit details, credentials, or personal data in a public issue.

Include:

- plugin version and DSH version;
- operating system and browser version;
- a minimal reproduction, ideally against the local fixture or a synthetic page;
- the security impact and which guardrail was bypassed.

Do not attach real cookies, tokens, passwords, payment details, private screenshots, or other personal data. Redact logs before sending them.

## In scope

- bypassing origin or tab scope grants;
- bypassing the payment, credential, exam-submit, upload, or download hard blocks;
- a high-impact action executing without the required one-shot human confirmation;
- escaping `allowedWriteRoots` via `save_path` or `output_dir`, including traversal or symlink tricks;
- leaking credentials, input values, cookies, tokens, or unauthorized tabs into model-visible output;
- confusing approval prompts so that a user approves a different origin, tab, or action than the one executed.

## Out of scope / accepted limitations

- **Heuristic guardrails are not a formal sandbox.** A malicious page can craft misleading DOM, text, or labels. The plugin intentionally fails closed in many cases, but it cannot prove that every dangerous control is recognized.
- **The DSH host process is trusted.** The plugin runs in-process with the privileges of DSH and can launch a managed browser with a dedicated profile. It does not defend against a compromised host, a malicious plugin in the same profile, or an attacker with the same OS account.
- **User-approved or explicitly requested actions** (for example, opening a page the user just allowed, or typing ordinary text into a normal field) are expected behavior, not vulnerabilities.
- **Answer correctness and model quality** are out of scope. The plugin does not provide a grader or guarantee any answer is correct, and it will not submit an exam or quiz.
- **Third-party websites, extensions, and browser vulnerabilities** are out of scope.
- **Data leaves the machine by design when read/look is used**: extracted text and explicit screenshots are sent to the configured model provider. Screenshots and capture files are persisted locally until the user removes them.
- **Security issues in an old DSH version** should first be reproduced on the supported range declared in `package.json` (`engines.dsh`).

## Hard limits you should know about

- The allowlisted file outputs are a guardrail against path traversal and prompt-influenced writes, not an OS-level sandbox.
- The `.option.circle` and `.sheet.sheet-default` compatibility selectors are active only on `*.chaoxing.com` pages. They are a site-specific adapter, not a generic safe-click rule.
- Scope grants are held in plugin-process memory for the current DSH session and are cleared on plugin reload/unload or DSH restart. They are not persisted.
- `endpoint` attach mode and non-Windows platforms are not verified in the current release.

## Disclosure

Please allow the maintainer a reasonable opportunity to fix and release a patch before public disclosure. Credit will be given unless you prefer otherwise.
