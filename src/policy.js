import { cleanUnicode, collapseInline, truncateText } from './unicode.js'

/**
 * Deterministic browser safety policy. It is deliberately conservative:
 * payment/credential/exam-submission controls are never clickable through this
 * plugin, unfamiliar controls need one-shot human approval, and only a small
 * set of clearly navigational/selection controls is treated as low risk.
 */

function termMatcher(terms) {
  const compiled = terms.map(term => {
    if (/^[a-z0-9 .-]+$/.test(term)) {
      const source = term
        .split(/\s+/)
        .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('\\s+')
      return new RegExp(`(^|[^a-z0-9])${source}([^a-z0-9]|$)`, 'i')
    }
    return term
  })
  return text => compiled.some(item => typeof item === 'string' ? text.includes(item) : item.test(text))
}

function humanizeSignals(value) {
  return cleanUnicode(value)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[_./:\\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function signalText(meta) {
  return humanizeSignals([
    meta.name,
    meta.ariaLabel,
    meta.title,
    meta.value,
    meta.elemId,
    meta.nameAttr,
    meta.classTokens,
    meta.testId,
    meta.dataAction,
  ].filter(Boolean).join(' '))
}

export function normalizeUiLabel(value) {
  return cleanUnicode(value)
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/^[›‹»«→←↑↓▸▾▼▲▶◀\s]+/, '')
    .replace(/[›‹»«→←↑↓▸▾▼▲▶◀\s]+$/, '')
    .trim()
}

const PAYMENT_TERMS = [
  '支付', '付款', '付钱', '买单', '结账', '结算', '收银', '扣款', '扣费', '续费', '续订',
  '充值', '提现', '转账', '汇款', '打款', '退款', '购买', '抢购', '订购', '下单',
  '提交订单', '确认订单', '立即结算', '去结算', '打赏', '捐赠', '捐款', '付费', '交费', '缴费',
  'pay', 'pays', 'paying', 'paid', 'payment', 'payments', 'checkout', 'check out',
  'buy', 'buys', 'buying', 'purchase', 'purchases', 'purchasing', 'place order',
  'place your order', 'order now', 'complete order', 'submit order', 'pay now', 'pay with',
  'donate', 'donation', 'wire transfer', 'send money', 'top up', 'top-up', 'withdraw',
  'withdrawal', 'repay', 'repayment', 'refund',
]
const isPaymentText = termMatcher(PAYMENT_TERMS)

const CREDENTIAL_TERMS = [
  '密码', '口令', '密保', '通行密钥', '密钥', '私钥', '令牌', '验证码', '校验码', '动态码',
  '动态口令', '银行卡', '信用卡', '借记卡', '安全码', '卡号', '有效期',
  'password', 'passwd', 'passcode', 'passphrase', 'passkey', 'passkeys', 'credential',
  'credentials', 'one time code', 'one-time code', 'otp', '2fa', 'mfa', 'two factor',
  'two-factor', 'verification code', 'verify code', 'security code', 'recovery code',
  'backup code', 'secret key', 'api key', 'access token', 'auth token', 'cvv', 'cvv2', 'cvc',
  'card number', 'cardnumber', 'credit card', 'debit card', 'expiry date',
]
const isCredentialText = termMatcher(CREDENTIAL_TERMS)
const PAYMENT_FIELD_TERMS = [
  '金额', '付款金额', '支付金额', '应付金额', '实付金额', '收款人', '收款方', '收款账号', '收款账户',
  '付款人', '付款账号', '付款账户', '账户名', '开户名', '持卡人', '卡号', '有效期', '安全码',
  'amount', 'payee', 'recipient', 'bank account', 'account number', 'routing number', 'iban', 'swift',
  'sort code', 'cardholder', 'card holder', 'payment account', 'billing zip', 'billing postal code',
]
const isPaymentFieldText = termMatcher(PAYMENT_FIELD_TERMS)

export const SAFE_CONTROL_LABELS = new Set([
  '下一页', '下页', '上一页', '上页', '上一题', '下一题',
  '展开', '收起', '展开全部', '收起全部', '展开更多', '收起更多',
  '显示更多', '显示较少', '查看更多', '加载更多', '查看更多内容',
  'expand', 'collapse', 'show more', 'show less', 'load more', 'view more', 'view less',
  'next', 'next page', 'previous', 'prev', 'previous page', 'next question', 'previous question',
  '关闭', '取消', '重试', '刷新', '返回',
  'close', 'cancel', 'retry', 'refresh', 'back',
  '搜索', '筛选', '排序', '查看', '详情',
  'search', 'filter', 'sort', 'view', 'details',
])

const DELETE_TERMS = [
  '删除', '移除', '清空', '清除', '覆盖', '注销', '停用', '禁用', '解绑', '解约', '撤销',
  '撤回', '重置', '还原', '恢复默认', '恢复出厂', '永久删除', '彻底删除', '格式化', '销毁',
  'delete', 'remove', 'erase', 'clear all', 'clear data', 'reset', 'restore', 'revoke',
  'deactivate', 'disable account', 'uninstall', 'wipe', 'purge', 'destroy',
]
const isDeleteAction = termMatcher(DELETE_TERMS)

const COMMIT_TERMS = [
  '提交', '保存', '确认', '确定', '发送', '发表', '发布', '回复', '转发', '分享', '评论',
  '留言', '点赞', '关注', '订阅', '退订', '举报', '投诉', '签收', '评价', '申请', '报名',
  '预约', '同意', '接受', '授权', '允许', '许可', '启用', '安装', '更新', '升级', '绑定',
  '导出', '修改', '更改', '编辑资料', '上传', '加入', '退出登录',
  'submit', 'send', 'post', 'publish', 'reply', 'comment', 'share', 'follow', 'subscribe',
  'unsubscribe', 'agree', 'accept', 'authorize', 'grant', 'allow', 'install', 'update',
  'upgrade', 'save', 'confirm', 'export', 'apply', 'join', 'sign out', 'log out',
]
const isCommitAction = termMatcher(COMMIT_TERMS)

const UNSUPPORTED_TERMS = ['上传', '下载', 'upload', 'download']
const isUnsupportedAction = termMatcher(UNSUPPORTED_TERMS)

const EXAM_CONTEXT_STRONG = /(考试|试卷|答卷|交卷|答题|作答|答题卡|考生|测验|测试题|练习题|选择题|单选题|多选题|判断题|填空题|简答题|在线练习|章节练习|随堂练习|限时练习|评分|成绩单|answer\s*sheet|time\s+remaining|remaining\s+time)/i
const EXAM_CONTEXT_EN = /(^|[^a-z])(exam|exams|examination|quiz|quizzes|assessment|worksheet|practice\s+questions|homework\s+questions|assignment\s+questions)([^a-z]|$)/i
const TEST_WORD = /(^|[^a-z])test([^a-z]|$)/i
const TEST_PARTNER = /(question|answer|score|grade|submit|attempt|timer|time remaining|multiple choice)/i
const EXAM_SUBMIT_TERMS = [
  '交卷', '提交试卷', '提交考试', '提交答卷', '提交答题卡', '提交答案', '提交作答',
  '提交测验', '提交测试', '结束考试', '完成考试', '结束答题', '完成答题', '结束测验',
  '完成测验', '确认交卷', '确认提交试卷', '立即交卷', '提前交卷', '上传答卷', '上传答题卡',
  '结束作答', '完成作答',
]
const isExamSubmitText = termMatcher(EXAM_SUBMIT_TERMS)
const EXAM_SUBMIT_EN = [
  /\bsubmit\b.{0,28}\b(exam|test|quiz|answers?|responses?|answer\s*sheet)\b/i,
  /\b(exam|test|quiz)\b.{0,28}\bsubmit\b/i,
  /\b(finish|end|complete)\b.{0,16}\b(exam|test|quiz)\b/i,
  /\b(exam|test|quiz)\b.{0,16}\b(finish|end|complete)\b/i,
  /\b(turn|hand)\s+in\b.{0,20}\b(exam|paper|test|quiz)\b/i,
]

const PAYMENT_CONTEXT_RE = /(支付|付款|收银|结算|应付金额|实付金额|订单金额|提交订单|确认订单|购买|下单|余额支付|checkout|payment(\s+(method|details|information))?|pay\s+now|order\s+summary|billing\s+(information|address)|place\s+your\s+order)/i
const CREDENTIAL_ACTION_RE = /(登录|登入|注册|sign\s*in|log\s*in|login|sign\s*up|register|verify|验证|继续|下一步|next|continue|submit|提交|confirm|确认)/i
const PAYMENT_COMMIT_RE = /(确认|确定|继续|下一步|下一页|完成|提交|去支付|付款|查看订单|confirm|continue|next|submit|complete|proceed)/i
const IDENTIFIER_TERMS = [
  '用户名', '用户名称', '账号', '帐号', '邮箱', '电子邮件', '电子邮箱', '手机号', '手机号码', '电话号码',
  '登录名', '登录账号', '账号名', '用户名或邮箱', '邮箱或用户名',
  'username', 'user name', 'userid', 'user id', 'login', 'login name', 'login account', 'email', 'e-mail',
  'phone', 'mobile', 'phone number', 'account', 'account name',
]
const isIdentifierText = termMatcher(IDENTIFIER_TERMS)

function pageText(page) {
  const safe = page && typeof page === 'object' ? page : {}
  return cleanUnicode([
    safe.title || '',
    ...(Array.isArray(safe.headings) ? safe.headings : []),
    safe.sample || '',
  ].join('\n'))
}

export function detectContexts(page) {
  const text = pageText(page)
  const safe = page && typeof page === 'object' ? page : {}
  const hasPasswordField = safe.hasPasswordField === true
  const hasPaymentField = safe.hasPaymentField === true
  const headingAndTitle = cleanUnicode([safe.title || '', ...(Array.isArray(safe.headings) ? safe.headings : [])].join('\n'))
  const exam = EXAM_CONTEXT_STRONG.test(text)
    || EXAM_CONTEXT_EN.test(text)
    || (TEST_WORD.test(headingAndTitle) && TEST_PARTNER.test(text))
  return {
    exam,
    payment: hasPaymentField || PAYMENT_CONTEXT_RE.test(text),
    credential: hasPasswordField || /(登录|sign\s*in|log\s*in|账号登录)/i.test(headingAndTitle),
    hasPasswordField,
    hasPaymentField,
  }
}

export function clickSemantics(meta) {
  const role = String(meta.role || '').toLowerCase()
  const tag = String(meta.tag || '').toUpperCase()
  const type = String(meta.type || '').toLowerCase()
  if (tag === 'A' && meta.href && role === 'link') return 'link'
  if (['radio', 'checkbox', 'switch', 'option', 'tab', 'menuitemradio', 'menuitemcheckbox'].includes(role)) return 'choice'
  if (role === 'summary' || tag === 'SUMMARY') return 'summary'
  if (tag === 'TEXTAREA' || meta.contentEditable === true || ['textbox', 'searchbox', 'combobox'].includes(role)) return 'editable'
  if (role === 'button' || tag === 'BUTTON' || (tag === 'INPUT' && ['button', 'submit', 'reset', 'image'].includes(type))) return 'button'
  return 'unknown'
}

function blocked(category, reason, extra = {}) {
  return { level: 'blocked', category, reason, ...extra }
}

/**
 * @param {object} meta Element metadata from the isolated page locator.
 * @param {object} page Page title/headings/sample and boolean field flags.
 */
export function classifyClick(meta, page = {}) {
  const label = collapseInline(meta.name || meta.text || meta.ariaLabel || meta.title || meta.value || '')
  const signals = signalText(meta)
  const contexts = detectContexts(page)
  const effectiveSubmit = meta.effectiveSubmit === true || ['submit', 'image'].includes(String(meta.type || '').toLowerCase())

  if (String(meta.type || '').toLowerCase() === 'file') {
    return blocked('unsupported', '文件输入框可能打开原生文件选择器；插件不支持上传，已硬拦截。')
  }
  if (isPaymentText(signals) || isPaymentFieldText(signals)) {
    return blocked('payment', '支付、付款、结算或资金操作控件禁止由插件点击。')
  }
  if (isCredentialText(signals)) {
    return blocked('password', '密码、验证码、密钥或支付卡信息相关控件禁止由插件操作。')
  }
  if (isExamSubmitText(signals) || EXAM_SUBMIT_EN.some(pattern => pattern.test(signals))) {
    return blocked('exam_submit', '考试/测验的提交、交卷或结束控件禁止由插件点击。')
  }
  if (isUnsupportedAction(signals)) {
    return blocked('unsupported', '插件不支持文件上传或下载；该操作已被拦截。')
  }

  // Broad page context closes the "generic button on a dangerous page" gap.
  if (contexts.exam && (effectiveSubmit || isExamSubmitText(label) || /(提交|交卷|结束|完成|确认|确定)|\b(submit|finish|hand in|turn in|confirm|complete)\b/i.test(label))) {
    return blocked('exam_submit', '当前页面具有考试/测验上下文，提交类控件禁止由插件点击。')
  }
  if (contexts.payment && (effectiveSubmit || PAYMENT_COMMIT_RE.test(label))) {
    return blocked('payment', '当前页面具有支付/结算上下文，提交或确认类控件禁止由插件点击。')
  }
  if (contexts.credential && (effectiveSubmit || CREDENTIAL_ACTION_RE.test(label))) {
    return blocked('password', '当前页面具有登录/凭据上下文，登录、验证或提交类控件禁止由插件点击。')
  }

  const semantics = clickSemantics(meta)
  const normalized = normalizeUiLabel(label)

  if (isDeleteAction(signals)) {
    return {
      level: 'confirm',
      category: 'destructive',
      reason: '该控件可能删除、清空、重置或不可逆地修改数据。',
    }
  }
  if (isCommitAction(signals)) {
    return {
      level: 'confirm',
      category: 'commit',
      reason: '该控件可能提交、发送、发布、保存、授权或改变账户/数据状态。',
    }
  }

  if (effectiveSubmit) {
    const method = String(meta.formMethod || (meta.form && meta.form.method) || '').toLowerCase()
    if (method === 'get' && SAFE_CONTROL_LABELS.has(normalized)) {
      return { level: 'safe' }
    }
    return {
      level: 'confirm',
      category: 'submit_form',
      reason: '这是表单提交按钮，可能向网站发送数据或改变状态。',
    }
  }

  if (['choice', 'summary', 'editable', 'link'].includes(semantics)) {
    return { level: 'safe' }
  }

  if (semantics === 'button' && SAFE_CONTROL_LABELS.has(normalized)) {
    return { level: 'safe' }
  }

  const display = truncateText(label || '(无可读文字)', 80)
  return {
    level: 'confirm',
    category: 'unknown_control',
    reason: `控件“${display}”不是已确认安全的导航或选择控件，可能提交表单或改变状态。`,
  }
}

/**
 * Credential/payment fields are non-negotiable hard blocks. Ordinary text
 * inputs are low-risk typing targets; the plugin never presses Enter.
 */
export function classifyField(meta, page = {}) {
  const type = String(meta.type || '').toLowerCase()
  const autocomplete = String(meta.autocomplete || '').toLowerCase()
  const contexts = detectContexts(page)
  const signals = humanizeSignals([
    meta.name,
    meta.ariaLabel,
    meta.title,
    meta.elemId,
    meta.nameAttr,
    meta.placeholder,
    meta.labels,
    meta.autocomplete,
    meta.inputMode,
  ].filter(Boolean).join(' '))

  if (type === 'file' || meta.tag === 'INPUT' && type === 'file') {
    return blocked('unsupported', '文件上传字段禁止由插件填写。')
  }
  if (type === 'password' || /(^|\s)cc-|\b(one-time-code|current-password|new-password|password|passwd|otp|totp)\b/i.test(autocomplete)) {
    return blocked('password', '密码、验证码、密钥或支付卡字段禁止由插件填写。')
  }
  if (isCredentialText(signals)) {
    return blocked('password', '该字段涉及密码、验证码、密钥或支付卡信息，禁止由插件填写。')
  }
  if (isPaymentText(signals) || isPaymentFieldText(signals)) {
    return blocked('payment', '该字段涉及支付或资金信息，禁止由插件填写。')
  }
  if (contexts.payment) {
    return blocked('payment', '当前页面处于支付/结算上下文，禁止由插件向页面字段写入任何内容。')
  }
  if (contexts.credential && (isIdentifierText(signals) || autocomplete.split(/\s+/).includes('username') || type === 'email' || type === 'tel')) {
    return blocked('password', '当前页面处于登录/凭据上下文，用户名、邮箱、手机号等登录标识字段禁止由插件填写。')
  }
  const editableTypes = new Set(['text', 'search', 'email', 'url', 'tel', 'number', 'date', 'datetime-local', 'month', 'week', 'time'])
  if (meta.tag === 'INPUT') {
    if (type === 'hidden' || !(type === '' || editableTypes.has(type))) {
      return { level: 'blocked', category: 'unsupported', reason: '该表单控件不是受支持的文本输入框。' }
    }
  } else if (!(meta.tag === 'TEXTAREA' || meta.contentEditable === true)) {
    return { level: 'blocked', category: 'unsupported', reason: '目标不是受支持的文本输入框。' }
  }
  return { level: 'safe' }
}

export function isSafeApprovalOutcome(outcome) {
  return outcome === 'allowed-once'
}
