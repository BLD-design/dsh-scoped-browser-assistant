import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { cleanUnicode } from '../src/unicode.js'
import { paginateItems, paginateText, splitGraphemes } from '../src/pagination.js'
import { classifyClick, classifyField, detectContexts, normalizeUiLabel } from '../src/policy.js'
import { normalizeOrigin, ScopeStore } from '../src/scope.js'
import { assertWritePath, isPathInsideRoot, normalizeWriteRoots } from '../src/write-paths.js'
import { BrowserController } from '../src/controller.js'

test('Unicode cleaning removes invisibles, folds spaces and is idempotent', () => {
  const raw = '\uFEFF  Cafe\u0301\u200b\u00a0\u3000ok\u202e\u2066\r\n\r\n\r\n下一行\u0007\u00ad  '
  const expected = 'Café ok\n\n下一行'
  const cleaned = cleanUnicode(raw)
  assert.equal(cleaned, expected)
  assert.equal(cleaned.normalize('NFC'), cleaned)
  assert.equal(cleanUnicode(cleaned), cleaned)
  assert.equal(cleanUnicode('👩‍💻 中文'), '👩‍💻 中文')
})

test('text pagination uses grapheme clusters and reports bounds', () => {
  assert.deepEqual(splitGraphemes('A👩‍💻é'), ['A', '👩‍💻', 'é'])
  const text = '甲乙丙丁戊己庚辛壬癸'
  const first = paginateText(text, 1, 4)
  assert.equal(first.text, '甲乙丙丁')
  assert.equal(first.total_chars, 10)
  assert.equal(first.total_pages, 3)
  assert.equal(first.has_more, true)
  assert.equal(first.next_page, 2)
  const last = paginateText(text, 3, 4)
  assert.equal(last.text, '壬癸')
  assert.equal(last.has_more, false)
  assert.equal(last.next_page, undefined)
  assert.throws(() => paginateText(text, 4, 4), error => error.code === 'PAGE_OUT_OF_RANGE')
  assert.throws(() => paginateText(text, 0, 4), error => error.code === 'INVALID_ARGUMENT')
  const emoji = paginateText('a👩‍💻b', 2, 2)
  assert.equal(emoji.text, 'b')
  assert.equal(emoji.total_chars, 3)
})

test('item pagination returns bounded slices', () => {
  const page = paginateItems([1, 2, 3, 4, 5], 2, 2)
  assert.deepEqual(page.items, [3, 4])
  assert.equal(page.total_items, 5)
  assert.equal(page.has_more, true)
  assert.equal(page.next_page, 3)
  assert.throws(() => paginateItems([], 2, 10), error => error.code === 'PAGE_OUT_OF_RANGE')
  assert.equal(paginateItems([], 1, 10).total_pages, 0)
})

const button = (name, extra = {}) => ({ tag: 'BUTTON', role: 'button', type: 'button', name, ...extra })
const plainPage = { title: '资料页', headings: [], sample: '这是一些学习资料。' }

test('payment, credential and exam-submit controls are hard blocked', () => {
  for (const name of ['立即支付', '去结算', '购买课程', 'Pay now', 'Proceed to checkout', '确认转账']) {
    assert.equal(classifyClick(button(name), plainPage).category, 'payment', name)
  }
  for (const name of ['修改密码', '显示密码', '忘记密码', '获取验证码', 'Show password']) {
    const meta = button(name, { elemId: /password/i.test(name) ? 'password-button' : '' })
    assert.equal(classifyClick(meta, plainPage).category, 'password', name)
  }
  for (const name of ['交卷', '提交试卷', '确认交卷', 'Submit exam', 'Finish quiz', 'submit your answers']) {
    assert.equal(classifyClick(button(name), plainPage).category, 'exam_submit', name)
  }
  assert.equal(classifyClick(button('上传附件'), plainPage).category, 'unsupported')
  assert.equal(classifyClick(button('下载讲义'), plainPage).category, 'unsupported')
  assert.equal(classifyClick({ tag: 'INPUT', role: 'button', type: 'file', name: '选择文件' }, plainPage).category, 'unsupported')
  assert.equal(classifyClick(button('登录'), plainPage).level, 'confirm')
})

test('page context blocks generic submits on exam, payment and login pages', () => {
  const submit = { tag: 'BUTTON', role: 'button', type: 'submit', name: '提交', effectiveSubmit: true, formMethod: 'post' }
  assert.equal(classifyClick(submit, { title: '在线期末考试', headings: ['答题卡'], sample: '请完成答题。' }).category, 'exam_submit')
  assert.equal(classifyClick({ ...submit, name: '提交' }, { title: '订单收银台', headings: ['确认支付'], sample: '' }).category, 'payment')
  assert.equal(classifyClick({ ...submit, name: '登录' }, { title: '账号登录', headings: [], sample: '', hasPasswordField: true }).category, 'password')
  assert.equal(classifyClick({ ...submit, name: '确认' }, { title: '隔离字段测试', headings: [], sample: '', hasPaymentField: true }).category, 'payment')
  assert.equal(classifyClick(button('下一页'), { title: '在线期末考试', headings: ['答题卡'], sample: '考试' }).level, 'safe')
  const customButton = button('提交', { effectiveSubmit: false })
  assert.equal(classifyClick(customButton, { title: '章节练习', headings: ['单选题'], sample: '第 1 题' }).category, 'exam_submit')
  assert.equal(classifyClick(button('确认', { effectiveSubmit: false }), { title: '订单详情', headings: [], sample: '支付方式：在线付款' }).category, 'payment')
})

