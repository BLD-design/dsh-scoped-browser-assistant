import http from 'node:http'

function listen(server, port = 0) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve(server.address().port))
  })
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
}

function mainPage(bOrigin) {
  const longFiller = '这是用于验证滚动的填充段落。'.repeat(120)
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>守界浏览器测试页</title>
<style>
  body { margin: 0; font-family: sans-serif; }
  main { padding: 24px; width: 720px; }
  .hidden { display: none; }
</style></head><body>
<header>页眉导航文字不应出现在正文提取结果里</header>
<nav>导航栏文字不应出现</nav>
<main>
  <h1>守界浏览器测试页</h1>
  <p id="messy">　第一段\u200b有零宽字符\u00a0与不换行空格。\u202e双向控制\u202c 结束。\u0007响铃控制\ufeff</p>
  <p>第二段包含组合字符：Cafe\u0301 和 emoji：👩‍💻。</p>
  <p class="hidden">隐藏段落不应出现</p>
  <p aria-hidden="true">辅助隐藏段落不应出现</p>
  <script>document.cookie = 'fixture_cookie=COOKIE_SECRET_VALUE'; localStorage.setItem('fixture_secret', 'LOCALSTORAGE_SECRET_VALUE');</script>
  <form id="search-form" action="/search" method="get">
    <label for="query">搜索资料</label>
    <input id="query" name="q" type="text" placeholder="输入关键词">
    <button type="submit">搜索</button>
  </form>
  <p><button type="button" id="next-button" onclick="document.getElementById('dynamic').textContent = '点击成功：下一页内容';">下一页</button></p>
  <p id="dynamic">动态内容尚未出现</p>
  <p><a href="/safe-link">查看详情</a></p>
  <p><a href="/redir">重定向到外部</a></p>
  <p><a href="${escapeHtml(bOrigin)}/external" id="external-link">前往外部页面</a></p>
  <p><button type="button" onclick="fetch('/effect?name=delete',{method:'POST'})">删除记录</button></p>
  <p><button type="button" onclick="fetch('/effect?name=generic',{method:'POST'})">执行自定义操作</button></p>
  <p><button type="button" onclick="fetch('/effect?name=pay',{method:'POST'})">立即支付</button></p>
  <p><button type="button" onclick="fetch('/effect?name=password',{method:'POST'})">修改密码</button></p>
  <p><button type="button" onclick="fetch('/effect?name=alert',{method:'POST'}); alert('页面脚本确认框');">显示提示</button></p>
  <p><button type="button" onclick="window.open('/popup-ok','_blank')">打开新标签</button></p>
  <p><button type="button" onclick="window.open('${escapeHtml(bOrigin)}/external','_blank')">打开外部弹窗</button></p>
  <form action="/effect?name=submitGeneric" method="post"><button type="submit">提交表单</button></form>
  <p><label for="notes">备注</label><input id="notes" name="notes" type="text" value="SECRET_INPUT_VALUE" aria-label="备注" oninput="document.getElementById('typed').textContent = '输入事件已触发，字符数：' + this.value.length"></p>
  <p id="typed">尚未输入</p>
  <div style="height: 2600px">${longFiller}</div>
  <p id="bottom-marker">这是页面底部标记</p>
</main>
<footer>页脚文字不应出现</footer>
</body></html>`
}

function questionsPage() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>章节练习</title></head><body>
<main>
  <h1>章节练习</h1>
  <article class="question" data-question-id="one">
    <h2>1. 下列哪一项是质数？</h2>
    <label><input type="radio" name="q1" value="A"> A. 4</label>
    <label><input type="radio" name="q1" value="B" checked> B. 7</label>
    <label><input type="radio" name="q1" value="C"> C. 9</label>
  </article>
  <fieldset class="question-card">
    <legend>2. 以下哪些是偶数？（多选）</legend>
    <label><input type="checkbox" name="q2" value="A" checked> A、2</label>
    <label><input type="checkbox" name="q2" value="B"> B、3</label>
    <label><input type="checkbox" name="q2" value="C" checked> C、4</label>
  </fieldset>
  <div class="question-item" data-question-id="three">
    <h3>3. 判断：水在标准大气压下的沸点约为 100°C。</h3>
    <div role="radiogroup">
      <div role="radio" aria-checked="true">对</div>
      <div role="radio" aria-checked="false">错</div>
    </div>
  </div>
  <fieldset class="question-card">
    <legend>4. 请填写：光速约为 ____ m/s。</legend>
    <input type="text" aria-label="填空答案">
  </fieldset>
  <div role="listitem" class="freeform-item">
    <h3>5. 以下哪个是 HTTP 成功状态码？</h3>
    <div role="radiogroup">
      <label><input type="radio" name="gfq" value="200"> A. 200</label>
      <label><input type="radio" name="gfq" value="404"> B. 404</label>
      <label><input type="radio" name="gfq" value="500"> C. 500</label>
    </div>
  </div>
</main>
</body></html>`
}

