/**
 * This function is serialized with Function#toString and installed in a CDP
 * isolated world. It must therefore be completely self-contained: no imports
 * or references to module-scope helpers are allowed inside it.
 */
export function installPageRuntime() {
  const KEY = '__dsh_scoped_browser_assistant_v1'
  if (globalThis[KEY] && globalThis[KEY].version === 10) return { ready: true }

  const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g
  const SPACING = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\t]/g
  const MAX_EXTRACTED_TEXT = 500000
  const CHAOXING_QUIZ_HOST = /(^|\.)chaoxing\.com$/i
  const state = { counter: 1, elements: new Map() }

  function isChaoxingQuizDocument(doc) {
    try {
      return CHAOXING_QUIZ_HOST.test(String((doc && doc.defaultView && doc.defaultView.location && doc.defaultView.location.hostname) || ''))
    } catch {
      return false
    }
  }

  function clean(value) {
    if (value === null || value === undefined) return ''
    return String(value)
      .replace(/\r\n?/g, '\n')
      .replace(/[\u0085\u2028\u2029]/g, '\n')
      .replace(SPACING, ' ')
      .replace(INVISIBLE, '')
      .normalize('NFC')
      .replace(/[ ]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  }

  function inline(value) {
    return clean(value).replace(/\s*\n+\s*/g, ' ').replace(/ +/g, ' ').trim()
  }

  function clip(value, max) {
    const chars = Array.from(String(value))
    return chars.length <= max ? chars.join('') : chars.slice(0, Math.max(0, max - 1)).join('') + '…'
  }

  function styleOf(element) {
    const view = element.ownerDocument && element.ownerDocument.defaultView
    return (view || window).getComputedStyle(element)
  }

  function isHiddenByStyle(style, forText) {
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return true
    if (forText && (style.contentVisibility === 'hidden' || Number(style.opacity) === 0)) return true
    return false
  }

  function isAvailable(element, forText = false) {
    // Cross-realm safe: an element inside a same-origin child frame is not an
    // `instanceof` the top frame's Element constructor.
    if (!element || element.nodeType !== 1) return false
    if (element.closest('[hidden], [inert]')) return false
    if (forText && element.closest('[aria-hidden="true"]')) return false
    if (isHiddenByStyle(styleOf(element), forText)) return false
    if (element.getClientRects().length === 0 && styleOf(element).display !== 'contents') return false
    return true
  }

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'IFRAME', 'OBJECT', 'EMBED',
    'VIDEO', 'AUDIO', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'DATALIST', 'BUTTON',
  ])
  const BLOCK_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIALOG', 'DIV', 'DL', 'DT',
    'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE',
    'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
  ])
  const BLOCK_DISPLAY = /^(block|flex|grid|list-item|table|table-row|table-caption|table-cell|flow-root)$/

  function chooseContentRoot() {
    const mains = Array.from(document.querySelectorAll('main, [role="main"]')).filter(isAvailable)
    if (mains.length > 0) {
      const hasReadableChildFrame = accessibleChildDocuments(document).some(({ doc }) => inline(doc.body && doc.body.innerText || '').length > 20)
      return hasReadableChildFrame ? (document.body || document.documentElement) : mains[0]
    }
    const articles = Array.from(document.querySelectorAll('article')).filter(isAvailable)
    if (articles.length > 0) {
      articles.sort((a, b) => (b.innerText || '').length - (a.innerText || '').length)
      if ((articles[0].innerText || '').trim().length > 80) return articles[0]
    }
    return document.body || document.documentElement
  }

  function accessibleChildDocuments(doc) {
    const found = []
    for (const frame of Array.from(doc.querySelectorAll('iframe, frame'))) {
      try {
        if (!isAvailable(frame, true)) continue
        const child = frame.contentDocument || (frame.contentWindow && frame.contentWindow.document)
        // Cross-origin frame documents are intentionally inaccessible here.
        // Only the browser may navigate them; their text never reaches the model.
        if (child && child.documentElement && (child.body || child.documentElement)) found.push({ frame, doc: child })
      } catch {}
    }
    return found
  }

  function accessibleDocuments(rootDocument = document) {
    const documents = []
    const seen = new Set()
    const visit = (doc, depth) => {
      if (!doc || seen.has(doc) || depth > 10) return
      seen.add(doc)
      documents.push(doc)
      for (const { doc: child } of accessibleChildDocuments(doc)) visit(child, depth + 1)
    }
    visit(rootDocument, 0)
    return documents
  }

  function visibleText(root, excluded = null, maxChars = MAX_EXTRACTED_TEXT) {
    if (!root) return { text: '', truncated: false, frames_read: 0 }
    const rawParts = []
    let total = 0
    let truncated = false
    let framesRead = 0
    const rootIsBody = root === document.body || root === document.documentElement
    const seenDocuments = new Set([root.ownerDocument || document])

    const walk = (node, documentIsBody = rootIsBody) => {
      if (total > maxChars) { truncated = true; return }
      if (node.nodeType === Node.TEXT_NODE) {
        const value = String(node.nodeValue || '')
        rawParts.push(value)
        total += value.length
        return
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return
      const element = node
      if (excluded && excluded.has(element)) return
      const tag = element.tagName
      if (tag === 'IFRAME' || tag === 'FRAME') {
        if (element.getAttribute('aria-hidden') === 'true' || element.hasAttribute('hidden') || element.hasAttribute('inert')) return
        if (isHiddenByStyle(styleOf(element), true) || !isAvailable(element)) return
        let child = null
        try { child = element.contentDocument || (element.contentWindow && element.contentWindow.document) } catch {}
        if (child && !seenDocuments.has(child)) {
          const body = child.body || child.documentElement
          if (body) {
            seenDocuments.add(child)
            framesRead += 1
            rawParts.push('\n')
            walk(body, true)
            rawParts.push('\n')
          }
        }
        return
      }
      if (SKIP_TAGS.has(tag)) return
      if (tag === 'NAV' || tag === 'FOOTER' || tag === 'ASIDE') return
      if (documentIsBody && tag === 'HEADER') return
      if (element.getAttribute('aria-hidden') === 'true' || element.hasAttribute('hidden') || element.hasAttribute('inert')) return
      const style = styleOf(element)
      if (isHiddenByStyle(style, true)) return
      const role = (element.getAttribute('role') || '').toLowerCase()
      if (['button', 'tab', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'toolbar', 'navigation'].includes(role)) return
      if (tag === 'BR') {
        rawParts.push('\n')
        return
      }
      const isBlock = BLOCK_TAGS.has(tag) || BLOCK_DISPLAY.test(style.display)
      if (isBlock) rawParts.push('\n')
      for (const child of element.childNodes) walk(child, documentIsBody)
      if (isBlock) rawParts.push('\n')
    }
    walk(root)
    const text = clean(rawParts.join(''))
    return { text: text.slice(0, maxChars), truncated: truncated || text.length > maxChars, frames_read: framesRead }
  }

  function extractText() {
    const root = chooseContentRoot()
    const result = visibleText(root)
    return { title: clip(inline(document.title), 300), text: result.text, truncated: result.truncated, frames_read: result.frames_read }
  }

  function associatedLabelText(input) {
    let labels = []
    try { labels = input.labels ? Array.from(input.labels) : [] } catch {}
    if (labels.length === 0) {
      const closest = input.closest('label')
      if (closest) labels = [closest]
    }
    return labels.filter(isAvailable).map(label => inline(label.innerText || label.textContent || '')).filter(Boolean).join(' ')
  }

  function labelledByText(element) {
    const ids = (element.getAttribute('aria-labelledby') || '').trim().split(/\s+/).filter(Boolean)
    if (ids.length === 0) return ''
    const ownerDocument = element.ownerDocument || document
    return ids.map(id => {
      const target = ownerDocument.getElementById(id)
      return target && isAvailable(target) ? inline(target.innerText || target.textContent || '') : ''
    }).filter(Boolean).join(' ')
  }

  function impliedRole(element) {
    const tag = element.tagName
    if (tag === 'A' && element.hasAttribute('href')) return 'link'
    if (tag === 'BUTTON') return 'button'
    if (tag === 'SUMMARY') return 'summary'
    if (tag === 'TEXTAREA') return 'textbox'
    if (tag === 'SELECT') return 'combobox'
    if (tag === 'INPUT') {
      const type = String(element.type || '').toLowerCase()
      if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button'
      if (type === 'checkbox') return 'checkbox'
      if (type === 'radio') return 'radio'
      if (type === 'search') return 'searchbox'
      if (type === 'file') return 'button'
      return 'textbox'
    }
    if (element.isContentEditable) return 'textbox'
    const classTokens = typeof element.className === 'string' ? element.className.trim().split(/\s+/) : []
    if (isChaoxingQuizDocument(element.ownerDocument || document)) {
      if (classTokens.includes('option') && (classTokens.includes('circle') || element.querySelector('.option-choose'))) return 'radio'
      if (classTokens.includes('sheet') && classTokens.includes('sheet-default')) return 'tab'
    }
    return ''
  }

  function effectiveRole(element) {
    const tag = element.tagName
    // Intrinsic submit/button semantics cannot be weakened by a role attribute.
    if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'SUMMARY' || tag === 'A') {
      return impliedRole(element)
    }
    const explicit = (element.getAttribute('role') || '').trim().split(/\s+/)[0]
    if (explicit) return explicit.toLowerCase()
    return impliedRole(element)
  }

  function accessibleName(element, role) {
    const aria = inline(element.getAttribute('aria-label') || '')
    if (aria) return clip(aria, 400)
    const labelled = labelledByText(element)
    if (labelled) return clip(labelled, 400)
    const tag = element.tagName
    if (tag === 'INPUT') {
      const type = String(element.type || '').toLowerCase()
      if (['button', 'submit', 'reset'].includes(type)) return clip(inline(element.value || ''), 400)
      if (type === 'image') return clip(inline(element.alt || element.value || ''), 400)
      if (type === 'radio' || type === 'checkbox') {
        const label = associatedLabelText(element)
        if (label) return clip(label, 400)
        const title = inline(element.getAttribute('title') || '')
        if (title) return clip(title, 400)
        return clip(inline(element.value || ''), 400)
      }
    }
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      const label = associatedLabelText(element)
      if (label) return clip(label, 400)
      const placeholder = inline(element.getAttribute('placeholder') || '')
      if (placeholder) return clip(placeholder, 400)
      const title = inline(element.getAttribute('title') || '')
      if (title) return clip(title, 400)
      return ''
    }
    const text = inline(element.innerText || element.textContent || '')
    if (text) return clip(text, 400)
    const img = element.querySelector && element.querySelector('img[alt]')
    if (img) return clip(inline(img.getAttribute('alt') || ''), 400)
    return clip(inline(element.getAttribute('title') || ''), 400)
  }

  function inputType(element) {
    if (element.tagName === 'INPUT' || element.tagName === 'BUTTON') return String(element.type || '').toLowerCase()
    return ''
  }

  function isEffectiveSubmit(element) {
    const tag = element.tagName
    if (tag === 'BUTTON') return String(element.type || 'submit').toLowerCase() === 'submit'
    if (tag === 'INPUT') return ['submit', 'image'].includes(String(element.type || '').toLowerCase())
    return false
  }

  function elementMeta(element) {
    const tag = element.tagName
    const role = effectiveRole(element)
    const type = inputType(element)
    const className = typeof element.className === 'string' ? element.className : element.getAttribute('class') || ''
    const name = accessibleName(element, role)
    const text = clip(inline(element.innerText || element.textContent || ''), 400)
    const ownerDocument = element.ownerDocument || document
    const form = element.form || element.closest('form')
    let formAction = ''
    if (form) {
      try { formAction = new URL(form.getAttribute('action') || '', ownerDocument.baseURI).href } catch {}
    }
    let href = null
    if (tag === 'A' && element.hasAttribute('href')) {
      try { href = new URL(element.getAttribute('href'), ownerDocument.baseURI).href } catch { href = element.getAttribute('href') || '' }
    }
    let labels = ''
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') labels = clip(associatedLabelText(element), 300)
    const rawValue = ['button', 'submit', 'reset', 'radio', 'checkbox', 'image'].includes(type) ? inline(element.value || '') : ''
    return {
      tag,
      role,
      type,
      name,
      text,
      ariaLabel: clip(inline(element.getAttribute('aria-label') || ''), 240),
      labelledBy: clip(labelledByText(element), 240),
      title: clip(inline(element.getAttribute('title') || ''), 200),
      value: clip(rawValue, 200),
      elemId: clip(element.id || '', 160),
      nameAttr: clip(element.getAttribute('name') || '', 160),
      classTokens: clip(clean(className).replace(/\s+/g, ' '), 240),
      testId: clip(inline(element.getAttribute('data-testid') || element.getAttribute('data-test') || ''), 160),
      dataAction: clip(inline(element.getAttribute('data-action') || ''), 160),
      href,
      linkTarget: clip(inline(element.getAttribute('target') || ''), 40),
      download: tag === 'A' && element.hasAttribute('download'),
      disabled: element.disabled === true || element.getAttribute('aria-disabled') === 'true',
      effectiveSubmit: isEffectiveSubmit(element),
      formMethod: form ? String(form.method || 'get').toLowerCase() : '',
      formAction,
      contentEditable: element.isContentEditable === true,
      readOnly: element.readOnly === true,
      placeholder: clip(inline(element.getAttribute('placeholder') || ''), 240),
      autocomplete: clip(inline(element.getAttribute('autocomplete') || ''), 120),
      inputMode: clip(inline(element.getAttribute('inputmode') || ''), 60),
      labels,
      tagIndex: 0,
    }
  }

  function fieldMeta(element) {
    const tag = element.tagName
    const type = tag === 'INPUT' ? String(element.type || 'text').toLowerCase() : ''
    return {
      tag,
      role: effectiveRole(element) || 'textbox',
      type,
      name: '',
      ariaLabel: clip(inline(element.getAttribute('aria-label') || ''), 240),
      title: clip(inline(element.getAttribute('title') || ''), 200),
      elemId: clip(element.id || '', 160),
      nameAttr: clip(element.getAttribute('name') || '', 160),
      placeholder: clip(inline(element.getAttribute('placeholder') || ''), 240),
      labels: clip(tag === 'INPUT' || tag === 'TEXTAREA' ? associatedLabelText(element) : (element.getAttribute('aria-label') || ''), 300),
      autocomplete: clip(inline(element.getAttribute('autocomplete') || ''), 120),
      inputMode: clip(inline(element.getAttribute('inputmode') || ''), 60),
      contentEditable: element.isContentEditable === true,
      disabled: element.disabled === true || element.getAttribute('aria-disabled') === 'true',
      readOnly: element.readOnly === true,
      displayName: clip(
        inline(element.getAttribute('aria-label') || '') ||
        (tag === 'INPUT' || tag === 'TEXTAREA' ? associatedLabelText(element) : '') ||
        inline(element.getAttribute('placeholder') || '') ||
        inline(element.getAttribute('title') || '') ||
        clip(element.getAttribute('name') || '', 120) ||
        '(未命名字段)',
        160,
      ),
    }
  }

  function hasSensitiveAutocomplete(element) {
    const tokens = String(element.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/)
    return tokens.some(token => ['username', 'current-password', 'new-password', 'one-time-code', 'cc-number', 'cc-name', 'cc-csc', 'cc-exp', 'cc-exp-month', 'cc-exp-year', 'cc-type'].includes(token))
  }

  function pageInfo() {
    const text = visibleText(chooseContentRoot(), null, 12000)
    const headings = []
    const documents = accessibleDocuments(document)
    for (const doc of documents) {
      for (const heading of Array.from(doc.querySelectorAll('h1, h2, h3'))) {
        if (!isAvailable(heading, true)) continue
        const value = clip(inline(heading.innerText || heading.textContent || ''), 200)
        if (value) headings.push(value)
        if (headings.length >= 24) break
      }
      if (headings.length >= 24) break
    }
    let hasPasswordField = false
    let hasPaymentField = false
    for (const doc of documents) {
      for (const input of Array.from(doc.querySelectorAll('input'))) {
        const type = String(input.type || '').toLowerCase()
        const hints = [input.name, input.id, input.getAttribute('placeholder'), input.getAttribute('aria-label'), input.getAttribute('autocomplete')].filter(Boolean).join(' ')
        if (type === 'password' || hasSensitiveAutocomplete(input) && !/(^|\s)cc-/.test(hints.toLowerCase())) hasPasswordField = true
        if (/cc-(number|name|csc|exp)|card\s*number|cardnumber|cvv|cvc|credit\s*card|银行卡|信用卡|卡号|安全码/i.test(hints)) hasPaymentField = true
      }
    }
    return {
      title: clip(inline(document.title), 300),
      headings,
      sample: clip(text.text, 8000),
      hasPasswordField,
      hasPaymentField,
    }
  }

  const CLICK_SELECTOR = [
    'a[href]', 'button', 'input:not([type="hidden"])', 'textarea', 'select', 'summary',
    '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="radio"]', '[role="tab"]',
    '[role="option"]', '[role="menuitem"]', '[role="menuitemcheckbox"]', '[role="menuitemradio"]',
    '[role="switch"]', '[role="textbox"]', '[role="searchbox"]', '[role="combobox"]',
    '[contenteditable="true"]', '[onclick]',
  ].join(',')
  // These class-based selectors are a site compatibility shim for Chaoxing
  // quizzes only. They are deliberately not part of the generic selector:
  // arbitrary pages must not be able to obtain safe "choice" semantics merely
  // by imitating those class names.
  const CHAOXING_CLICK_SELECTOR = `${CLICK_SELECTOR},.option.circle,.sheet.sheet-default`

  function clickableElements() {
    const found = new Set()
    let scanned = 0
    outerClick: for (const doc of accessibleDocuments(document)) {
      const selector = isChaoxingQuizDocument(doc) ? CHAOXING_CLICK_SELECTOR : CLICK_SELECTOR
      for (const element of Array.from(doc.querySelectorAll(selector))) {
        if (++scanned > 5000) break outerClick
        if (!isAvailable(element)) continue
        const role = effectiveRole(element) || (element.hasAttribute('onclick') ? 'button' : '')
        if (!role) continue
        found.add(element)
      }
    }
    return Array.from(found)
  }

  function editableElements() {
    const elements = []
    for (const doc of accessibleDocuments(document)) {
      elements.push(...Array.from(doc.querySelectorAll('input:not([type="hidden"]), textarea, [contenteditable="true"], [role="textbox"], [role="searchbox"], [role="combobox"]')))
    }
    return elements.filter(element => {
      if (!isAvailable(element)) return false
      const tag = element.tagName
      if (tag === 'INPUT') {
        const type = String(element.type || 'text').toLowerCase()
        return ['text', 'search', 'email', 'url', 'tel', 'number', 'date', 'datetime-local', 'month', 'week', 'time', 'password', 'file'].includes(type)
      }
      return tag === 'TEXTAREA' || element.isContentEditable || ['textbox', 'searchbox', 'combobox'].includes((element.getAttribute('role') || '').toLowerCase())
    }).filter(element => {
      const type = element.tagName === 'INPUT' ? String(element.type || '').toLowerCase() : ''
      return !(element.tagName === 'INPUT' && ['checkbox', 'radio', 'button', 'submit', 'reset', 'hidden', 'range', 'color'].includes(type))
    })
  }

  function nameValues(meta) {
    return [meta.name, meta.text, meta.ariaLabel, meta.title, meta.placeholder, meta.labels, meta.value, meta.nameAttr]
      .map(inline).filter(Boolean)
  }

  function matchScore(meta, needle) {
    if (!needle) return { exact: false, includes: false }
    const wanted = needle.toLowerCase()
    const values = nameValues(meta).map(value => value.toLowerCase())
    if (values.some(value => value === wanted)) return { exact: true, includes: true }
    if (Array.from(wanted).length >= 2 && values.some(value => value.includes(wanted))) return { exact: false, includes: true }
    return { exact: false, includes: false }
  }

  function roleMatches(meta, wantedRole, element) {
    if (!wantedRole || wantedRole === 'any') return true
    if (wantedRole === 'editable') return editableElements().includes(element)
    if (wantedRole === 'menuitem') return ['menuitem', 'menuitemcheckbox', 'menuitemradio'].includes(meta.role)
    if (wantedRole === 'button') return meta.role === 'button'
    if (wantedRole === 'textbox') return ['textbox', 'searchbox', 'combobox'].includes(meta.role)
    return meta.role === wantedRole
  }

  function storeCandidate(element, meta) {
    const ref = state.counter++
    state.elements.set(ref, { element, meta: JSON.stringify(meta) })
    return { ref, meta }
  }

  function locateClick(payload) {
    state.elements.clear()
    const needle = inline(payload.target_text || '')
    const wantedRole = String(payload.target_role || 'any').toLowerCase()
    const matched = []
    for (const element of clickableElements()) {
      const meta = elementMeta(element)
      if (!roleMatches(meta, wantedRole, element)) continue
      const score = matchScore(meta, needle)
      if (!score.includes) continue
      matched.push({ element, meta, exact: score.exact })
    }
    const exact = matched.filter(item => item.exact)
    const chosen = (exact.length > 0 ? exact : matched).slice(0, 400)
    const candidates = chosen.map(item => {
      const stored = storeCandidate(item.element, item.meta)
      return { ref: stored.ref, ...stored.meta }
    })
    return {
      ok: true,
      total_matches: (exact.length > 0 ? exact : matched).length,
      candidates,
      page: pageInfo(),
    }
  }

  function locateEditable(payload) {
    state.elements.clear()
    const needle = inline(payload.target_text || '')
    const matched = []
    for (const element of editableElements()) {
      const meta = fieldMeta(element)
      const score = matchScore(meta, needle)
      if (needle && !score.includes) continue
      matched.push({ element, meta, exact: score.exact })
    }
    const exact = matched.filter(item => item.exact)
    const chosen = (exact.length > 0 ? exact : matched).slice(0, 40)
    const candidates = chosen.map(item => {
      const stored = storeCandidate(item.element, item.meta)
      return { ref: stored.ref, ...stored.meta }
    })
    return {
      ok: true,
      total_matches: needle ? (exact.length > 0 ? exact.length : matched.length) : matched.length,
      candidates,
      page: pageInfo(),
    }
  }

  function readRef(payload) {
    const entry = state.elements.get(payload.ref)
    if (!entry || !entry.element.isConnected) return { ok: false, code: 'STALE_TARGET' }
    const meta = entry.element.tagName === 'INPUT' || entry.element.tagName === 'TEXTAREA'
      ? (payload.kind === 'field' ? fieldMeta(entry.element) : elementMeta(entry.element))
      : elementMeta(entry.element)
    return { ok: true, meta }
  }

  function clickRef(payload) {
    const entry = state.elements.get(payload.ref)
    if (!entry || !entry.element.isConnected) return { ok: false, code: 'STALE_TARGET' }
    const meta = elementMeta(entry.element)
    if (JSON.stringify(meta) !== payload.expected) return { ok: false, code: 'TARGET_CHANGED' }
    if (entry.element.disabled === true || entry.element.getAttribute('aria-disabled') === 'true') return { ok: false, code: 'TARGET_DISABLED' }
    entry.element.click()
    return { ok: true }
  }

  function setValueRef(payload) {
    const entry = state.elements.get(payload.ref)
    if (!entry || !entry.element.isConnected) return { ok: false, code: 'STALE_TARGET' }
    const element = entry.element
    const meta = fieldMeta(element)
    if (JSON.stringify(meta) !== payload.expected) return { ok: false, code: 'TARGET_CHANGED' }
    if (meta.disabled) return { ok: false, code: 'TARGET_DISABLED' }
    if (meta.readOnly) return { ok: false, code: 'TARGET_READONLY' }
    const value = String(payload.text ?? '')
    try {
      element.scrollIntoView({ block: 'center', inline: 'nearest' })
      element.focus({ preventScroll: true })
    } catch {}
    if (element.isContentEditable) {
      element.textContent = value
      element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }))
      element.dispatchEvent(new Event('change', { bubbles: true }))
      const current = String(element.innerText || element.textContent || '').replace(/\r\n?/g, '\n')
      return { ok: true, applied: current === value, length: Array.from(current).length }
    }
    if (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA') {
      const prototype = element.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
      const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set
      setter.call(element, value)
      element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }))
      element.dispatchEvent(new Event('change', { bubbles: true }))
      const current = String(element.value ?? '')
      return { ok: true, applied: current === value, length: Array.from(current).length }
    }
    return { ok: false, code: 'NOT_EDITABLE' }
  }

  function scrollPage(payload) {
    let scroller = document.scrollingElement || document.documentElement
    const windowRoom = Math.max(0, scroller.scrollHeight - window.innerHeight)
    if (windowRoom < 10) {
      let node = document.elementFromPoint(Math.floor(window.innerWidth / 2), Math.floor(window.innerHeight / 2))
      while (node && node !== document.body && node !== document.documentElement) {
        const style = getComputedStyle(node)
        if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 10) {
          scroller = node
          break
        }
        node = node.parentElement
      }
    }
    const before = scroller.scrollTop
    const room = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
    const amount = Math.max(1, Math.min(5000, Number(payload.amount) || 600))
    let target = before
    if (payload.direction === 'top') target = 0
    else if (payload.direction === 'bottom') target = room
    else if (payload.direction === 'up') target = Math.max(0, before - amount)
    else target = Math.min(room, before + amount)
    // Pages with CSS scroll-behavior:smooth only start an animation on direct
    // scrollTop assignment; because this function reads the position
    // synchronously (and capture loops need the requested position now), use
    // an instant scroll. It falls back to direct assignment in old engines.
    try {
      scroller.scrollTo({ top: target, behavior: 'instant' })
    } catch {
      scroller.scrollTop = target
    }
    const after = scroller.scrollTop
    return {
      ok: true,
      moved_by: after - before,
      scroll_top: Math.round(after),
      scroll_height: Math.round(scroller.scrollHeight),
      client_height: Math.round(scroller.clientHeight),
      at_top: after <= 1,
      at_bottom: after >= room - 1,
    }
  }

  function captureState() {
    const scroller = document.scrollingElement || document.documentElement
    const docs = accessibleDocuments(document)
    let imagesTotal = 0
    let imagesIncomplete = 0
    let imagesBroken = 0
    let fontsLoaded = true
    let fontsKnown = 0
    for (const doc of docs) {
      const view = doc.defaultView || window
      for (const image of Array.from(doc.images || [])) {
        // Only images that can actually paint in this document's current
        // viewport should block a capture.  Zero-size placeholders and
        // broken images (complete but naturalWidth 0) can otherwise keep
        // capture loops waiting forever; offscreen lazy images are not part
        // of the current screenshot either.
        let rect
        try { rect = image.getBoundingClientRect() } catch { continue }
        if (!(rect.width > 0 && rect.height > 0)) continue
        let style
        try { style = view.getComputedStyle(image) } catch { style = null }
        if (style && (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse')) continue
        const viewWidth = Number(view.innerWidth) || 0
        const viewHeight = Number(view.innerHeight) || 0
        if (rect.bottom <= 0 || rect.top >= viewHeight || rect.right <= 0 || rect.left >= viewWidth) continue
        imagesTotal += 1
        if (image.complete && image.naturalWidth > 0) continue
        if (image.complete && image.naturalWidth === 0) {
          imagesBroken += 1
          continue
        }
        imagesIncomplete += 1
      }
      if (doc.fonts && typeof doc.fonts.status === 'string') {
        fontsKnown += 1
        if (doc.fonts.status !== 'loaded') fontsLoaded = false
      }
    }
    const top = Math.round(scroller.scrollTop)
    const room = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
    return {
      scroll_top: top,
      scroll_height: Math.round(scroller.scrollHeight),
      client_height: Math.round(scroller.clientHeight),
      viewport_width: Math.round(window.innerWidth),
      viewport_height: Math.round(window.innerHeight),
      at_top: top <= 1,
      at_bottom: top >= room - 1,
      ready_state: String(document.readyState || ''),
      images_total: imagesTotal,
      images_incomplete: imagesIncomplete,
      images_broken: imagesBroken,
      fonts_loaded: fontsLoaded,
      fonts_known: fontsKnown,
      frames_read: Math.max(0, docs.length - 1),
    }
  }

  // ---------------------------------------------------------------------
  // Structured question extraction
  // ---------------------------------------------------------------------

  const QUESTION_CLASSES = new Set([
    'question', 'questionitem', 'questionblock', 'questioncard', 'questioncontainer',
    'questionwrapper', 'questionwrap', 'questionbox', 'quizquestion', 'examquestion',
    'quizitem', 'examitem', 'singlequestion', 'choicequestion',
  ])
  const CHOICE_SELECTOR = 'input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"]'

  function isQuestionCandidateElement(element) {
    if (element.tagName === 'FIELDSET') return true
    if (['data-question', 'data-question-id', 'data-questionid', 'data-qid'].some(attr => element.hasAttribute(attr))) return true
    const raw = typeof element.className === 'string' ? element.className : element.getAttribute('class') || ''
    for (const token of raw.split(/\s+/)) {
      const normalized = token.toLowerCase().replace(/[-_]/g, '')
      if (QUESTION_CLASSES.has(normalized)) return true
    }
    return false
  }

  function groupKey(input) {
    const type = input.tagName === 'INPUT' ? String(input.type || '').toLowerCase() : (input.getAttribute('role') || '').toLowerCase()
    if (!['radio', 'checkbox'].includes(type)) return ''
    const name = input.getAttribute('name') || ''
    if (input.tagName === 'INPUT' && name) {
      const form = input.form
      const scope = form ? `form:${form.getAttribute('name') || form.getAttribute('action') || 'form'}` : 'doc'
      return `${type}:${scope}:${name}`
    }
    if (type === 'radio' || type === 'checkbox') {
      const fieldset = input.closest('fieldset')
      if (fieldset) return `${type}:fieldset:${fieldset.getAttribute('data-question-id') || '1'}`
    }
    return ''
  }

  function choiceNodesIn(container) {
    const nodes = []
    for (const node of Array.from(container.querySelectorAll(CHOICE_SELECTOR))) {
      if (!isAvailable(node)) continue
      if (node.tagName === 'INPUT' && ['radio', 'checkbox'].includes(String(node.type || '').toLowerCase())) nodes.push(node)
      else if (['radio', 'checkbox'].includes((node.getAttribute('role') || '').toLowerCase())) nodes.push(node)
    }
    return nodes
  }

  function optionTextAndLabel(node) {
    let labelNode = null
    let text = ''
    if (node.tagName === 'INPUT') {
      let labels = []
      try { labels = node.labels ? Array.from(node.labels) : [] } catch {}
      labelNode = labels.find(label => isAvailable(label)) || node.closest('label')
      text = labelNode ? inline(labelNode.innerText || labelNode.textContent || '') : ''
      if (!text) text = inline(node.getAttribute('aria-label') || '')
      if (!text) text = inline(node.getAttribute('title') || '')
    } else {
      labelNode = node
      text = inline(node.innerText || node.textContent || '')
      if (!text) text = inline(node.getAttribute('aria-label') || '')
    }
    let selected = false
    if (node.tagName === 'INPUT') selected = node.checked === true
    else selected = node.getAttribute('aria-checked') === 'true' || node.getAttribute('aria-selected') === 'true'
    const kind = node.tagName === 'INPUT' ? String(node.type || '').toLowerCase() : (node.getAttribute('role') || '').toLowerCase()
    return { labelNode, text: clean(text), selected, kind }
  }

  function parseOption(text, index, choiceKind) {
    let value = clean(text)
    let key = null
    const match = value.match(/^(?:[（(]\s*)?([A-Za-z]|[1-9]|[甲乙丙丁戊己庚辛壬癸])\s*(?:[)）]|[.、．:：])\s*/)
    if (match && match[0].length <= 10) {
      key = match[1]
      value = value.slice(match[0].length).trim()
    } else if (choiceKind && index < 26) {
      key = String.fromCharCode(65 + index)
    }
    return { key, text: value }
  }

  const OPTION_SELECTOR = [
    '[class~="option"]', '[class~="choice"]', '[class*="option-item"]', '[class*="optionItem"]',
    '[class*="choice-item"]', '[class*="choiceItem"]', '[data-option]', '[role="option"]',
  ].join(',')

  function extractQuestionFrom(container) {
    const choiceNodes = choiceNodesIn(container)
    const groups = new Set(choiceNodes.map(groupKey).filter(Boolean))
    if (groups.size > 1) return null
    const excluded = new Set()
    const options = []
    let choiceKind = ''

    if (choiceNodes.length > 0) {
      const kinds = new Set()
      for (const node of choiceNodes) {
        const info = optionTextAndLabel(node)
        if (!info.text) continue
        if (info.labelNode) excluded.add(info.labelNode)
        kinds.add(info.kind)
        const parsed = parseOption(info.text, options.length, info.kind)
        if (parsed.text) options.push({ key: parsed.key, text: parsed.text, selected: info.selected })
      }
      if (kinds.size === 1) choiceKind = Array.from(kinds)[0]
      else if (kinds.size > 1) choiceKind = 'mixed'
      if (options.length === 0) return null
    } else {
      // ARIA/list based question markup without native inputs.
      let candidates = Array.from(container.querySelectorAll(OPTION_SELECTOR)).filter(element => {
        if (element === container || !isAvailable(element, true)) return false
        if (element.closest(CHOICE_SELECTOR) && element.closest(CHOICE_SELECTOR) !== element) return false
        return inline(element.innerText || element.textContent || '').length > 0
      })
      candidates = candidates.filter(element => !candidates.some(other => other !== element && element.contains(other)))
      if (candidates.length >= 2 && candidates.length <= 30) {
        for (const candidate of candidates) {
          const text = inline(candidate.innerText || candidate.textContent || '')
          if (!text || text.length > 1000) { candidates = []; break }
          excluded.add(candidate)
          const role = (candidate.getAttribute('role') || '').toLowerCase()
          if (role === 'option') choiceKind = 'option'
          const parsed = parseOption(text, options.length, choiceKind === 'option' ? 'option' : '')
          if (parsed.text) {
            options.push({
              key: parsed.key,
              text: parsed.text,
              selected: candidate.getAttribute('aria-selected') === 'true' || candidate.getAttribute('aria-checked') === 'true',
            })
          }
        }
      }
    }

    let stem = visibleText(container, excluded).text
    if (!stem) return null
    // Containers sometimes inherit an option label that was not excluded (for
    // example a radio wrapped in a custom div). Remove exact trailing option
    // lines only; never guess-remove arbitrary page text.
    for (const option of options.slice().reverse()) {
      if (!option.text) continue
      const escaped = option.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      stem = stem.replace(new RegExp(`(?:\\n|^)\\s*(?:[A-Za-z]\\.\\s*)?${escaped}\\s*$`), '').trim()
    }
    if (!stem || stem.length > 12000) return null

    let number = null
    const numberMatch = stem.match(/^(?:第\s*)?(\d{1,3})\s*题?\s*[.、．:：)）]\s*/s)
      || stem.match(/^[（(]\s*(\d{1,3})\s*[)）]\s*/s)
      || stem.match(/^(\d{1,3})\s*[.、．:：)）]\s*/s)
      || stem.match(/^第\s*(\d{1,3})\s*题\s*/s)
    if (numberMatch) {
      number = numberMatch[1]
      stem = stem.slice(numberMatch[0].length).trim()
    }
    if (!stem) return null

    let type = 'unknown'
    const hasRadio = choiceNodes.some(node => (node.tagName === 'INPUT' ? node.type === 'radio' : node.getAttribute('role') === 'radio'))
    const hasCheckbox = choiceNodes.some(node => (node.tagName === 'INPUT' ? node.type === 'checkbox' : node.getAttribute('role') === 'checkbox'))
    if (choiceNodes.length > 0) {
      if (hasRadio && hasCheckbox) type = 'mixed_choice'
      else if (hasCheckbox) type = 'multiple_choice'
      else type = 'single_choice'
    } else if (options.length > 0) {
      if (options.length === 2) {
        const texts = options.map(option => option.text.replace(/\s+/g, '').toLowerCase())
        const trueFalse = new Set(['对', '错', '正确', '错误', '是', '否', 'true', 'false'])
        if (texts.every(text => trueFalse.has(text))) type = 'true_false'
      }
      if (type === 'unknown') type = choiceKind === 'checkbox' ? 'multiple_choice' : 'single_choice'
    } else {
      const editable = Array.from(container.querySelectorAll('textarea, input:not([type])')).length > 0 ||
        Array.from(container.querySelectorAll('input[type]')).some(input => ['text', 'search', 'number'].includes(String(input.type).toLowerCase()))
      if (editable) type = container.querySelector('textarea') ? 'short_answer' : 'fill_blank'
    }
    if (options.length === 2) {
      const texts = options.map(option => option.text.replace(/\s+/g, '').toLowerCase())
      const trueFalse = new Set(['对', '错', '正确', '错误', '是', '否', 'true', 'false'])
      if (texts.every(text => trueFalse.has(text))) type = 'true_false'
    }
    return {
      number,
      stem: clean(stem),
      type,
      options: options.map(option => ({ key: option.key, text: clean(option.text), selected: option.selected })),
      _signature: `${type}\n${clean(stem)}\n${options.map(option => clean(option.text)).join('\n')}`,
    }
  }

  function extractQuestionsFromDocument(doc, docIndex) {
    const candidates = new Set()
    for (const element of Array.from(doc.querySelectorAll('fieldset, [data-question], [data-question-id], [data-questionid], [data-qid], [class]'))) {
      if (isQuestionCandidateElement(element) && isAvailable(element)) candidates.add(element)
    }

    // Structural fallback: for each named radio/checkbox group, climb to a
    // reasonably scoped container that does not hold another question group.
    const allChoices = choiceNodesIn(doc)
    const seenGroups = new Set()
    for (const input of allChoices) {
      const key = groupKey(input)
      if (!key || seenGroups.has(key)) continue
      seenGroups.add(key)
      let node = input.parentElement
      let best = null
      for (let depth = 0; node && depth < 7; depth += 1, node = node.parentElement) {
        if (node === doc.body || node === doc.documentElement || node === doc.querySelector('main')) break
        if (node.tagName === 'FORM' && depth > 0) break
        const groupsHere = new Set(choiceNodesIn(node).map(groupKey).filter(Boolean))
        if (groupsHere.size > 1) break
        if (visibleText(node).text.length <= 2500) best = node
        if (node.tagName === 'LI' || node.getAttribute('role') === 'listitem' || node.tagName === 'FIELDSET') break
      }
      if (best) candidates.add(best)
    }

    let extracted = []
    for (const element of candidates) {
      const question = extractQuestionFrom(element)
      if (question) extracted.push({ element, question, docIndex, order: extracted.length })
    }

    // Prefer the most specific container when an outer wrapper also looks
    // like a question (same choice group nested inside it).
    extracted = extracted.filter(item => !extracted.some(other => other !== item && item.element.contains(other.element) && other.element !== item.element))
    return extracted
  }

  function extractQuestions() {
    const docs = accessibleDocuments(document)
    let extracted = []
    docs.forEach((doc, docIndex) => {
      extracted.push(...extractQuestionsFromDocument(doc, docIndex))
    })
    // Keep genuinely repeated questions in separate DOM nodes; only an outer
    // wrapper containing the same inner question was removed above.
    extracted = extracted.sort((a, b) => {
      if (a.docIndex !== b.docIndex) return a.docIndex - b.docIndex
      const position = a.element.compareDocumentPosition(b.element)
      if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1
      if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1
      return 0
    })
    const questions = extracted.map((item, index) => ({
      id: `q-${index + 1}`,
      number: item.question.number,
      stem: item.question.stem,
      type: item.question.type,
      options: item.question.options,
    }))
    return { questions, truncated: false, frames_read: Math.max(0, docs.length - 1) }
  }

  // ---------------------------------------------------------------------
  // Batch choice selection for numbered single-choice question pages
  // ---------------------------------------------------------------------

  function optionLetter(element, index) {
    const data = element.querySelector && element.querySelector('.num_option')?.getAttribute('data')
    if (data && /^[A-Za-z]$/.test(data.trim())) return data.trim().toUpperCase()
    const aria = String(element.getAttribute('aria-label') || '').trim()
    const ariaMatch = aria.match(/^([A-Za-z])(?:\s|\u00a0|$)/)
    if (ariaMatch) return ariaMatch[1].toUpperCase()
    if (element.tagName === 'INPUT' && String(element.type).toLowerCase() === 'radio' && /^[A-Za-z]$/.test(String(element.value || ''))) {
      return String(element.value).toUpperCase()
    }
    return index < 26 ? String.fromCharCode(65 + index) : String(index + 1)
  }

  function numberedChoiceGroups() {
    const selector = '.singleQuesId, fieldset, [data-question], [data-question-id], [data-questionid], [data-qid]'
    const found = []
    let order = 0
    for (const doc of accessibleDocuments(document)) {
      for (const container of Array.from(doc.querySelectorAll(selector))) {
        if (!isAvailable(container)) continue
        const children = []
        for (const element of Array.from(container.querySelectorAll('input[type="radio"], [role="radio"]'))) {
          if (isAvailable(element)) children.push(element)
        }
        if (children.length < 2) continue
        const options = children.map((element, index) => ({ letter: optionLetter(element, index), element }))
        const seenLetters = new Set()
        if (options.some(option => !/^[A-Z]$/.test(option.letter) || seenLetters.has(option.letter) || !seenLetters.add(option.letter))) continue
        let number = null
        const dataNumber = String(container.getAttribute('data-question-number') || container.getAttribute('data-number') || '').trim()
        if (/^\d{1,4}$/.test(dataNumber)) number = Number(dataNumber)
        if (number === null) {
          const numberElement = container.querySelector('.Zy_TItle > i, .Zy_TItle i, .question-number, [data-role="question-number"]')
          const numberText = inline(numberElement && (numberElement.textContent || '') || '')
          if (/^\d{1,4}$/.test(numberText)) number = Number(numberText)
        }
        if (number === null) {
          const heading = container.querySelector('legend, h1, h2, h3, h4, .question-title, [class*="questionTitle"]')
          const headingText = inline(heading && (heading.innerText || heading.textContent || '') || '')
          const match = headingText.match(/^(?:第\s*)?(\d{1,4})\s*(?:题\s*)?[.、．:：)）]\s*/)
          if (match) number = Number(match[1])
        }
        found.push({ number, container, options, order: order++ })
      }
    }
    // If a wrapper and a more specific inner question both match, keep the
    // innermost visible choice group only.
    return found
      .filter(group => !found.some(other => other !== group && group.container.contains(other.container)))
      .sort((a, b) => a.order - b.order)
  }

  function stateOfChosenOption(element, letter) {
    if (element.tagName === 'INPUT' && String(element.type).toLowerCase() === 'radio') return element.checked === true
    const ariaChecked = element.getAttribute('aria-checked')
    if (ariaChecked === 'true') return true
    if (ariaChecked === 'false') return false
    const group = element.closest('.singleQuesId') || element.closest('fieldset')
    const hidden = group && group.querySelector('input[type="hidden"][name^="answer"]')
    if (hidden && typeof hidden.value === 'string' && hidden.value) return hidden.value.trim().toUpperCase() === letter
    return null
  }

  function chooseBatch(payload) {
    const requested = Array.isArray(payload.answers) ? payload.answers : []
    if (requested.length === 0) return { ok: false, code: 'INVALID_ARGUMENT', message: 'answers 不能为空。' }
    const groups = numberedChoiceGroups().filter(group => group.number !== null)
    const byNumber = new Map()
    for (const group of groups) {
      if (byNumber.has(group.number)) {
        return { ok: false, code: 'QUESTION_NUMBER_DUPLICATE', message: `页面中存在重复题号 ${group.number}，批量选择已取消且未点击任何选项。`, question: group.number }
      }
      byNumber.set(group.number, group)
    }
    const availableNumbers = Array.from(byNumber.keys()).sort((a, b) => a - b)
    const normalized = requested.map(item => ({ question: item.question, option: String(item.option || '').trim().toUpperCase() }))
    const duplicated = normalized.find((item, index) => normalized.findIndex(other => other.question === item.question) !== index)
    if (duplicated) return { ok: false, code: 'DUPLICATE_QUESTION', message: `题号 ${duplicated.question} 在 answers 中重复出现；批量选择已取消且未点击任何选项。`, question: duplicated.question }
    const sorted = normalized.slice().sort((a, b) => a.question - b.question)
    const plans = []
    for (const answer of sorted) {
      const group = byNumber.get(answer.question)
      if (!group) {
        return { ok: false, code: 'QUESTION_NOT_FOUND', message: `未找到题号 ${answer.question}；批量选择已取消且未点击任何选项。`, question: answer.question, available_numbers: availableNumbers }
      }
      const option = group.options.find(item => item.letter === answer.option)
      if (!option) {
        return { ok: false, code: 'OPTION_NOT_FOUND', message: `题号 ${answer.question} 没有选项 ${answer.option}；批量选择已取消且未点击任何选项。`, question: answer.question, option: answer.option, available_options: group.options.map(item => item.letter) }
      }
      plans.push({ question: answer.question, option: answer.option, element: option.element })
    }
    const order = plans.map(plan => plan.question)
    if (payload.dry_run === true) {
      return { ok: true, dry_run: true, planned: plans.length, applied: 0, order, options: plans.map(plan => `${plan.question}${plan.option}`) }
    }
    const checks = []
    for (const plan of plans) {
      try {
        plan.element.click()
      } catch {
        return { ok: false, code: 'CLICK_FAILED', message: `题号 ${plan.question} 的选项点击失败；此前的 ${checks.length} 项可能已经选中。`, question: plan.question, applied: checks.length, order: checks.map(item => item.question) }
      }
      checks.push({ question: plan.question, option: plan.option, verified: stateOfChosenOption(plan.element, plan.option) })
    }
    const unverified = checks.filter(item => item.verified !== true).map(item => item.question)
    return {
      ok: true,
      dry_run: false,
      planned: plans.length,
      applied: plans.length,
      verified: checks.filter(item => item.verified === true).length,
      order,
      unverified,
    }
  }

  globalThis[KEY] = {
    version: 10,
    extractText,
    extractQuestions,
    locateClick,
    locateEditable,
    readRef,
    clickRef,
    setValueRef,
    scrollPage,
    captureState,
    chooseBatch,
  }
  return { ready: true }
}

export const PAGE_RUNTIME_KEY = '__dsh_scoped_browser_assistant_v1'

export function pageCallExpression(method, payload = {}) {
  return `(() => { const r = globalThis[${JSON.stringify(PAGE_RUNTIME_KEY)}]; if (!r) throw new Error('page runtime missing'); return r[${JSON.stringify(method)}](${JSON.stringify(payload)}); })()`
}