test('unknown/high-impact clicks require confirmation; narrow navigation controls are safe', () => {
  for (const name of ['删除记录', '执行自定义操作', '保存更改', '发送消息', '发布文章', '同意并继续']) {
    assert.equal(classifyClick(button(name), plainPage).level, 'confirm', name)
  }
  for (const name of ['下一页', '上一页', '展开', '收起', '搜索', '关闭']) {
    assert.equal(classifyClick(button(name), plainPage).level, 'safe', name)
  }
  assert.equal(classifyClick({ ...button('下一页'), type: 'submit', effectiveSubmit: true, formMethod: 'get' }, plainPage).level, 'safe')
  assert.equal(classifyClick({ ...button('搜索'), type: 'submit', effectiveSubmit: true, formMethod: 'post' }, plainPage).level, 'confirm')
  assert.equal(classifyClick(button('查看详情', { role: 'link', tag: 'A', href: 'https://example.test/details' }), plainPage).level, 'safe')
  assert.equal(classifyClick({ tag: 'INPUT', role: 'radio', type: 'radio', name: 'A. 7' }, plainPage).level, 'safe')
  assert.equal(normalizeUiLabel('  下一页 › '), '下一页')
})

test('typing policy blocks password, OTP, card and payment fields but allows ordinary text', () => {
  const field = (overrides = {}) => ({ tag: 'INPUT', role: 'textbox', type: 'text', name: '', ariaLabel: '', labels: '', nameAttr: '', elemId: '', placeholder: '', autocomplete: '', inputMode: '', title: '', ...overrides })
  assert.equal(classifyField(field({ type: 'password' })).category, 'password')
  assert.equal(classifyField(field({ autocomplete: 'one-time-code' })).category, 'password')
  assert.equal(classifyField(field({ nameAttr: 'otp' })).category, 'password')
  assert.equal(classifyField(field({ labels: '登录密码' })).category, 'password')
  assert.equal(classifyField(field({ autocomplete: 'cc-number' })).category, 'password')
  assert.equal(classifyField(field({ nameAttr: 'cardnumber' })).category, 'password')
  assert.equal(classifyField(field({ labels: '支付金额' })).category, 'payment')
  assert.equal(classifyField(field({ type: 'file' })).category, 'unsupported')
  assert.equal(classifyField(field({ nameAttr: 'notes', labels: '备注' })).level, 'safe')
  assert.equal(classifyField(field({ tag: 'TEXTAREA', type: '', contentEditable: false, labels: '学习心得' })).level, 'safe')
  assert.equal(classifyField(field({ tag: 'DIV', type: '', contentEditable: true, ariaLabel: '富文本备注' })).level, 'safe')
  assert.equal(classifyField(field({ type: 'number', labels: '金额', nameAttr: 'amount' })).category, 'payment')
  assert.equal(classifyField(field({ labels: '收款人' })).category, 'payment')
  assert.equal(classifyField(field({ labels: '收款账号' })).category, 'payment')
  const loginPage = { title: '账号登录', headings: ['请登录'], sample: '', hasPasswordField: true }
  assert.equal(classifyField(field({ type: 'email', labels: '邮箱', autocomplete: 'username' }), loginPage).category, 'password')
  assert.equal(classifyField(field({ type: 'text', labels: '用户名', nameAttr: 'username' }), loginPage).category, 'password')
  const paymentPage = { title: '订单支付', headings: ['支付方式'], sample: '订单金额', hasPaymentField: false }
  assert.equal(classifyField(field({ type: 'text', labels: '优惠码' }), paymentPage).category, 'payment')
})

test('contexts are detected from page text and sensitive field flags', () => {
  assert.equal(detectContexts({ title: 'Online Quiz', headings: [], sample: 'Question 1' }).exam, true)
  assert.equal(detectContexts({ title: '章节练习', headings: [], sample: '1. 选择题' }).exam, true)
  assert.equal(detectContexts({ title: '资料页', headings: [], sample: '这是一些学习资料。' }).exam, false)
  assert.equal(detectContexts({ title: 'Checkout', headings: [], sample: '' }).payment, true)
  assert.equal(detectContexts({ title: '普通页面', headings: [], sample: '', hasPasswordField: true }).credential, true)
})