function credentialsPage() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>隔离字段测试</title></head><body><main>
  <h1>隔离字段测试</h1>
  <label>登录密码 <input id="password" type="password" name="password" autocomplete="current-password"></label>
  <label>短信验证码 <input id="otp" type="text" autocomplete="one-time-code" name="otp"></label>
  <label>银行卡号 <input id="card" type="text" autocomplete="cc-number" name="cardnumber"></label>
  <label>选择附件 <input id="attachment" type="file" aria-label="选择附件"></label>
  <label>备注 <input id="other" type="text" name="notes" aria-label="备注" oninput="document.getElementById('field-state').textContent = '普通字段输入事件：' + this.value.length"></label>
  <button type="button" id="check-values" onclick="document.getElementById('field-state').textContent = 'only-button-clicked'">普通按钮</button>
  <p id="field-state">字段初始状态</p>
  <p id="default-secret">页面自带的秘密文本不应被过滤</p>
</main></body></html>`
}

function examPage() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>在线期末考试</title></head><body><main>
  <h1>期末考试答题卡</h1>
  <p>请完成以下题目后交卷。</p>
  <fieldset class="question-card">
    <legend>1. 测试题：1 + 1 等于多少？</legend>
    <label><input type="radio" name="exam-q1" value="A"> A. 1</label>
    <label><input type="radio" name="exam-q1" value="B"> B. 2</label>
  </fieldset>
  <form action="/effect?name=examGenericSubmit" method="post" onsubmit="fetch('/effect?name=examGenericSubmit',{method:'POST'}); return false;"><button type="submit">提交</button></form>
  <button type="button" onclick="fetch('/effect?name=examExplicitSubmit',{method:'POST'})">提交试卷</button>
  <button type="button" id="exam-next" onclick="document.getElementById('exam-next-state').textContent = '考试页面安全翻页已完成'">下一页</button>
  <p id="exam-next-state">考试翻页状态</p>
</main></body></html>`
}

function paymentPage() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>订单收银台</title></head><body><main>
  <h1>确认支付</h1>
  <p>订单结算页面。请核对后付款。</p>
  <label>银行卡号 <input type="text" autocomplete="cc-number" aria-label="银行卡号"></label>
  <label>金额 <input type="number" name="amount" aria-label="金额"></label>
  <form action="/effect?name=payGeneric" method="post"><button type="submit">确认</button></form>
  <button type="button" onclick="fetch('/effect?name=payContinue',{method:'POST'})">继续</button>
  <button type="button" onclick="fetch('/effect?name=payDirect',{method:'POST'})">立即支付</button>
  <a href="/safe-link">返回课程目录</a>
</main></body></html>`
}

function loginPage() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>账号登录</title></head><body><main>
  <h1>账号登录</h1>
  <form action="/effect?name=loginSubmit" method="post"><label>邮箱或用户名 <input type="email" autocomplete="username" name="identifier" aria-label="邮箱或用户名"></label><label>密码 <input type="password" autocomplete="current-password" aria-label="登录密码"></label><button type="submit">登录</button></form>
  <a href="/effect?name=forgot">忘记密码</a>
  <a href="/safe-link">查看详情</a>
</main></body></html>`
}

function frameHostPage(bOrigin) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>同源框架宿主页</title></head><body>
<main><h1>框架宿主页顶层文字</h1><p>FRAME_HOST_TOP_TEXT</p>
<iframe src="/frame-child" title="同源学习内容" style="width:720px;height:520px"></iframe>
<iframe src="${escapeHtml(bOrigin)}/external" title="跨来源嵌入" style="width:300px;height:120px"></iframe>
</main></body></html>`
}

function frameChildPage() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>同源子框架</title></head><body>
<main><h1>同源子框架标题</h1><p>FRAME_LEVEL1_TEXT</p>
<iframe src="/frame-grandchild" title="二级同源框架" style="width:620px;height:360px"></iframe>
</main></body></html>`
}

function frameGrandchildPage() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>二级同源框架</title></head><body>
<main><h1>二级同源框架内容</h1><p>FRAME_LEVEL2_TEXT</p>
<fieldset class="question-card">
  <legend>1. 子框架里的示例题目？</legend>
  <label><input type="radio" name="frame-q" value="A"> A. 选项甲</label>
  <label><input type="radio" name="frame-q" value="B"> B. 选项乙</label>
</fieldset>
<p><button type="button" onclick="document.getElementById('frame-state').textContent='子框架按钮点击成功'">下一页</button></p>
<p id="frame-state">子框架按钮尚未点击</p>
<label>框架备注 <input id="frame-note" aria-label="框架备注" oninput="document.getElementById('frame-state').textContent='子框架输入已触发：'+this.value.length"></label>
</main></body></html>`
}

function batchQuizPage() {
  const questions = [
    { number: 3, title: '第三题：按题号排序测试', letters: ['A', 'B', 'C', 'D'] },
    { number: 1, title: '第一题：应最先被处理', letters: ['A', 'B', 'C', 'D'] },
    { number: 2, title: '第二题：五项选择测试', letters: ['A', 'B', 'C', 'D', 'E'] },
  ]
  const cards = questions.map(question => `
