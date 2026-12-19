# Real-site smoke test — 2026-12-19

First non-Chaoxing smoke test of `scoped-browser-assistant` (`0.5.0-alpha.2`) on Windows 11, DSH `0.3.0-rc.4`, managed Edge 159, plus a cross-browser pass on Chrome 159. All pages were public and read-only; no login, payment, or form submission (except Python docs' ordinary GET search).

## Targets

### HuijiWiki — Dark Souls Chinese Wiki (user-confirmed target)

- `https://darksouls.huijiwiki.com/wiki/首页`
- Opened in the managed Edge profile; title `黑暗之魂中文维基 - 灰机wiki`. (Plain Node `fetch` returned 403 for this host, but the browser loaded it normally.)
- Home read: 625 chars, 1 page; includes a site-side “推荐加载失败 / 加载最近评论时发生了一个错误” message.
- `scoped_browser_act click` on the same-origin link `人物` navigated to `/wiki/人物`.
- Article read: 1734 chars, 1 page — all three game sections and NPC names were readable. Footer/site chrome adds some noise (QQ groups, site support links).
- `scoped_browser_act scroll` down 700: `scroll_top=700`, `scroll_height=6717`, `client_height=1080`, `at_top:false`.
- `scoped_browser_look`: full viewport 1912×1080 PNG after scroll (non-blank; left sidebar/chat and right background art are visible).
- `scoped_browser_capture`: new task with `crop {x:260,y:60,width:1260,height:780}`, `step:700`; 10 sections, `complete:true`, every `attempts:1`, 10 distinct hashes, 0 blank/duplicate flags, last scroll top 5637 `at_bottom:true`. All screenshots 1260×780 and non-blank. The capture starts from the top and runs to the bottom end-to-end.

### BWiki — Dark Souls Remastered Wiki

- `https://wiki.biligame.com/darksoulsremastered/首页`
- `scoped_browser_read(mode:"text")`: 913 cleaned chars, 1 page; includes article text but also some global navigation items.
- `scoped_browser_act click` on same-origin link `鸟巢兑换物品一览` navigated successfully.
- Article read: 673 chars, 1 page.
- `scoped_browser_act scroll` down 700: `scroll_top=700`, `scroll_height=1983`, `client_height=1080`.
- `scoped_browser_look`: full viewport 1912×1080 PNG; `crop {x:360,y:120,width:1150,height:500}` + `scale:1.5` returned 1725×750.
- `scoped_browser_capture` first failed with `CAPTURE_NOT_READY`: `images_total=20`, `images_incomplete=1`, `ready_state=complete`. The incomplete image was a zero-size broken placeholder whose `src` resolved to the page URL (`complete=true`, `naturalWidth=0`). See fix below.
- After the fix, `resume:true` captured 3 sections (`1150×630`, scroll tops `0`, `600`, `853`), `complete:true`, every section `attempts:1`, distinct hashes and non-blank PNGs.

### GitHub — `BLD-design/hr-trust-guard`

- `https://github.com/BLD-design/hr-trust-guard` (with the user's STEAM++ GitHub accelerator active for the managed browser).
- Opened successfully in the managed Edge profile.
- `scoped_browser_read(mode:"text")`: 6542 chars across 2 pages; page 2 read successfully (`has_more:false`). README body and repository metadata were readable; GitHub's own navigation chrome adds some noise at the start.
- No repository links were clicked.

### Python docs — Tutorial

- `https://docs.python.org/3/tutorial/introduction.html`
- `scoped_browser_read`: 16367 chars, 5 pages; page 1 and page 5 read; code blocks and prose present.
- Real typing: `scoped_browser_act type` into visible searchbox `Quick search` with `mutable sequence` → `applied:true`, `length:16`, no Enter.
- Real safe navigation: `click` on the top GET-search `Go` button → `/3/search.html`; extracted results (619 chars) included relevant sections.

### MDN — JavaScript `Array`

- `https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array`
- `scoped_browser_read`: 27463 chars, 7 pages; page 1 and page 7 read.
- `scoped_browser_read(mode:"questions")` on an article returned `0` items, as expected.
- Observed limitation: at the top of the article the extracted text (and `document.body.innerText`) contained narrative but none of the interactive code examples; `iframe` count was 0. They may be lazily loaded or rendered outside the ordinary DOM. Screenshot fallback was not separately validated for that section.
- `scoped_browser_act scroll` initially did nothing (`moved_by:0`, `scroll_top:0`) because MDN sets `html { scroll-behavior: smooth }` and the old code read `scrollTop` immediately after assignment. After the fix below: `scroll_down 800` returned `moved_by:800`, `scroll_top:1600`; `scroll top` returned `scroll_top:0`.

### Tabs

- Four tabs across four authorized origins were listed by `scoped_browser_tabs`.
- `scoped_browser_act switch_tab` to the GitHub tab succeeded and reported it as current.

### Google Chrome 159 — cross-browser verification

- Installed browser: `C:\Program Files\Google\Chrome\Application\chrome.exe`, version `159.0.8154.113`.
- The full 21-case real-browser integration suite was run against Chrome by setting `DSH_SCOPED_BROWSER_PATH` for the test process. Result: **21/21 passed**; the connected product was logged as `Chrome/159.0.8154.113` (not Edge).
- Real-site check on Chrome (headless managed profile via `BrowserController`): opened the Python tutorial, extracted 16367 chars / 5 pages; `scroll` down 600 → `scroll_top=600`, `scroll_height=9510`; `captureView` crop `{x:20,y:20,width:600,height:350}` returned a non-blank 600×350 PNG (12641 bytes, text/code visible).
- Chrome's test headless viewport was 764×485; an oversized initial crop (`1000×600`) correctly returned `CROP_OUT_OF_BOUNDS` and all checks stayed in the scoped origin.
- Edge-specific earlier sections above were not repeated on Chrome because the 21-case suite covers those capabilities and all passed.

## Findings fixed during the smoke test

1. **Capture blocked by zero-size/broken images.** `captureState` counted all `<img>` elements, including offscreen lazy images and zero-size broken placeholders. `waitForReady` now counts only images that intersect the current document viewport and have non-zero size; broken images (`complete` but `naturalWidth === 0`) are reported separately as `images_broken` and do not block. Runtime version bumped to 10.
2. **Smooth-scroll pages ignored scroll commands.** `scrollPage` used immediate `scrollTop =` assignment, which only starts a CSS smooth animation; the synchronous return saw the old position and `capture` could report a false `CAPTURE_SCROLL_STALLED`. It now uses `scrollTo({ top, behavior: 'instant' })` with a fallback to assignment.

Regression coverage: the existing real-Edge integration suite now injects a broken image before capture and enables `scroll-behavior:smooth` before the scroll test.

## Not yet covered in real sites

- `zh.wikipedia.org` (and other Wikipedia/Wikimedia hosts) timed out from this network. The accessible BWiki Dark Souls wiki was used first as a fallback; after the user clarified, the intended HuijiWiki target above was tested successfully.
- Real-site same-origin iframe, attach mode, macOS/Linux, login/SSO, CAPTCHA, PDFs, closed shadow DOM, cross-origin iframes, and download/upload flows. (Chrome 159 is covered by the integration suite and a real-site read/scroll/crop check above.)