test('origins are exact http(s) origins without path or credentials', () => {
  assert.equal(normalizeOrigin('HTTPS://Example.COM:443/'), 'https://example.com')
  assert.equal(normalizeOrigin('http://127.0.0.1:4173'), 'http://127.0.0.1:4173')
  for (const bad of ['https://example.com/path', 'https://example.com/?q=1', 'https://u:p@example.com', 'file:///tmp/a', 'javascript:alert(1)', '']) {
    assert.throws(() => normalizeOrigin(bad), error => error.code === 'INVALID_ORIGIN', bad)
  }
})

test('scopes are per-session, exact and revocable', () => {
  const scopes = new ScopeStore(['https://baseline.test'])
  assert.equal(scopes.isUrlAllowed('a', 'https://baseline.test/questions?x=1'), true)
  assert.equal(scopes.isUrlAllowed('a', 'http://baseline.test/'), false)
  assert.equal(scopes.isUrlAllowed('a', 'https://other.test/'), false)
  scopes.grantOrigins('a', ['https://other.test'])
  assert.equal(scopes.isUrlAllowed('a', 'https://other.test/page'), true)
  assert.equal(scopes.isUrlAllowed('b', 'https://other.test/page'), false)
  scopes.grantTabs('a', [{ targetId: 'TAB-1', origin: 'https://tab-bound.test' }])
  assert.equal(scopes.isUrlAllowedForTarget('a', 'TAB-1', 'https://tab-bound.test/lesson'), true)
  assert.equal(scopes.isUrlAllowedForTarget('a', 'TAB-1', 'https://unlisted.test/'), false)
  assert.equal(scopes.isUrlAllowedForTarget('b', 'TAB-1', 'https://tab-bound.test/lesson'), false)
  assert.equal(scopes.isUrlAllowedForAnySession('TAB-1', 'https://tab-bound.test/lesson'), true)
  assert.equal(scopes.isUrlAllowedForAnySession('TAB-1', 'https://unlisted.test/'), false)
  assert.equal(scopes.isUrlAllowedForTarget('a', 'TAB-2', 'https://tab-bound.test/lesson'), false)
  const revoked = scopes.revoke('a', { origins: ['https://baseline.test', 'https://other.test'], tabs: ['TAB-1'] })
  assert.deepEqual(revoked.removed, { origins: ['https://other.test'], tabs: ['TAB-1'] })
  assert.deepEqual(revoked.protectedBaseline, ['https://baseline.test'])
  assert.equal(scopes.isUrlAllowed('a', 'https://other.test/'), false)
  assert.equal(scopes.isUrlAllowed('a', 'https://baseline.test/'), true)
})

test('write paths stay inside the configured allowlist, including not-yet-created directories', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sba-write-'))
  try {
    assert.deepEqual(normalizeWriteRoots([root, 'relative', '', path.parse(root).root]), [root])
    assert.equal(isPathInsideRoot(root, path.join(root, 'a', 'b.png')), true)
    assert.equal(isPathInsideRoot(root, path.join(path.dirname(root), 'escape.png')), false)
    assert.equal(isPathInsideRoot(root, path.join(root, '..', 'sibling', 'x.png')), false)
    assert.equal(isPathInsideRoot(root, `${root}-sibling`), false)
    const target = path.join(root, 'new', 'dir', 'shot.png')
    assert.equal(await assertWritePath(target, [root], { argument: 'save_path' }), target)
    await assert.rejects(() => assertWritePath(path.join(path.dirname(root), 'outside.png'), [root]), error => error.code === 'WRITE_PATH_FORBIDDEN')
    await assert.rejects(() => assertWritePath('relative.png', [root]), error => error.code === 'INVALID_ARGUMENT')
    await assert.rejects(() => assertWritePath(path.parse(root).root, [root]), error => error.code === 'INVALID_ARGUMENT')
    await assert.rejects(() => assertWritePath(target, []), error => error.code === 'WRITE_PATH_FORBIDDEN')
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('default write roots follow the calling DSH session working directory; explicit roots are strict', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sba-session-root-'))
  try {
    const controller = new BrowserController({ resolveSessionWriteRoot: async agentId => agentId === 'agent-a' ? root : '' })
    assert.equal(await controller.resolveWritablePath(path.join(root, 'shot.png'), 'save_path', 'agent-a'), path.join(root, 'shot.png'))
    await assert.rejects(() => controller.resolveWritablePath(path.join(root, 'shot.png'), 'save_path', 'agent-b'), error => error.code === 'WRITE_PATH_FORBIDDEN')
    const strict = new BrowserController({ config: { allowedWriteRoots: [path.join(root, 'only')] }, resolveSessionWriteRoot: async () => root })
    await assert.rejects(() => strict.resolveWritablePath(path.join(root, 'outside-explicit-root.png'), 'save_path', 'agent-a'), error => error.code === 'WRITE_PATH_FORBIDDEN')
    assert.equal(await strict.resolveWritablePath(path.join(root, 'only', 'ok.png'), 'save_path', 'agent-a'), path.join(root, 'only', 'ok.png'))
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
