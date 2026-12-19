## What changed

<!-- Concise description and linked issue if any. -->

## Verification

- [ ] `npm run check`
- [ ] `npm run test:unit`
- [ ] `npm run test:integration` (real headless browser; state if not run and why)
- [ ] Manually verified the changed tool behavior in DSH, if UI/installed behavior changed

## Safety / privacy review

<!-- Does this touch scope, approvals, click classification, hard blocks, output paths, or screenshot retention? -->

- [ ] No credentials, cookies, tokens, private screenshots, generated archives, or `.sba-*` artifacts are included.
- [ ] Site-specific selectors remain scoped to their allowed host(s).
- [ ] `allowedWriteRoots` / path-guard behavior remains fail-closed.

## Notes for reviewers

<!-- Platform, DSH version, browser version, and anything left unverified. -->