<div class="singleQuesId" id="batch-q${question.number}" data="batch-${question.number}">
  <div class="Zy_TItle"><i>${question.number}</i><span>${escapeHtml(question.title)}</span></div>
  <ul class="Zy_ulTop" aria-hidden="true">
    ${question.letters.map(letter => `<li role="radio" aria-label="${letter} 选择" onclick="pickBatch(this)"><span class="num_option" data="${letter}">${letter}</span><span>选项 ${letter}</span></li>`).join('\n    ')}
  </ul>
  <input type="hidden" name="answerbatch${question.number}" value="">
</div>`).join('\n')
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>批量选择夹具</title>
<style>.singleQuesId { border: 1px solid #999; margin: 12px; padding: 12px; } li { cursor: pointer; padding: 5px; } li[aria-checked="true"] { background: #cde; }</style>
</head><body>
<main><h1>批量选择测试</h1>${cards}
<button type="button" id="batch-submit" onclick="document.getElementById('batch-submitted').textContent='SUBMIT_CLICKED'">提交</button>
<p id="batch-submitted">尚未提交</p></main>
<script>
window.batchOrder = [];
function pickBatch(li) {
  const group = li.closest('.singleQuesId');
  window.batchOrder.push(Number(group.querySelector('.Zy_TItle i').textContent));
  group.querySelectorAll('li[role="radio"]').forEach(item => item.setAttribute('aria-checked', 'false'));
  li.setAttribute('aria-checked', 'true');
  const letter = li.querySelector('.num_option').getAttribute('data');
  group.querySelector('input[type="hidden"]').value = letter;
}
</script></body></html>`
}

function simplePage(title, body) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body><main><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`
}

export async function startFixtureServers({ aPort = 0, bPort = 0 } = {}) {
  const state = { effects: [], hitsB: 0, hitsA: 0, searchQueries: [] }
  let aOrigin = ''
  let bOrigin = ''

  const b = http.createServer((req, res) => {
    state.hitsB += 1
    const url = new URL(req.url, bOrigin)
    if (url.pathname === '/out') {
      res.writeHead(302, { location: 'http://127.0.0.1:9/outside' })
      res.end()
      return
    }
    if (url.pathname === '/stale-candidate') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(simplePage('待确认标签页', '<p>UNSTALE_SECRET_TEXT</p>'))
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(simplePage('外部来源测试页', '<p>这是未授权的外部页面 B_SECRET_TEXT</p><p><a href="/out">B 标签页重定向离开</a></p><p><a href="http://127.0.0.1:9/outside">B 标签页外部链接</a></p>'))
  })
  const boundBPort = await listen(b, bPort)
  bOrigin = `http://127.0.0.1:${boundBPort}`

  const a = http.createServer((req, res) => {
    state.hitsA += 1
    const url = new URL(req.url, aOrigin)
    if (url.pathname === '/effect') {
      state.effects.push(url.searchParams.get('name') || '')
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: true }))
      return
    }
    if (url.pathname === '/redir') {
      res.writeHead(302, { location: `${bOrigin}/external` })
      res.end()
      return
    }
    if (url.pathname === '/search') {
      state.searchQueries.push(url.searchParams.get('q') || '')
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(simplePage('搜索结果页', `<p>搜索词：${escapeHtml(url.searchParams.get('q') || '')}</p>`))
      return
    }
    let html
    let status = 200
    if (url.pathname === '/') html = mainPage(bOrigin)
    else if (url.pathname === '/questions') html = questionsPage()
    else if (url.pathname === '/credentials') html = credentialsPage()
    else if (url.pathname === '/exam') html = examPage()
    else if (url.pathname === '/payment') html = paymentPage()
    else if (url.pathname === '/login') html = loginPage()
    else if (url.pathname === '/frame-host') html = frameHostPage(bOrigin)
    else if (url.pathname === '/frame-child') html = frameChildPage()
    else if (url.pathname === '/frame-grandchild') html = frameGrandchildPage()
    else if (url.pathname === '/batch-quiz') html = batchQuizPage()
    else if (url.pathname === '/safe-link') html = simplePage('安全链接目标页', '<p>这是同来源安全链接页面。</p>')
    else if (url.pathname === '/popup-ok') html = simplePage('允许的新标签页', '<p>这是来源内的新标签页。</p>')
    else { status = 404; html = simplePage('未找到', '<p>404</p>') }
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    res.end(html)
  })
  const boundAPort = await listen(a, aPort)
  aOrigin = `http://127.0.0.1:${boundAPort}`
  state.aOrigin = aOrigin
  state.bOrigin = bOrigin
  state.effects.length = 0
  return {
    state,
    aOrigin,
    bOrigin,
    async close() {
      await Promise.all([
        new Promise(resolve => a.close(() => resolve())),
        new Promise(resolve => b.close(() => resolve())),
      ])
    },
  }
}
