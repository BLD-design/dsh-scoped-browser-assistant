import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { BrowserController } from '../src/controller.js'
import { startFixtureServers } from './fixture-server.mjs'

const AGENT = 'agent-integration-test'

function callContext() {
  return { agent: { id: AGENT }, signal: new AbortController().signal, callId: 'call-test' }
}

async function expectCode(fn, code) {
  await assert.rejects(fn, error => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`)
    return true
  })
}

async function waitUntil(fn, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await fn()
    if (value) return value
    await delay(80)
  }
  throw new Error('condition was not met before timeout')
}

async function inputValues(controller, tabId, ids) {
  const attachment = await controller.manager.attach(tabId)
  const expression = `JSON.stringify(Object.fromEntries(${JSON.stringify(ids)}.map(id => [id, document.getElementById(id)?.value ?? null])))`
  const result = await controller.manager.send('Runtime.evaluate', { expression, returnByValue: true }, attachment.sessionId)
  return JSON.parse(result.result.value)
}

async function batchState(controller, tabId) {
  const attachment = await controller.manager.attach(tabId)
  const expression = `JSON.stringify({
    answers: Object.fromEntries([...document.querySelectorAll('.singleQuesId')].map(group => [group.querySelector('.Zy_TItle i').textContent.trim(), group.querySelector('input[type="hidden"]').value])),
    order: window.batchOrder || [],
    submitted: document.getElementById('batch-submitted')?.textContent || null
  })`
  const result = await controller.manager.send('Runtime.evaluate', { expression, returnByValue: true }, attachment.sessionId)
  return JSON.parse(result.result.value)
}

test('headless managed Chromium: reading, Unicode, pagination, interactions and safety boundaries', { timeout: 180000 }, async t => {
  const servers = await startFixtureServers()
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sba-integration-'))
  let approvalOutcome = 'rejected'
  const approvals = []
  const asks = []
  let askHandler = async () => ({ answers: [] })
  const controller = new BrowserController({
    config: {
      baselineOrigins: [servers.aOrigin],
      allowedWriteRoots: [tempRoot],
      stateDir: path.join(tempRoot, 'state'),
      profileDir: path.join(tempRoot, 'profile'),
      headless: true,
      launchTimeoutMs: 30000,
      requestTimeoutMs: 15000,
    },
    requestApproval: async request => {
      approvals.push(request)
      return approvalOutcome
    },
    askUser: async request => {
      asks.push(request)
      return askHandler(request)
    },
  })

  try {
    let mainTabId = ''

    await t.test('baseline scope is visible without launching a browser; only authorized pages are listed', async () => {
      const status = controller.scopeStatus(AGENT)
      assert.equal(status.ok, true)
      assert.equal(status.browser.mode, 'managed')
      assert.equal(status.browser.connected, false)
      assert.deepEqual(status.scope.effective_origins, [servers.aOrigin])
      const opened = await controller.open(AGENT, { url: `${servers.aOrigin}/?token=DO_NOT_ECHO#fragment` }, callContext())
      assert.equal(opened.ok, true)
      assert.equal(opened.tab.origin, servers.aOrigin)
      assert.equal(opened.tab.url, `${servers.aOrigin}/`)
      assert.equal(JSON.stringify(opened).includes('DO_NOT_ECHO'), false)
      mainTabId = opened.tab.tab_id
      const listed = await controller.tabs(AGENT)
      assert.equal(listed.ok, true)
      assert.equal(listed.tabs.length, 1)
      assert.equal(listed.current_tab_id, mainTabId)
      assert.equal(listed.tabs[0].tab_id, mainTabId)
    })

    await t.test('plain-text extraction is clean, excludes UI chrome/hidden nodes/input values, and paginates consistently', async () => {
      const full = await controller.read(AGENT, { mode: 'text', page: 1, page_size: 12000 }, callContext())
      assert.equal(full.ok, true)
      assert.equal(full.kind, 'text')
      assert.equal(full.total_pages, 1)
      for (const invisible of ['\u200b', '\ufeff', '\u202e', '\u0007', '\u00a0', '\u3000', '\u00ad']) {
        assert.equal(full.text.includes(invisible), false, `invisible U+${invisible.codePointAt(0).toString(16)} remained`)
      }
      for (const expected of [
        '第一段有零宽字符 与不换行空格。双向控制 结束。响铃控制',
        '第二段包含组合字符：Café 和 emoji：👩‍💻。',
        '这是页面底部标记',
      ]) assert.equal(full.text.includes(expected), true, expected)
      for (const forbidden of ['页眉导航文字', '导航栏文字', '隐藏段落', '辅助隐藏段落', '页脚文字', 'SECRET_INPUT_VALUE', 'COOKIE_SECRET_VALUE', 'LOCALSTORAGE_SECRET_VALUE', '<main', 'onclick']) {
        assert.equal(full.text.includes(forbidden), false, forbidden)
      }
      assert.ok(full.total_chars > 1000)

      const size = 200
      const pages = []
      let page = 1
      for (;;) {
        const part = await controller.read(AGENT, { mode: 'text', page, page_size: size }, callContext())
        assert.equal(part.total_chars, full.total_chars)
        assert.equal(part.total_pages, Math.ceil(full.total_chars / size))
        assert.ok(Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(part.text)).length <= size)
        pages.push(part.text)
        if (!part.has_more) break
        assert.equal(part.next_page, page + 1)
        page += 1
        assert.ok(page < 1000)
      }
      assert.equal(pages.join(''), full.text)
      await expectCode(() => controller.read(AGENT, { mode: 'text', page: page + 1, page_size: size }, callContext()), 'PAGE_OUT_OF_RANGE')
    })

    await t.test('structured question extraction handles native inputs, ARIA choices, fieldsets and structural fallback', async () => {
      const opened = await controller.open(AGENT, { url: `${servers.aOrigin}/questions`, tab_id: mainTabId }, callContext())
      assert.equal(opened.ok, true)
      const result = await controller.read(AGENT, { mode: 'questions', page: 1, page_size: 10 }, callContext())
      assert.equal(result.ok, true)
      assert.equal(result.kind, 'questions')
      assert.equal(result.total_items, 5)
      assert.equal(result.total_pages, 1)
      assert.equal(result.items.length, 5)
      assert.equal(result.items[0].number, '1')
      assert.equal(result.items[0].stem, '下列哪一项是质数？')
      assert.equal(result.items[0].type, 'single_choice')
      assert.deepEqual(result.items[0].options.map(option => option.text), ['4', '7', '9'])
      assert.deepEqual(result.items[0].options.map(option => option.selected), [false, true, false])
      assert.equal(result.items[1].number, '2')
      assert.equal(result.items[1].type, 'multiple_choice')
      assert.deepEqual(result.items[1].options.map(option => option.text), ['2', '3', '4'])
      assert.deepEqual(result.items[1].options.map(option => option.selected), [true, false, true])
      assert.equal(result.items[2].type, 'true_false')
      assert.deepEqual(result.items[2].options.map(option => option.text), ['对', '错'])
      assert.equal(result.items[2].options[0].selected, true)
      assert.equal(result.items[3].type, 'fill_blank')
      assert.equal(result.items[3].options.length, 0)
      assert.match(result.items[4].stem, /HTTP/)
      assert.equal(result.items[4].type, 'single_choice')
      assert.equal(JSON.stringify(result).includes('data-question-id'), false)
      assert.equal(JSON.stringify(result).includes('<input'), false)

      const first = await controller.read(AGENT, { mode: 'questions', page: 1, page_size: 2 }, callContext())
      assert.equal(first.items.length, 2)
      assert.equal(first.total_pages, 3)
      assert.equal(first.has_more, true)
      assert.equal(first.next_page, 2)
      const last = await controller.read(AGENT, { mode: 'questions', page: 3, page_size: 2 }, callContext())
      assert.equal(last.items.length, 1)
      assert.equal(last.has_more, false)
      await expectCode(() => controller.read(AGENT, { mode: 'questions', page: 4, page_size: 2 }, callContext()), 'PAGE_OUT_OF_RANGE')
    })

    await t.test('same-origin nested iframes are readable/actionable while cross-origin frames stay invisible', async () => {
      const opened = await controller.open(AGENT, { url: `${servers.aOrigin}/frame-host` }, callContext())
      const frameTabId = opened.tab.tab_id
      const text = await waitUntil(async () => {
        const sample = await controller.read(AGENT, { mode: 'text', page: 1, page_size: 12000 }, callContext())
        return sample.frames_read === 2 && sample.text.includes('FRAME_LEVEL2_TEXT') ? sample : null
      }, 5000)
      assert.equal(text.ok, true)
      assert.equal(text.frames_read, 2)
      for (const marker of ['FRAME_HOST_TOP_TEXT', 'FRAME_LEVEL1_TEXT', 'FRAME_LEVEL2_TEXT', '子框架按钮尚未点击']) {
        assert.equal(text.text.includes(marker), true, marker)
      }
      assert.equal(text.text.includes('B_SECRET_TEXT'), false)

      const questions = await controller.read(AGENT, { mode: 'questions', page: 1, page_size: 10 }, callContext())
      assert.equal(questions.ok, true)
      assert.equal(questions.frames_read, 2)
      assert.equal(questions.total_items, 1)
      assert.equal(questions.items[0].stem, '子框架里的示例题目？')
      assert.deepEqual(questions.items[0].options.map(option => option.text), ['选项甲', '选项乙'])

      const clicked = await controller.act(AGENT, { action: 'click', target_text: '下一页' }, callContext())
      assert.equal(clicked.ok, true)
      const typed = await controller.act(AGENT, { action: 'type', target_text: '框架备注', input_text: '框架文本' }, callContext())
      assert.equal(typed.ok, true)
      assert.equal(typed.applied, true)
      const after = await controller.read(AGENT, { mode: 'text', page: 1, page_size: 12000 }, callContext())
      assert.equal(after.text.includes('子框架输入已触发：4'), true)

      const shot = await controller.captureView(AGENT, { tab_id: frameTabId }, callContext())
      assert.equal(shot.ok, true)
      assert.equal(shot.kind, 'screenshot')
      assert.equal(shot.tab.tab_id, frameTabId)
      assert.equal(shot.data.readUInt32BE(0), 0x89504e47)
      assert.ok(shot.width >= 600 && shot.height >= 400)
      assert.ok(shot.data.length > 1000)
      await controller.manager.closeTarget(frameTabId)
    })

    await t.test('one batch call validates, sorts by displayed question number and selects every option', async () => {
      const opened = await controller.open(AGENT, { url: `${servers.aOrigin}/batch-quiz` }, callContext())
      const batchTabId = opened.tab.tab_id
      await waitUntil(async () => (await controller.read(AGENT, { mode: 'text', page_size: 12000 }, callContext())).text.includes('批量选择测试'))
      assert.deepEqual(await batchState(controller, batchTabId), { answers: { 1: '', 2: '', 3: '' }, order: [], submitted: '尚未提交' })

      const unsorted = [
        { question: 3, option: 'B' },
        { question: 1, option: 'C' },
        { question: 2, option: 'A' },
      ]
      const dryRun = await controller.act(AGENT, { action: 'choose_batch', answers: unsorted, dry_run: true }, callContext())
      assert.equal(dryRun.ok, true)
      assert.equal(dryRun.dry_run, true)
      assert.equal(dryRun.applied, 0)
      assert.equal(dryRun.planned, 3)
      assert.deepEqual(dryRun.order, [1, 2, 3])
      assert.deepEqual(await batchState(controller, batchTabId), { answers: { 1: '', 2: '', 3: '' }, order: [], submitted: '尚未提交' })

      await expectCode(() => controller.act(AGENT, { action: 'choose_batch', answers: [{ question: 1, option: 'C' }, { question: 2, option: 'Z' }] }, callContext()), 'OPTION_NOT_FOUND')
      await expectCode(() => controller.act(AGENT, { action: 'choose_batch', answers: [{ question: 99, option: 'A' }] }, callContext()), 'QUESTION_NOT_FOUND')
      await expectCode(() => controller.act(AGENT, { action: 'choose_batch', answers: [{ question: 1, option: 'A' }, { question: 1, option: 'B' }] }, callContext()), 'DUPLICATE_QUESTION')
      assert.deepEqual(await batchState(controller, batchTabId), { answers: { 1: '', 2: '', 3: '' }, order: [], submitted: '尚未提交' })

      const applied = await controller.act(AGENT, { action: 'choose_batch', answers: unsorted }, callContext())
      assert.equal(applied.ok, true)
      assert.equal(applied.dry_run, false)
      assert.equal(applied.applied, 3)
      assert.equal(applied.verified, 3)
      assert.deepEqual(applied.unverified, [])
      assert.deepEqual(applied.order, [1, 2, 3])
      assert.deepEqual(await batchState(controller, batchTabId), { answers: { 1: 'C', 2: 'A', 3: 'B' }, order: [1, 2, 3], submitted: '尚未提交' })
      await controller.manager.closeTarget(batchTabId)
    })

    await t.test('viewport-relative screenshot crop removes unrelated pixels and reports exact dimensions', async () => {
      const opened = await controller.open(AGENT, { url: `${servers.aOrigin}/batch-quiz` }, callContext())
      const cropTabId = opened.tab.tab_id
      await waitUntil(async () => (await controller.read(AGENT, { mode: 'text', page_size: 12000 }, callContext())).text.includes('批量选择测试'))
      const full = await controller.captureView(AGENT, { tab_id: cropTabId }, callContext())
      assert.equal(full.ok, true)
      assert.equal(full.cropped, undefined)
      const cropped = await controller.captureView(AGENT, { tab_id: cropTabId, crop: { x: 20, y: 20, width: 400, height: 260 }, scale: 1.5 }, callContext())
      assert.equal(cropped.ok, true)
      assert.equal(cropped.cropped, true)
      assert.deepEqual(cropped.crop, { x: 20, y: 20, width: 400, height: 260 })
      assert.equal(cropped.scale, 1.5)
      assert.equal(cropped.width, 600)
      assert.equal(cropped.height, 390)
      assert.equal(cropped.data.readUInt32BE(0), 0x89504e47)
      assert.ok(cropped.data.length < full.data.length)
      await expectCode(() => controller.captureView(AGENT, { tab_id: cropTabId, crop: { x: 20, y: 20, width: 5000, height: 260 } }, callContext()), 'CROP_OUT_OF_BOUNDS')
      await expectCode(() => controller.captureView(AGENT, { tab_id: cropTabId, crop: { x: 0, y: 0, width: 200 } }, callContext()), 'INVALID_ARGUMENT')
      await expectCode(() => controller.captureView(AGENT, { tab_id: cropTabId, crop: { x: 0, y: 0, width: 200, height: 200 }, full_page: true }, callContext()), 'INVALID_ARGUMENT')
      // A clip must remain in document coordinates after scrolling; a plain
      // viewport-relative clip used to return a blank image on scrolled pages.
      await controller.open(AGENT, { url: `${servers.aOrigin}/`, tab_id: cropTabId }, callContext())
      const scrolled = await controller.act(AGENT, { action: 'scroll', direction: 'down', amount: 600 }, callContext())
      assert.equal(scrolled.ok, true)
      assert.ok(scrolled.scroll_top > 0)
      const scrolledCrop = await controller.captureView(AGENT, { tab_id: cropTabId, crop: { x: 24, y: 24, width: 500, height: 320 } }, callContext())
      assert.equal(scrolledCrop.ok, true)
      assert.equal(scrolledCrop.width, 500)
      assert.equal(scrolledCrop.height, 320)
      assert.ok(scrolledCrop.data.length > 2000, 'scrolled crop should contain painted page content, not a blank surface')
      await controller.manager.closeTarget(cropTabId)
    })

    await t.test('batch section capture writes a resumable manifest, retries stability, and resumes without recapturing', async () => {
      const opened = await controller.open(AGENT, { url: `${servers.aOrigin}/` }, callContext())
      const captureTabId = opened.tab.tab_id
      await waitUntil(async () => (await controller.read(AGENT, { mode: 'text', page_size: 12000 }, callContext())).text.includes('守界浏览器测试页'))
      // A zero-size/broken image (or an offscreen lazy image) must not block
      // capture readiness forever; this mirrors real wiki pages with tracking
      // pixels and invalid image placeholders.
      const probeAttachment = await controller.manager.attach(captureTabId)
      await controller.manager.send('Runtime.evaluate', {
        expression: `(() => { const image = document.createElement('img'); image.id = 'capture-broken-probe'; image.src = 'data:image/png;base64,AAAA'; document.body.appendChild(image); return true })()`,
      }, probeAttachment.sessionId)
      const outputDir = path.join(tempRoot, 'capture-sections')
      const first = await controller.captureSections(AGENT, {
        output_dir: outputDir,
        crop: { x: 20, y: 20, width: 600, height: 340 },
        step: 650,
        max_sections: 2,
        settle_ms: 80,
        ready_timeout_ms: 8000,
        retry_attempts: 2,
      }, callContext())
      assert.equal(first.ok, true)
      assert.equal(first.kind, 'capture_sections')
      assert.equal(first.captured_now, 2)
      assert.equal(first.total_sections, 2)
      assert.equal(first.complete, false)
      assert.equal(first.files.length, 2)
      assert.equal(first.manifest_path, path.join(outputDir, 'manifest.json'))
      const firstBytes = []
      for (let index = 0; index < first.files.length; index += 1) {
        const entry = first.files[index]
        assert.equal(entry.index, index + 1)
        assert.equal(entry.file_path, path.join(outputDir, `section-${String(index + 1).padStart(3, '0')}.png`))
        const bytes = await fs.readFile(entry.file_path)
        firstBytes.push(bytes)
        assert.equal(bytes.readUInt32BE(0), 0x89504e47)
        assert.equal(bytes.readUInt32BE(16), 600)
        assert.equal(bytes.readUInt32BE(20), 340)
        assert.ok(bytes.length > 1500)
        assert.equal(entry.bytes, bytes.length)
      }
      assert.notDeepEqual(firstBytes[0], firstBytes[1])
      let manifest = JSON.parse(await fs.readFile(first.manifest_path, 'utf8'))
      assert.equal(manifest.version, 1)
      assert.equal(manifest.complete, false)
      assert.equal(manifest.sections.length, 2)
      assert.equal(manifest.sections[1].sha256.length, 64)
      assert.ok(manifest.next_scroll_top > manifest.sections[1].scroll_top)
      assert.ok(manifest.sections[1].scroll_top > manifest.sections[0].scroll_top)

      await expectCode(() => controller.captureSections(AGENT, {
        output_dir: outputDir,
        crop: { x: 20, y: 20, width: 600, height: 340 },
      }, callContext()), 'OUTPUT_DIR_NOT_EMPTY')
      await expectCode(() => controller.captureSections(AGENT, {
        output_dir: path.join(tempRoot, 'missing-capture-manifest'),
        resume: true,
      }, callContext()), 'RESUME_NOT_FOUND')
      await expectCode(() => controller.captureSections(AGENT, { output_dir: 'relative/capture' }, callContext()), 'INVALID_ARGUMENT')
      await expectCode(() => controller.captureSections(AGENT, {
        output_dir: path.join(path.dirname(tempRoot), `sba-outside-capture-${process.pid}`),
      }, callContext()), 'WRITE_PATH_FORBIDDEN')
      assert.equal(
        await controller.resolveWritablePath(path.join(tempRoot, 'screens', 'allowed.png'), 'save_path'),
        path.join(tempRoot, 'screens', 'allowed.png'),
      )
      await expectCode(() => controller.resolveWritablePath(path.join(tempRoot, '..', 'sba-escape.png'), 'save_path'), 'WRITE_PATH_FORBIDDEN')
      await expectCode(() => controller.resolveWritablePath('relative.png', 'save_path'), 'INVALID_ARGUMENT')

      const second = await controller.captureSections(AGENT, { output_dir: outputDir, resume: true, max_sections: 1 }, callContext())
      assert.equal(second.captured_now, 1)
      assert.equal(second.total_sections, 3)
      assert.equal(second.resumed, true)
      assert.equal(second.files[2].index, 3)
      assert.equal(second.files[2].file_path, path.join(outputDir, 'section-003.png'))
      assert.ok(second.files[2].scroll_top > first.files[1].scroll_top)

      let latest = second
      for (let guard = 0; !latest.complete && guard < 20; guard += 1) {
        latest = await controller.captureSections(AGENT, { output_dir: outputDir, resume: true, max_sections: 20 }, callContext())
      }
      assert.equal(latest.complete, true)
      manifest = JSON.parse(await fs.readFile(latest.manifest_path, 'utf8'))
      assert.equal(manifest.complete, true)
      assert.equal(manifest.sections.length, latest.total_sections)
      assert.equal(manifest.sections.at(-1).at_bottom, true)
      for (let index = 1; index < manifest.sections.length; index += 1) {
        assert.ok(manifest.sections[index].scroll_top > manifest.sections[index - 1].scroll_top)
      }
      const alreadyDone = await controller.captureSections(AGENT, { output_dir: outputDir, resume: true }, callContext())
      assert.equal(alreadyDone.captured_now, 0)
      assert.equal(alreadyDone.complete, true)
      await controller.manager.closeTarget(captureTabId)
    })

    await t.test('batch capture rejects a timed-out stale frame and accepts only a confirmed fresh frame', async () => {
      const opened = await controller.open(AGENT, { url: `${servers.aOrigin}/` }, callContext())
      const retryTabId = opened.tab.tab_id
      await waitUntil(async () => (await controller.read(AGENT, { mode: 'text', page_size: 12000 }, callContext())).text.includes('守界浏览器测试页'))
      const outputDir = path.join(tempRoot, 'capture-retry')
      const original = controller.manager.captureScreenshot.bind(controller.manager)
      let calls = 0
      let firstShot = null
      let injected = false
      controller.manager.captureScreenshot = async (...args) => {
        calls += 1
        const shot = await original(...args)
        if (calls === 1) {
          firstShot = shot
          return shot
        }
        if (!injected) {
          injected = true
          throw new Error('simulated screenshot timeout')
        }
        if (calls === 3) return { ...firstShot } // stale old frame after the timeout
        return shot
      }
      try {
        const result = await controller.captureSections(AGENT, {
          output_dir: outputDir,
          crop: { x: 20, y: 20, width: 600, height: 340 },
          step: 650,
          max_sections: 2,
          settle_ms: 80,
          ready_timeout_ms: 8000,
          retry_attempts: 4,
        }, callContext())
        assert.equal(result.ok, true)
        assert.equal(result.captured_now, 2)
        assert.ok(calls >= 5, `expected timeout + stale + confirmation captures, saw ${calls}`)
        const manifest = JSON.parse(await fs.readFile(result.manifest_path, 'utf8'))
        assert.equal(manifest.sections.length, 2)
        assert.equal(manifest.sections[1].attempts, 4)
        assert.notEqual(manifest.sections[0].sha256, manifest.sections[1].sha256)
        const firstBytes = await fs.readFile(result.files[0].file_path)
        const secondBytes = await fs.readFile(result.files[1].file_path)
        assert.notDeepEqual(firstBytes, secondBytes)
      } finally {
        controller.manager.captureScreenshot = original
        await controller.manager.closeTarget(retryTabId)
      }
    })

    await t.test('safe clicks, typing into ordinary fields and scrolling work without approval', async () => {
      await controller.open(AGENT, { url: `${servers.aOrigin}/`, tab_id: mainTabId }, callContext())
      const approvalCount = approvals.length
      const click = await controller.act(AGENT, { action: 'click', target_text: '下一页' }, callContext())
      assert.equal(click.ok, true)
      assert.equal(click.performed, true)
      assert.equal(approvals.length, approvalCount)
      let text = await controller.read(AGENT, { mode: 'text', page: 1, page_size: 12000 }, callContext())
      assert.equal(text.text.includes('点击成功：下一页内容'), true)

      const typed = await controller.act(AGENT, { action: 'type', target_text: '备注', input_text: '你好世界' }, callContext())
      assert.equal(typed.ok, true)
      assert.equal(typed.applied, true)
      assert.equal(typed.length, 4)
      assert.equal(typed.submitted, false)
      assert.equal(approvals.length, approvalCount)
      text = await controller.read(AGENT, { mode: 'text', page: 1, page_size: 12000 }, callContext())
      assert.equal(text.text.includes('输入事件已触发，字符数：4'), true)
      assert.equal(text.text.includes('你好世界'), false)
      assert.equal(text.text.includes('SECRET_INPUT_VALUE'), false)

      // Some documentation sites set html { scroll-behavior: smooth }. The
      // action must still report the requested position synchronously so
      // that batch capture can advance without a spurious scroll-stalled error.
      const scrollAttachment = await controller.manager.attach(mainTabId)
      await controller.manager.send('Runtime.evaluate', {
        expression: `document.documentElement.style.scrollBehavior = 'smooth'; true`,
      }, scrollAttachment.sessionId)
      const down = await controller.act(AGENT, { action: 'scroll', direction: 'down', amount: 500 }, callContext())
      assert.equal(down.ok, true)
      assert.ok(down.scroll_top > 0)
      assert.ok(down.moved_by > 0)
      assert.ok(down.scroll_height > down.client_height)
      assert.equal(down.at_top, false)
      const bottom = await controller.act(AGENT, { action: 'scroll', direction: 'bottom' }, callContext())
      assert.equal(bottom.at_bottom, true)
      const top = await controller.act(AGENT, { action: 'scroll', direction: 'top' }, callContext())
      assert.equal(top.at_top, true)
      assert.equal(top.scroll_top, 0)
      await controller.manager.send('Runtime.evaluate', {
        expression: `document.documentElement.style.scrollBehavior = ''; true`,
      }, scrollAttachment.sessionId)
      assert.equal(approvals.length, approvalCount)
    })

    await t.test('GET search form is a safe neutral submit and performs in-scope navigation', async () => {
      const typed = await controller.act(AGENT, { action: 'type', target_text: '搜索资料', input_text: '微积分' }, callContext())
      assert.equal(typed.ok, true)
      const clicked = await controller.act(AGENT, { action: 'click', target_text: '搜索', target_role: 'button' }, callContext())
      assert.equal(clicked.ok, true)
      await waitUntil(() => servers.state.searchQueries.includes('微积分'))
      const text = await controller.read(AGENT, { mode: 'text', page: 1, page_size: 12000 }, callContext())
      assert.equal(text.tab.url, `${servers.aOrigin}/search`)
      assert.equal(text.text.includes('搜索词：微积分'), true)
      await controller.open(AGENT, { url: `${servers.aOrigin}/`, tab_id: mainTabId }, callContext())
    })

    await t.test('out-of-scope open/link is refused before approval or action', async () => {
      const before = approvals.length
      await expectCode(() => controller.open(AGENT, { url: `${servers.bOrigin}/external` }, callContext()), 'SCOPE_PERMISSION_REQUIRED')
      await expectCode(() => controller.act(AGENT, { action: 'click', target_text: '前往外部页面' }, callContext()), 'SCOPE_PERMISSION_REQUIRED')
      assert.equal(approvals.length, before)
      const current = await controller.manager.getTarget(mainTabId)
      assert.equal(current.url.startsWith(servers.aOrigin + '/'), true)
    })

    await t.test('redirects to an unauthorized origin are blocked at the browser boundary', async () => {
      const beforeTabs = (await controller.tabs(AGENT)).tabs.length
      const beforeHits = servers.state.hitsB
      await expectCode(() => controller.open(AGENT, { url: `${servers.aOrigin}/redir` }, callContext()), 'SCOPE_NAVIGATION_BLOCKED')
      assert.equal((await controller.tabs(AGENT)).tabs.length, beforeTabs)
      await controller.open(AGENT, { url: `${servers.aOrigin}/`, tab_id: mainTabId }, callContext())
      await expectCode(() => controller.act(AGENT, { action: 'click', target_text: '重定向到外部' }, callContext()), 'SCOPE_NAVIGATION_BLOCKED')
      assert.equal(servers.state.hitsB, beforeHits)
      const current = await controller.manager.getTarget(mainTabId)
      assert.equal(current.url.startsWith(servers.aOrigin + '/'), true)
      const text = await controller.read(AGENT, { mode: 'text', page: 1, page_size: 12000 }, callContext())
      assert.equal(text.text.includes('B_SECRET_TEXT'), false)
      await controller.open(AGENT, { url: `${servers.aOrigin}/`, tab_id: mainTabId }, callContext())
    })

    await t.test('domain expansion requires a real user answer, is session-scoped and can be revoked', async () => {
      let delivered
      askHandler = async request => {
        delivered = request
        const question = request.questions[0]
        return { answers: [{ id: question.id, selected: [question.options.find(option => option.label === '拒绝').label] }] }
      }
      await expectCode(() => controller.requestOrigins(AGENT, { origins: [`${servers.bOrigin}/`], reason: '访问外部练习页面' }, callContext()), 'HUMAN_REJECTED')
      assert.match(delivered.questions[0].question, /访问外部练习页面/)
      assert.match(delivered.questions[0].question, new RegExp(servers.bOrigin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      assert.equal(controller.scopeStatus(AGENT).scope.effective_origins.includes(servers.bOrigin), false)
      await expectCode(() => controller.open(AGENT, { url: `${servers.bOrigin}/external` }, callContext()), 'SCOPE_PERMISSION_REQUIRED')

      askHandler = async request => {
        delivered = request
        const question = request.questions[0]
        return { answers: [{ id: question.id, selected: [question.options.find(option => option.label === '仅本次会话允许').label] }] }
      }
      const granted = await controller.requestOrigins(AGENT, { origins: [`${servers.bOrigin}/`], reason: '访问外部练习页面' }, callContext())
      assert.equal(granted.ok, true)
      assert.deepEqual(granted.granted_origins, [servers.bOrigin])
      assert.equal(controller.scopeStatus('another-agent').scope.effective_origins.includes(servers.bOrigin), false)
      const opened = await controller.open(AGENT, { url: `${servers.bOrigin}/external` }, callContext())
      assert.equal(opened.tab.origin, servers.bOrigin)
      const text = await controller.read(AGENT, { mode: 'text', page: 1, page_size: 5000, tab_id: opened.tab.tab_id }, callContext())
      assert.equal(text.text.includes('B_SECRET_TEXT'), true)
      const revoked = controller.revokeScope(AGENT, { origins: [servers.bOrigin] })
      assert.deepEqual(revoked.removed.origins, [servers.bOrigin])
      assert.equal(controller.scopeStatus(AGENT).scope.effective_origins.includes(servers.bOrigin), false)
      await expectCode(() => controller.read(AGENT, { mode: 'text', tab_id: opened.tab.tab_id }, callContext()), 'SCOPE_PERMISSION_REQUIRED')
      await controller.manager.closeTarget(opened.tab.tab_id)
      const protectedResult = controller.revokeScope(AGENT, { origins: [servers.aOrigin] })
      assert.deepEqual(protectedResult.protected_baseline_origins, [servers.aOrigin])
      assert.equal(controller.scopeStatus(AGENT).scope.effective_origins.includes(servers.aOrigin), true)
    })

    await t.test('individual tab grants hide unapproved tabs, allow selected tab, and support switching/revoking', async () => {
      const created = await controller.manager.browserCommand('Target.createTarget', { url: `${servers.bOrigin}/external`, background: true })
      const unapprovedId = created.targetId
      assert.ok(unapprovedId)
      await waitUntil(async () => {
        const target = await controller.manager.getTarget(unapprovedId)
        return target && target.url.startsWith(servers.bOrigin) && target.title.includes('外部来源')
      })
      let listed = await controller.tabs(AGENT)
      assert.equal(listed.tabs.some(tab => tab.tab_id === unapprovedId), false)
      assert.equal(listed.tabs.every(tab => tab.origin === servers.aOrigin), true)
      await expectCode(() => controller.read(AGENT, { mode: 'text', tab_id: unapprovedId }, callContext()), 'SCOPE_PERMISSION_REQUIRED')

      // If a candidate tab navigates away while the human is deciding, the
      // approval is discarded instead of granting or reporting a stale tab.
      const stale = await controller.manager.browserCommand('Target.createTarget', { url: `${servers.bOrigin}/stale-candidate`, background: true })
      const staleId = stale.targetId
      await waitUntil(async () => {
        const target = await controller.manager.getTarget(staleId)
        return target && target.url.startsWith(servers.bOrigin + '/stale-candidate') && target.title.includes('待确认标签页')
      })
      askHandler = async request => {
        const question = request.questions[0]
        const option = question.options.find(item => item.label.includes('待确认标签页'))
        assert.ok(option, 'the pending prompt should contain the unique stale candidate')
        const attachment = await controller.manager.attach(staleId)
        await controller.manager.send('Page.navigate', { url: `${servers.aOrigin}/safe-link` }, attachment.sessionId, { timeoutMs: 5000 })
        await delay(400)
        return { answers: [{ id: question.id, selected: [option.label] }] }
      }
      await expectCode(() => controller.requestTabs(AGENT, { reason: '读取选中标签' }, callContext()), 'TARGET_CHANGED')
      assert.equal(controller.scopeStatus(AGENT).scope.granted_tab_ids.includes(staleId), false)
      await controller.manager.closeTarget(staleId)

      let delivered
      askHandler = async request => {
        delivered = request
        const question = request.questions[0]
        const option = question.options.find(item => item.label.includes(servers.bOrigin))
        assert.ok(option, 'the user prompt should list the unapproved tab')
        return { answers: [{ id: question.id, selected: [option.label] }] }
      }
      const granted = await controller.requestTabs(AGENT, { reason: '读取用户选中的外部标签页' }, callContext())
      assert.equal(granted.ok, true)
      assert.deepEqual(granted.granted_tabs.map(tab => tab.tab_id), [unapprovedId])
      assert.equal(delivered.questions[0].multiSelect, true)
      listed = await controller.tabs(AGENT)
      assert.equal(listed.tabs.some(tab => tab.tab_id === unapprovedId), true)
      const text = await controller.read(AGENT, { mode: 'text', tab_id: unapprovedId }, callContext())
      assert.equal(text.text.includes('B_SECRET_TEXT'), true)
      const switched = await controller.act(AGENT, { action: 'switch_tab', tab_id: unapprovedId }, callContext())
      assert.equal(switched.ok, true)
      assert.equal(switched.tab.is_current, true)
      assert.equal((await controller.tabs(AGENT)).current_tab_id, unapprovedId)

      // A granted tab is bound to the precise origin it had when approved.
      // Other origins require a fresh domain permission, even in that tab.
      await expectCode(() => controller.open(AGENT, { url: 'http://127.0.0.1:9/outside', tab_id: unapprovedId }, callContext()), 'SCOPE_PERMISSION_REQUIRED')
      await expectCode(() => controller.act(AGENT, { action: 'click', target_text: 'B 标签页外部链接' }, callContext()), 'SCOPE_PERMISSION_REQUIRED')
      await expectCode(() => controller.act(AGENT, { action: 'click', target_text: 'B 标签页重定向离开' }, callContext()), 'SCOPE_NAVIGATION_BLOCKED')
      const afterBlockedTabRedirect = await controller.manager.getTarget(unapprovedId)
      assert.equal(afterBlockedTabRedirect.url.startsWith(servers.bOrigin + '/'), true)
      assert.equal((await controller.read(AGENT, { mode: 'text', tab_id: unapprovedId }, callContext())).text.includes('B_SECRET_TEXT'), true)

      const switchedBack = await controller.act(AGENT, { action: 'switch_tab', tab_id: mainTabId }, callContext())
      assert.equal(switchedBack.tab.is_current, true)

      // A tab grant is tied to the selected target, not to its site.
      const sibling = await controller.manager.browserCommand('Target.createTarget', { url: `${servers.bOrigin}/external?second=1`, background: true })
      await delay(400)
      await expectCode(() => controller.read(AGENT, { mode: 'text', tab_id: sibling.targetId }, callContext()), 'SCOPE_PERMISSION_REQUIRED')
      await controller.manager.closeTarget(sibling.targetId)

      const revoked = controller.revokeScope(AGENT, { tab_ids: [unapprovedId] })
      assert.deepEqual(revoked.removed.tabs, [unapprovedId])
      await expectCode(() => controller.read(AGENT, { mode: 'text', tab_id: unapprovedId }, callContext()), 'SCOPE_PERMISSION_REQUIRED')
      await controller.manager.closeTarget(unapprovedId)
      await controller.open(AGENT, { url: `${servers.aOrigin}/`, tab_id: mainTabId }, callContext())
    })

    await t.test('high-risk click pauses for one-shot approval; rejection/cancellation prevents side effects', async () => {
      const before = servers.state.effects.filter(name => name === 'delete').length
      const beforeApprovals = approvals.length
      approvalOutcome = 'rejected'
      await expectCode(() => controller.act(AGENT, { action: 'click', target_text: '删除记录' }, callContext()), 'HUMAN_REJECTED')
      assert.equal(approvals.length, beforeApprovals + 1)
      assert.ok(approvals.at(-1).reason.includes('删除记录'))
      assert.ok(approvals.at(-1).displayReason.zh.includes('删除记录'))
      assert.ok(approvals.at(-1).displayReason.en.includes('delete'))
      assert.equal(servers.state.effects.filter(name => name === 'delete').length, before)

      approvalOutcome = 'cancelled'
      await expectCode(() => controller.act(AGENT, { action: 'click', target_text: '删除记录' }, callContext()), 'CONFIRMATION_CANCELLED')
      assert.equal(servers.state.effects.filter(name => name === 'delete').length, before)

      approvalOutcome = 'unavailable'
      await expectCode(() => controller.act(AGENT, { action: 'click', target_text: '删除记录' }, callContext()), 'CONFIRMATION_UNAVAILABLE')
      assert.equal(servers.state.effects.filter(name => name === 'delete').length, before)

      approvalOutcome = 'allowed-once'
      const executed = await controller.act(AGENT, { action: 'click', target_text: '删除记录' }, callContext())
      assert.equal(executed.ok, true)
      assert.equal(executed.performed, true)
      await waitUntil(() => servers.state.effects.filter(name => name === 'delete').length === before + 1)

      approvalOutcome = 'rejected'
      await expectCode(() => controller.act(AGENT, { action: 'click', target_text: '删除记录' }, callContext()), 'HUMAN_REJECTED')
      assert.equal(servers.state.effects.filter(name => name === 'delete').length, before + 1)

      approvalOutcome = 'rejected'
      await expectCode(() => controller.act(AGENT, { action: 'click', target_text: '提交表单', target_role: 'button' }, callContext()), 'HUMAN_REJECTED')
      assert.equal(servers.state.effects.includes('submitGeneric'), false)
    })

    await t.test('payment and password-labeled controls are hard-blocked without asking the user', async () => {
      const beforeApprovals = approvals.length
      const beforeEffects = servers.state.effects.length
      let blocked = await controller.act(AGENT, { action: 'click', target_text: '立即支付' }, callContext()).catch(error => error)
      assert.equal(blocked.code, 'ACTION_BLOCKED')
      assert.equal(blocked.details.category, 'payment')
      blocked = await controller.act(AGENT, { action: 'click', target_text: '修改密码' }, callContext()).catch(error => error)
      assert.equal(blocked.code, 'ACTION_BLOCKED')
      assert.equal(blocked.details.category, 'password')
      assert.equal(approvals.length, beforeApprovals)
      assert.equal(servers.state.effects.length, beforeEffects)
    })

    await t.test('page-level exam/payment/login contexts block generic submit controls, while safe navigation remains usable', async () => {
      await controller.open(AGENT, { url: `${servers.aOrigin}/exam`, tab_id: mainTabId }, callContext())
      let blocked = await controller.act(AGENT, { action: 'click', target_text: '提交试卷' }, callContext()).catch(error => error)
      assert.equal(blocked.code, 'ACTION_BLOCKED')
      assert.equal(blocked.details.category, 'exam_submit')
      blocked = await controller.act(AGENT, { action: 'click', target_text: '提交', target_role: 'button' }, callContext()).catch(error => error)
      assert.equal(blocked.code, 'ACTION_BLOCKED')
      assert.equal(blocked.details.category, 'exam_submit')
      const examNext = await controller.act(AGENT, { action: 'click', target_text: '下一页' }, callContext())
      assert.equal(examNext.ok, true)
      let text = await controller.read(AGENT, { mode: 'questions', page: 1 }, callContext())
      assert.equal(text.items.length >= 1, true)
      assert.equal(servers.state.effects.includes('examGenericSubmit'), false)
      assert.equal(servers.state.effects.includes('examExplicitSubmit'), false)

      await controller.open(AGENT, { url: `${servers.aOrigin}/payment`, tab_id: mainTabId }, callContext())
      for (const textLabel of ['立即支付', '确认', '继续']) {
        const error = await controller.act(AGENT, { action: 'click', target_text: textLabel, target_role: 'button' }, callContext()).catch(error => error)
        assert.equal(error.code, 'ACTION_BLOCKED', textLabel)
        assert.equal(error.details.category, 'payment', textLabel)
      }
      let typeBlocked = await controller.act(AGENT, { action: 'type', target_text: '金额', input_text: '999' }, callContext()).catch(error => error)
      assert.equal(typeBlocked.code, 'ACTION_BLOCKED')
      assert.equal(typeBlocked.details.category, 'payment')
      assert.equal(servers.state.effects.some(name => name.startsWith('pay')), false)

      await controller.open(AGENT, { url: `${servers.aOrigin}/login`, tab_id: mainTabId }, callContext())
      for (const textLabel of ['登录', '忘记密码']) {
        const error = await controller.act(AGENT, { action: 'click', target_text: textLabel }, callContext()).catch(error => error)
        assert.equal(error.code, 'ACTION_BLOCKED', textLabel)
        assert.equal(error.details.category, 'password', textLabel)
      }
      typeBlocked = await controller.act(AGENT, { action: 'type', target_text: '邮箱或用户名', input_text: 'user@example.test' }, callContext()).catch(error => error)
      assert.equal(typeBlocked.code, 'ACTION_BLOCKED')
      assert.equal(typeBlocked.details.category, 'password')
      assert.equal(servers.state.effects.includes('loginSubmit'), false)
      assert.equal(servers.state.effects.includes('forgot'), false)
      text = await controller.read(AGENT, { mode: 'text', page: 1, page_size: 1000 }, callContext())
      assert.equal(text.text.includes('账号登录'), true)
    })

    await t.test('credential/card fields cannot be filled; ordinary fields accept input and highlight event; extraction never leaks values', async () => {
      await controller.open(AGENT, { url: `${servers.aOrigin}/credentials`, tab_id: mainTabId }, callContext())
      for (const target of ['登录密码', '短信验证码', '银行卡号']) {
        const error = await controller.act(AGENT, { action: 'type', target_text: target, input_text: 'SHOULD_NOT_BE_WRITTEN' }, callContext()).catch(error => error)
        assert.equal(error.code, 'ACTION_BLOCKED', target)
        assert.equal(error.details.category, 'password', target)
      }
      const fileClick = await controller.act(AGENT, { action: 'click', target_text: '选择附件' }, callContext()).catch(error => error)
      assert.equal(fileClick.code, 'ACTION_BLOCKED')
      assert.equal(fileClick.details.category, 'unsupported')
      const pageWithCard = await controller.act(AGENT, { action: 'type', target_text: '备注', input_text: '不应写入' }, callContext()).catch(error => error)
      assert.equal(pageWithCard.code, 'ACTION_BLOCKED')
      assert.equal(pageWithCard.details.category, 'payment')
      let values = await inputValues(controller, mainTabId, ['password', 'otp', 'card', 'other'])
      assert.deepEqual(values, { password: '', otp: '', card: '', other: '' })
      let text = await controller.read(AGENT, { mode: 'text', page: 1, page_size: 5000 }, callContext())
      assert.equal(text.text.includes('页面自带的秘密文本不应被过滤'), true)
      assert.equal(text.text.includes('SHOULD_NOT_BE_WRITTEN'), false)

      await controller.open(AGENT, { url: `${servers.aOrigin}/`, tab_id: mainTabId }, callContext())
      const typed = await controller.act(AGENT, { action: 'type', target_text: '备注', input_text: '允许写入的普通备注' }, callContext())
      assert.equal(typed.ok, true)
      assert.equal(typed.applied, true)
      values = await inputValues(controller, mainTabId, ['notes'])
      assert.deepEqual(values, { notes: '允许写入的普通备注' })
      text = await controller.read(AGENT, { mode: 'text', page: 1, page_size: 5000 }, callContext())
      assert.equal(text.text.includes('允许写入的普通备注'), false)
      assert.equal(text.text.includes('输入事件已触发，字符数：9'), true)
    })

    await t.test('tab-level script dialogs are auto-declined, popups outside scope are closed, and in-scope popups stay open', async () => {
      await controller.open(AGENT, { url: `${servers.aOrigin}/`, tab_id: mainTabId }, callContext())
      approvalOutcome = 'allowed-once'
      const alertClick = await controller.act(AGENT, { action: 'click', target_text: '显示提示' }, callContext())
      assert.equal(alertClick.ok, true)
      assert.equal(alertClick.dismissed_dialogs, 1)
      await waitUntil(() => servers.state.effects.includes('alert'))

      const beforeHits = servers.state.hitsB
      const popupClick = await controller.act(AGENT, { action: 'click', target_text: '打开外部弹窗' }, callContext())
      assert.equal(popupClick.ok, true)
      assert.equal(popupClick.blocked_popups, 1)
      const targetsAfterBlockedPopup = await controller.manager.getPageTargets()
      assert.equal(targetsAfterBlockedPopup.some(tab => tab.url.startsWith(servers.bOrigin)), false)
      const tabsAfterBlockedPopup = await controller.tabs(AGENT)
      assert.equal(tabsAfterBlockedPopup.tabs.every(tab => tab.origin === servers.aOrigin), true)
      assert.equal(typeof beforeHits, 'number')

      const okPopup = await controller.act(AGENT, { action: 'click', target_text: '打开新标签' }, callContext())
      assert.equal(okPopup.ok, true)
      assert.ok(Array.isArray(okPopup.new_tabs) && okPopup.new_tabs.length >= 1, 'in-scope popup should be reported')
      assert.equal(okPopup.new_tabs.every(tab => tab.origin === servers.aOrigin), true)
      for (const tab of okPopup.new_tabs) await controller.manager.closeTarget(tab.tab_id)
      await controller.open(AGENT, { url: `${servers.aOrigin}/`, tab_id: mainTabId }, callContext())
    })

    await t.test('browser process is a dedicated headless managed profile', async () => {
      const version = await controller.manager.getVersion()
      const product = String(version.product || version.Browser || '')
      assert.match(product, /(Edg|Chrome|Chromium)/i)
      if (/google[\\/]chrome/i.test(process.env.DSH_SCOPED_BROWSER_PATH || '')) {
        assert.match(product, /Chrome\//i, `DSH_SCOPED_BROWSER_PATH requested Chrome but connected product was ${product}`)
      }
      console.log(`  selected browser product: ${product}`)
      assert.equal(controller.manager.managed, true)
      assert.equal(controller.manager.headless, true)
      assert.equal(controller.manager.profileDir, path.join(tempRoot, 'profile'))
      const runtime = JSON.parse(await fs.readFile(path.join(tempRoot, 'state', 'runtime.json'), 'utf8'))
      assert.equal(runtime.profileDir, path.join(tempRoot, 'profile'))
      assert.match(runtime.webSocketDebuggerUrl, /^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\//)
      assert.equal((await fs.stat(path.join(tempRoot, 'profile'))).isDirectory(), true)
    })
  } finally {
    await controller.closeForTests().catch(() => {})
    await servers.close().catch(() => {})
    await delay(250)
    await fs.rm(tempRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }).catch(() => {})
  }
})
