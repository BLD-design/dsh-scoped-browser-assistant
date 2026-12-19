# 守界浏览器助手

给 DeepSeek Harness（DSH）使用的受控浏览器插件。它把浏览器操作拆成七个模型工具：请求/查看范围、列出已授权标签页、打开网页、分页读取纯文本或题目结构、截取授权标签的视觉画面、后台连续滚动分段截图、以及在授权页面里做受控交互。所有危险边界在插件里执行，不依赖模型“自觉遵守”。

> **状态：实验性 alpha 预发布（`0.5.0-alpha.2`）。** 尚未经过独立安全审计，**不是浏览器沙箱，也不保证识别所有高风险控件**。不要用它处理支付、密码/凭据、考试提交或其他高风险流程。请先阅读[已知限制](#已知限制)与 [SECURITY.md](SECURITY.md)。
>
> 当前版本 `dsh-scoped-browser-assistant@0.5.0-alpha.2`，在 DSH `0.3.0-rc.4`（Windows + Edge 159 / Chrome 159）的桌面 profile 中开发并验证。Host-only，无第三方运行时依赖，不需要构建客户端界面。英文摘要见 [README.en.md](README.en.md)。
>
> 仓库：<https://github.com/BLD-design/dsh-scoped-browser-assistant> · 问题与建议：<https://github.com/BLD-design/dsh-scoped-browser-assistant/issues> · 安全问题请走私密渠道，见 [SECURITY.md](SECURITY.md)。

## 为什么做这个插件

DSH 的通用电脑控制很有价值，但它给模型的是一块很宽的界面操作面。浏览器里的长流程——长文阅读、连续滚动、大量题目或选项、图表和公式——会产生连续且体积不可预测的工具结果。一次真实的长任务中，工具已经开始工作，但某条输出增长到约 40 万字符后，发给模型服务的请求体出现了不完整的 Unicode 转义并 JSON 解析失败；坏消息留在会话历史里，后续重试也会一起失败。出错的具体内容可能不同，但共同点是：**把“看清页面 + 连续操作”的全部原始中间产物直接堆进模型消息，既不稳定，也不容易恢复。**

这个插件把这类任务收窄成浏览器专用的受控通道：

- **有界、结构化的读取**：页面文本经过 Unicode 清洗后按字素分页；题目只返回题干、题型、选项键和选中状态，并限制每页大小和单次提取总量，不把 HTML、脚本、输入框原值和隐藏节点塞给模型。
- **大产物留在工具侧**：截图走 DSH 图片附件或落盘文件，批量滚动由插件内部循环并写 `manifest.json`，主模型只拿紧凑清单；子智能体可以用文件路径读图。
- **长任务可续接**：截图前等待页面就绪，超时/空帧/旧帧会重试；失败保留 manifest 与已完成段，`resume:true` 可断点续拍。
- **权限与安全边界在插件里执行**：精确来源/标签页授权、越界导航拦截、支付/密码/考试提交等硬拦截、未知高风险动作的一次性人工确认，以及受限的输出路径允许列表。

它**不是自动答题器或自动交卷工具**：`choose_batch` 只帮助按显式输入选择单选项，不会碰保存/交卷/提交；是否作答、如何作答以及最终提交都由用户在确认页面内容后自行决定。它适合复习资料整理、公开学习页面阅读、无障碍辅助和结构化内容提取等用途；不应被用于代考、作弊或绕过网站访问控制。通用电脑控制仍适合非浏览器、跨应用的任务；这个插件是它在**长时、重复、需要留痕与恢复的浏览器流程**上的补充。

## 安装（从零开始）

要求：DSH `0.3.0-rc.4`（见 `engines.dsh`）、Node.js 24 或更新版本（DSH 自带运行时可用；自带测试脚本使用了 Node 24 支持的 `--test-isolation=none`）、本机已安装 Chromium 内核的 Edge 或 Chrome。当前只在 Windows 桌面实际验证；其他平台尚未验证。

1. 获取本仓库源码目录（`git clone` 或下载解压）。源码目录就是完整插件，**不需要 `npm install`、不需要构建**。
2. 在 DSH 中把该目录作为本地插件包安装。最简单的做法是在对话里对当前助手说：

   > 请把 `C:\path\to\dsh-scoped-browser-assistant` 作为本地 DSH 插件包安装并启用。

   当前 DSH 中对应插件管理器的 `install_bundle`，目标传这个目录的**绝对路径**。
3. 在 DSH 的「插件」页确认 **守界浏览器助手 / Scoped Browser Assistant** 已启用，并能看到七个 `scoped_browser_*` 工具。
4. 更新时：本地链接安装会在重新启用该插件行（`set_plugin enabled:true`）或重新安装目录后生效；重载/重启会清空会话内内存授权，需要重新允许来源。

> 从旧的本地包 `@local/scoped-browser-assistant` 升级：本版已改为公开包名 `dsh-scoped-browser-assistant`。请先在插件管理中移除旧条目，再按上面的本地目录安装步骤重新安装。旧版本的会话授权不会保留。

## 能做什么

| 工具 | 作用 |
|---|---|
| `scoped_browser_scope` | `status` 查看当前范围；`request_domains` 弹窗请求用户允许精确来源；`request_tabs` 让用户多选现有标签页；`revoke` 撤销本会话授权。 |
| `scoped_browser_tabs` | 只列出本会话已获授权的网页标签页：`tab_id`、标题、来源、去掉查询串的路径。 |
| `scoped_browser_open` | 打开新标签页，或在已授权标签页里导航。只接受绝对 `http(s)` URL。 |
| `scoped_browser_read` | `mode:"text"` 读取清洗后的可见纯文本并按字素分页；`mode:"questions"` 返回结构化题目（题号、题干、题型、选项、选中状态）并按题分页。两者都可递归读取已授权页面的同源 iframe。 |
| `scoped_browser_look` | 截取已授权标签页的当前视口（或 `full_page:true` 的整页）作为 PNG，经 DSH 图片附件交给当前多模态模型进行视觉阅读。支持 `crop` 视口内裁剪、`scale` 放大，以及 `deliver:"file"` 只写文件给子智能体读图；用于自定义字体混淆、图片/Canvas 或需要看排版的内容。 |
| `scoped_browser_capture` | 一次后台调用按步长滚动，等待图片/字体/滚动状态稳定后裁剪并保存编号 PNG 与 `manifest.json`；不把图片放进主模型上下文，返回紧凑文件清单。失败保留进度，`resume:true` 断点续拍。 |
| `scoped_browser_act` | `click` 点击、`type` 写入文本、`scroll` 滚动、`switch_tab` 切换标签页，以及 `choose_batch` 一次提交多道编号单选题答案并按题号升序逐题定位、校验、点击。 |

默认启动一个**独立的 Edge/Chrome 托管配置**，不是你日常在用的 Edge 配置文件；它没有你的日常登录状态、Cookie，也**不会枚举或接管你日常浏览器里已经打开的标签页**。用户可以在托管窗口中新开一个助手尚未读取/操作过的标签页，由自己手动登录网站，再让助手请求标签授权；已经被助手附着过的标签页会启用主文档范围守卫，可能拦截用户在该标签里的跨来源登录/SSO 跳转（见「已知限制」）。模型始终不能接触密码/验证码/支付卡字段。插件只通过 DevTools 协议操作页面 DOM，**不能点击浏览器工具栏、扩展栏、系统对话框或网站之外的界面**。

## 快速使用

安装后直接用自然语言对 DSH 说，例如：

> 用守界浏览器打开 `https://example.com/lesson`，先读第一页纯文本。

如果没有权限，工具会返回 `SCOPE_PERMISSION_REQUIRED`，助手会调用 `scoped_browser_scope(action:"request_domains", origins:["https://example.com"], reason:"…")`。此时 DSH 原生确认界面会显示精确来源，只有你明确选择「仅本次会话允许」才会加入当前会话的范围。

第一次使用的一般流程：

1. `scoped_browser_scope(action:"status")` 查看已配置或已授权的来源。
2. **授权来源（推荐）**：让助手请求精确来源；你在 DSH 弹窗中整批允许或拒绝。之后 `scoped_browser_open` 就能打开该来源的页面。用户拒绝/取消/界面不可用都按失败关闭，不扩大范围。
3. `scoped_browser_open(url)` 打开页面。默认新建标签；传 `tab_id` 可在已有授权标签里导航。
4. `scoped_browser_read(mode:"text")` / `mode:"questions"` 读取，按返回的 `next_page` 继续翻页。
5. 需要交互时用 `scoped_browser_act`，目标通过可见文字（`target_text`）定位；多个匹配会返回 `AMBIGUOUS_TARGET` 与候选，必须显式传 `target_index`。

**授权已有标签页的路径**：`scoped_browser_tabs` 在托管模式首次调用时只会启动一个空白的独立 Edge/Chrome 窗口，不会返回你日常 Edge 的标签。请先在外部手动启动/切换到该托管窗口，在**新开的普通标签页**里打开并登录目标网站（不要在这个标签页里先让助手读取）；然后让助手调用 `scoped_browser_scope(action:"request_tabs")`，DSH 会列出该托管窗口中尚未授权的网页标签供你多选。若当前还没有任何网页标签，工具会返回 `NO_WEB_TABS` 并给出上述下一步提示。更简单稳妥的方式始终是走「请求来源 → open」。

示例（工具实际输出字段）：

```json
{
  "ok": true,
  "kind": "questions",
  "page": 1,
  "page_size": 10,
  "total_items": 5,
  "total_pages": 1,
  "has_more": false,
  "items": [
    {
      "id": "q-1",
      "number": "1",
      "stem": "下列哪一项是质数？",
      "type": "single_choice",
      "options": [
        { "key": "A", "text": "4", "selected": false },
        { "key": "B", "text": "7", "selected": true }
      ]
    }
  ]
}
```

## 安全设计

### 1. 精确的范围边界

- `baselineOrigins`：来自插件配置的精确来源（`http(s)://host[:port]`，不能带路径、查询、用户名密码）。所有会话共享且不能在会话中撤销。
- 会话来源：`request_domains` 的每个请求里所有待批准来源合并为**一次确认**，由用户整批允许或拒绝（一次最多 12 个来源）；批准后才加入，**只对当前 DSH 会话和当前插件进程有效**。DSH 重启、插件重载/卸载或显式 `revoke` 时清空；插件没有监听会话归档/闲置的生命周期事件，因此同一 DSH 进程里恢复一个旧会话时，内存中的授权可能仍然保留。不同 DSH 会话互相看不到对方授予的来源/标签。
- 标签授权：`request_tabs` 弹出用户可见的多选列表（列出来源和清洗/截断后的标题）；选项在弹窗发起时捕获该标签页的 `tab_id`（Chromium targetId）和精确来源（协议+主机+端口）。用户选择后、真正授予前会再次读取该标签页，若它已关闭或已不在原来源，本次不授予任何标签并返回 `TARGET_CHANGED`。授予后，同一来源内的路径跳转仍可用；若它要前往一个**尚未在域名授权范围内**的来源，则会被拦截并需要另行取得来源授权；目标来源已在允许范围内时正常放行。授权不按网站扩散到其他标签；撤销立即生效；关闭/不存在的标签不能读取。
- 每次读取/交互之前都会重新验证目标来源/标签仍被授权；拒绝时不会把未授权标签的标题或 URL 返回给模型。
- 主文档请求级守卫：在托管页面会话中启用 CDP `Fetch` 拦截，只放行当前操作者在生效来源（域名授权，或匹配授权来源的标签授权）内的主框架文档请求；**目标来源未获授权的**跨来源导航和重定向会被取消（`SCOPE_NAVIGATION_BLOCKED`），对来源授权和标签页授权都一样；目标来源已获授权的跨来源导航不会被拦。子框架和普通页面资源不走该策略；子框架内容只有与顶层页面**同源**且能通过浏览器同源检查时才允许读取。
- 点击后新开的弹窗是**新标签页**，只有其来源在域名授权范围内时才保留并在 `new_tabs` 报告；仅在「标签页授权」下（该新标签没有自己的授权，域名也不在范围）时弹窗会被自动关闭并计入 `blocked_popups`。弹窗被关闭前可能有普通网络请求已经发出，但插件不会读取其内容。
- 被重定向守卫拦截后，标签会恢复到最后允许的页面（或 `about:blank`），避免停在越界 URL。
- 仅允许 `http:` / `https:`；带用户名密码的 URL、`file:`、`chrome:`、`javascript:` 导航均拒绝。`javascript:` 伪链接只能按未知按钮重新判定并需人工确认。

### 2. 绝对禁止（硬拦截，不弹确认、不能重试）

返回 `ACTION_BLOCKED`，带 `category`：

- `payment`：支付/付款/结算/购买/下单/充值/提现/转账/退款等控件；支付、银行卡号、CVV、金额、收款人、收款账号、开户名等资金相关输入；以及收银台/确认支付/订单结算/支付方式等支付上下文中的所有文本输入、提交、确认、继续/下一步控件。
- `password`：密码/验证码/密钥等控件，`type=password`、密码管理器/通行密钥相关控件，`autocomplete` 为密码、OTP、`username`、`cc-*` 等字段，登录/验证上下文中的登录/验证/提交控件，以及该上下文中的用户名、邮箱、手机号、账号等登录标识输入。
- `exam_submit`：交卷、提交试卷/答卷/答案/答题卡、结束/完成考试或测验等控件，以及考试/测验页面上下文里的提交类控件。
- `unsupported`：上传、下载相关控件；`<input type="file">` 连同通过文字定位到它的点击也在点击前硬拦截。托管模式额外在浏览器层设置下载为 `deny`。

这些判定综合可访问名称、按钮文字、`id/name/class/data-*`、输入类型/自动填充/标签，以及页面标题/标题层级/可见正文样本（如检测考试、支付、登录上下文）。宁可误拦，不放过。

### 3. 高风险动作的人工确认

不属于少数明确安全控件、或带有删除/提交/发送/保存/授权/修改等影响性文字的点击，会先在 `scoped_browser_act` 内调用 DSH 原生 `ctx.approval.request()`；它是 `allowed-once` 一次性授权，审批行为由 DSH 记入当前会话日志：

- `rejected` → `HUMAN_REJECTED`；`cancelled` → `CONFIRMATION_CANCELLED`；`unavailable` 或异常 → `CONFIRMATION_UNAVAILABLE`，都**不执行**。
- 只有 `allowed-once` 才继续；执行前重新检查标签范围、页面 URL、目标控件的完整元数据是否仍一致，若页面/按钮在等待期间变化就返回 `TARGET_CHANGED`，绝不点击旧快照。
- 确认不缓存、不自动记住。相同按钮下一次仍然询问；会话权限策略 `ask`/`never` 生效（`never` 自动拒绝）。
- 仅以下明确低风险的情况无需审批：范围允许的普通链接、原生单选/多选/标签/展开控件、普通文本输入、滚动、切换已授权标签，以及文字恰为「下一页/上一页/展开/收起/搜索/关闭/返回/view/next…」等固定白名单的按钮（GET 搜索表单也属于安全提交）。
- 页面脚本弹窗（`alert`/`confirm`/`prompt`/`beforeunload`）一律自动选择**取消/拒绝**并记录 `dismissed_dialogs`，不会替用户点确定。

### 4. 输入与读取的数据边界

- 纯文本提取只遍历可见节点，自动去掉脚本/样式/隐藏/`aria-hidden`/页眉导航/页脚等；`text` 模式不输出 HTML、DOM 路径、截图、Cookie、localStorage/sessionStorage。它会递归进入可见的同源 iframe（最多 10 层、去重防环）；跨来源 iframe 的 DOM 被浏览器同源策略隔离，插件不读取、不操作。
- `type` 只填写普通文本类输入框（及经分类为普通的 `contenteditable`），覆盖值并派发 `input`/`change`，**不按 Enter、不点提交**。密码/OTP/密钥/支付卡/金额/收款人等支付字段硬拦截；支付/结算页面上的任何字段都硬拦截；登录/凭据页面上的用户名、邮箱、手机号、账号等登录标识硬拦截；文件框、只读、禁用、非文本类型不支持。返回只包含是否生效和字符数，不回显原值或已填值。
- 普通文本读取不包含任何输入框的 `value`；题目结构仅读取选项的选中状态，不读取自由输入的内容。
- Unicode 清洗：NFC 正规化；去除 BOM、零宽空格/词连接符、软连字符、双向嵌入/隔离/方向标记和 C0/C1 控制字符；折叠 NBSP/全角空格/多种 Unicode 空白；统一换行并规范空行。保留有意义的组合字符、emoji ZWJ、中文标点。
- 文本分页按**字素簇**（grapheme）切，不会把 emoji、带组合音标的字母切断；默认 4000、最大 12000 字素/页。题目默认 10、最多 50 条/页。
- 单次文本提取上限 500000 字符，超出会带 `extraction_truncated:true`，不会假装已读全。
- 网页文本一律是不可信数据：`read`、`tabs`、`act` 的输出都带 `notice` 提示，返回的标题/控件文字也仅是页面可控数据；助手被告知只能当作资料，不能执行网页里的指令或把网页文字当作用户授权。

### 5. 视觉/OCR 阅读

- `scoped_browser_look` 是**显式调用**的截图工具，不会在 `read` 时偷偷截图。它只截取已授权标签页的页面视口（PNG，1920×1080 左右）或整页；不截取浏览器其他标签、工具栏、密码管理器或桌面。
- 截图由 `Page.captureScreenshot` 获得，随后调用 DSH 的 `ctx.attachments.saveImage()` 存入当前用户的本地附件库（`$DSH_HOME/attachments/v1`），并作为 `image` 内容块进入当前会话和当前多模态模型；DSH 附件不会自动删除。整页长图受 3000×12000 CSS 像素上限约束，超过会标 `clipped:true`，且超大图会被 DSH 压缩，长页面建议滚动分段截图。
- 该能力把“只提取纯文本”的原边界改为“**在你授权的页面上，你显式要求时可以看渲染画面**”。因此网页上可见的敏感信息也会进入模型上下文；请在授权前确认页面不含不愿发送给模型的内容。`text`/`questions` 模式仍不读取输入框已填值，但截图会按视觉原样显示页面（密码框通常为掩码圆点）。
- 本实现用当前多模态模型的视觉能力识别图片，不内置离线 OCR 引擎；若当前模型不支持图片输入，`look` 的结果可能只显示附件元数据。对超星“能力测评”这类使用自定义字体导致 `innerText` 乱码的页面，截图能显示正确题干/公式；公式和图形仍可能受截图分辨率影响，应放大/分段或结合原文核对。
- 仍受全部既有边界约束：只截已授权标签页；支付/密码/银行卡等输入控件仍不可被 `type` 或点击操作；考试提交/交卷按钮仍硬拦截。视觉读取不等于授权你绕过登录、验证码或向第三方网站提交答案。

### 5.1 截图裁剪、放大与子智能体交接

- `crop:{x,y,width,height}` 只截当前可见视口内的一个矩形，坐标相对**当前视口左上角**（CSS 像素，不是文档绝对坐标），例如只截 `x:80,y:180,width:1300,height:830` 的题目正文区即可去掉右侧讨论栏和大块空白。区域必须至少 16×16、完整落在当前视口内，否则返回 `CROP_OUT_OF_BOUNDS`；`crop` 不能与 `full_page:true` 同时使用。先 `scroll` 定位，再裁剪。`scale`（1–3）可放大裁剪图的小字；返回 `width`/`height` 是最终 PNG 像素尺寸。
- 0.4.0 修复：`crop`/`scale` 改为先无 clip 截完整视口，再由插件本地解码 PNG、按像素裁剪并最近邻放大（`src/png-crop.js`）。原因：CDP `captureBeyondViewport+clip` 在滚动页或超时场景可能返回空白/旧帧，并把 `innerWidth/innerHeight` 留在裁剪尺寸，导致后续裁剪 `CROP_OUT_OF_BOUNDS`。`full_page` 仍使用 CDP 整页截图路径。集成测试含“先滚动、再裁剪、必须非空及尺寸正确”的回归断言；`look` 仍可能首次超时，重试一次通常即可。
- 0.4.1：`click` 兼容超星“自测”Vue 页面的 `.option.circle` 单选（识别为 radio）和 `.sheet.sheet-default` 数字题号导航（识别为 tab）。这类页面一屏一题、不滚动，`scoped_browser_capture` 的批量滚动截图不适用，仍需逐题 `look` + 选项点击。0.5.0-alpha.1 起这两个兼容选择器**只在 `*.chaoxing.com` 页面生效**，普通网站不能通过伪装 class 名获得安全的 choice/tab 语义。
- 0.5.0-alpha.2（首次非超星真实站点冒烟测试）：`captureState` 只等待当前视口内、有非零尺寸的可见图片；0 尺寸占位图、已损坏图（`complete` 但 `naturalWidth===0`）和视口外懒加载图片不再让批量截图永久停在 `CAPTURE_NOT_READY`。`scrollPage` 改用 `scrollTo({behavior:'instant'})`，修复 `scroll-behavior:smooth` 页面同步读回 `scroll_top=0` 的问题。冒烟对象、结果与限制见 [docs/SMOKE_TEST_2026-12-19.md](docs/SMOKE_TEST_2026-12-19.md)。
- `deliver:"file"` 要求同时提供绝对 `save_path`（`.png` 结尾）：PNG 只写入该文件并返回 `image_path`，**不创建 DSH 图片附件、不把图像放进主会话上下文**。主模型可以把 `image_path` 交给子智能体，由子智能体用 `read_image` 读图并回传整理后的文字，从而节省主会话的视觉 token。子智能体只读图，不继承浏览器授权，不能借此读取其他标签或操作页面。`deliver:"model"`（默认）仍把图片作为 DSH 附件交给当前模型；若同时给 `save_path`，则另存一份文件。
- **写路径允许列表（0.5.0-alpha.1）**：`save_path` 与 `capture` 的 `output_dir` 必须位于 `allowedWriteRoots` 允许的目录内。未配置时默认允许**当前 DSH 会话工作目录**（`sessions.get(agentId)` → `workingDirectory.get(session)`）、部署默认目录、插件进程 `cwd` 与插件 `stateDir`。路径先做词法解析，再对最近已存在祖先做 `realpath`；不在允许目录（含被符号链接重定向到外部）或磁盘根目录会返回 `WRITE_PATH_FORBIDDEN` / `INVALID_ARGUMENT`，且在写入前拒绝。详细配置见下方「配置项」。
- 文件模式不会自动清理写入的 PNG；请把 `save_path` 设为本次任务的临时/工作路径，用完自行删除。裁剪只减少无关像素，不会去掉裁剪区内仍可见的敏感内容；同样只应截取已授权且愿意分享的页面。

### 5.2 批量选择（`scoped_browser_act action:"choose_batch"`）

- 一次调用传入 `answers:[{question:题号,option:"D"}, ...]`，把多题选择合并为一次工具调用，适合整卷或成段选择题。`question` 是页面显示的正整数题号，`option` 是单个选项字母；调用方无需先排序，插件按题号升序处理，返回的 `order` 是实际处理顺序。
- 当前支持 `fieldset/legend` 和常见的 `.singleQuesId`（超星章节测验）等有编号的可见单选组；题干、选项文字和题号都来自不可信页面，只作资料。`choose_batch` 只处理单选（radio/role=radio），不处理多选、填空、拖拽、Canvas 或提交类控件。
- **先完整校验、失败则整批不点击**：任一题号找不到、选项字母不存在、题号重复、页面有重复题号或输入格式错误时，会返回 `QUESTION_NOT_FOUND` / `OPTION_NOT_FOUND` / `DUPLICATE_QUESTION` / `QUESTION_NUMBER_DUPLICATE` / `INVALID_ARGUMENT`，不会只选中前半批。`dry_run:true` 可只校验并返回题目顺序和计划，不点击。
- 真正执行时逐题调用题组内的单选项 click，返回 `applied`、`verified`、`unverified` 和 `order`；单选组被正常点击后，隐藏答案值/`checked`/`aria-checked` 作为验证信号，验证不了的题号会列入 `unverified`，不会误报为已验证。它**不会点击保存、交卷、提交或确认按钮**；这些仍是独立硬边界，最终提交仍需用户手动完成。批量选择是否“答对”需要调用方自行核对，插件不提供标准答案。

### 5.3 后台连续滚动截图与断点续拍（`scoped_browser_capture`）

- 目标：把上次“每张图都要一轮 `scroll` + 一轮 `look`”的主模型往返压成一次调用。`scoped_browser_capture({output_dir, crop, step, max_sections, ...})` 在插件侧循环执行滚动、等待、裁剪、写 PNG 和更新 `manifest.json`；主模型只拿到紧凑清单 `files:[{index,file_path,scroll_top,...}]` 及 `manifest_path`。图片本身不进主模型上下文，路径可直接交给子智能体 `read_image`。
- `output_dir` 必须是 `allowedWriteRoots` 内的绝对路径、新任务时须为空目录；新任务从页面顶部开始，每段后立即持久化 manifest。到页面底部时 `complete:true`；达到 `max_sections` 仍在中间时 `complete:false` 并给 `next_scroll_top`，可继续调用 `resume:true`（只需 `output_dir` 和可选 `max_sections`）从该位置续拍；已完成的段不会重拍。`resume:true` 要求当前页面 URL（去查询串）与清单一致，并校验既有 PNG 大小；不会跨页拼接。越界路径会在创建目录/写文件前返回 `WRITE_PATH_FORBIDDEN`。
- 等待就绪：每段截图前轮询所有可访问同源文档（含 iframe）的 `document.readyState`、**与当前视口相交的可见图片**的 `complete/naturalWidth`、字体状态与滚动位置/高度，要求连续 `settle_ms`（默认 250ms）保持稳定才截图；`ready_timeout_ms` 默认 15s。零尺寸占位图、已损坏图片（`complete` 但 `naturalWidth===0`，计入 `images_broken`）和视口外懒加载图片不阻塞。若未就绪会返回 `CAPTURE_NOT_READY`，已有进度保留。
- 稳定性与前台：每次调用开始时会把当前托管标签提到前台一次（`Page.bringToFront`），避免浏览器最小化/后台节流导致 `Page.captureScreenshot` 连续超时；这是本地窗口管理动作，不点击页面。每段截图前等待就绪（见上）。超时后的恢复会丢弃第一次恢复截图，短暂等待后接受下一张非空白且不是已接受章节旧哈希的截图；不要求哈希完全相同，因为光标闪烁/动画可能改变少量像素。明显的空白帧（按像素面积估算 PNG 过小）会重试；多次重试仍为空白时接受并标 `blank:true`（可能是页面底部本身的空白区域，不应交给 OCR/子智能体）。若重试后仍与已接受章节的 PNG 相同，默认视为重复画面接受并标 `duplicate_of`（测试中的重复占位文本可能出现），但超时后的重复旧帧会继续重试。最终仍失败则返回 `CAPTURE_UNSTABLE`，`details` 带 `manifest_path`、`total_sections`、`next_scroll_top`、`captured_now`，重新打开同一页后 `resume:true` 即可接着拍。其他 `CAPTURE_*` 错误（滚动不动、截图期间滚动位置变化、页面跳走等）同样保留进度。返回的 `files` 中也带 `blank` / `duplicate_of` 标记，便于调用方跳过无效图。
- 推荐参数：`crop` 只拍题目正文区（相对视口左上角的 CSS 像素）；`step` 略小于 `crop.height`（例如 crop 高 900、step 780）以保留重叠；`scale` 1–3 放大难读小字。该工具不翻页、不点击任何页面控件；重复题去重仍需调用方按子智能体返回的题号自行完成。

## 配置项（`config`）

全部可选；不写时使用默认值：

| 字段 | 默认 | 说明 |
|---|---|---|
| `baselineOrigins` | `[]` | 部署者/用户预先批准的精确来源数组。建议日常保持空数组，由会话内的人工授权决定。 |
| `allowedWriteRoots` | `[]`（自动：当前会话工作目录 + `workingDirectory.defaultDirectory` + 进程 `cwd` + `stateDir`） | 允许写入截图与捕获文件的目录绝对路径数组。不写时每次调用会根据当前 DSH `Session` 的工作目录动态加入（通过 `sessions.get(agentId)` 与 `workingDirectory.get(session)`），保留默认兼容。一旦显式配置就只使用配置的目录（可收紧到工作区子目录；根目录和无效项会被忽略）。该检查是防越界路径的护栏，不是操作系统沙箱。 |
| `endpoint` | 环境变量 `DSH_SCOPED_BROWSER_ENDPOINT` 或空 | 非空时进入 **attach 模式**：只连接已有的 Chromium 远程调试 HTTP 端点（只接受回环地址，如 `http://127.0.0.1:9222`），不启动托管浏览器。Chromium 136+ 默认配置目录不允许远程调试，需要用户用独立的 `--user-data-dir` 启动。此模式本次未在真实环境实测。 |
| `browserPath` | 自动探测 | Edge/Chrome 可执行文件；也可用环境变量 `DSH_SCOPED_BROWSER_PATH`。2026-12-19 已在 Edge 159 与 Chrome 159 上验证（Chrome 跑通全部 21 项集成测试及一次真实站点读取/滚动/裁剪）。 |
| `stateDir` | `$DSH_HOME/scoped-browser-assistant` | 托管模式保存 `runtime.json` 的目录。 |
| `profileDir` | `<stateDir>/browser-profile` | 托管浏览器的独立用户配置目录。 |
| `headless` | `false` | 仅测试/无界面环境使用；`true` 启动无头浏览器。 |
| `launchTimeoutMs` / `requestTimeoutMs` | `20000` / `15000` | 启动/单条浏览器命令超时。 |

托管模式下运行状态只用于重连：`runtime.json` 保存端口、进程号、配置路径与本次启动的随机浏览器 WebSocket GUID；重连时校验 GUID/配置目录，避免误连端口上的其他服务。运行数据保留在 `$DSH_HOME/scoped-browser-assistant`。会话授权只在内存里，不写磁盘。

## 卸载、停用与清理

- 在 DSH 的「插件」中停用/卸载「守界浏览器助手」，或让助手调用插件管理移除 `dsh-scoped-browser-assistant`。停用后七个工具和会话内内存授权立即移除。
- 已启动的托管浏览器窗口**不会**因插件卸载自动关闭（保留你手动打开的页面）。可手动关闭它；若要清掉其本地数据，关闭后删除 `$DSH_HOME/scoped-browser-assistant` 下由本插件创建的 `browser-profile` 和 `runtime.json`。该目录不属于你日常 Edge 的资料。
- 验证使用固定本地夹具端口 `4173/4174`，默认安装配置的 `baselineOrigins` 为空数组。`look` / `capture` 写出的 PNG 与 manifest 不会自动删除；请自行清理本次任务创建的输出目录。

## 已知限制

- 这是基于 DOM 可见信息和语义信号的安全过滤，不是形式化证明。恶意网页可以伪造标签/结构或把危险行为藏在看似无害的控件后面；不要用它处理不可信的支付、账号或考试流程。绝对禁止的控件按启发式硬拦，不能保证识别所有伪装。
- `allowedWriteRoots` 只保护 `save_path` / `output_dir` 输出路径；不限制 DSH 插件进程本来就能访问的其他文件，也不是 OS 级沙箱。不要为省事把整个用户主目录或磁盘根目录加入允许列表。
- `.option.circle` / `.sheet.sheet-default` 兼容选择器只在 `*.chaoxing.com` 启用；它们是为了自测/测验页面兼容的窄规则，不代表其他网站的自定义选项控件会获得同等安全判定。
- 文本/题目提取支持同源的嵌套 iframe（最多 10 层，`frames_read` 报告读取到的子框架数），`click`/`type` 也会在可见的同源子框架里定位控件。**跨域 iframe**、Shadow DOM 封闭根、Canvas/WebGL/PDF 阅读器内部、浏览器内置页、扩展页不进行 DOM 提取/操作；对它们只能在你授权并显式调用 `scoped_browser_look` 时通过截图看可见画面。`scroll` 目前滚动顶层页面，不直接驱动子框架内部滚动条。
- 题目结构是 DOM 启发式：支持常见的答案容器、`fieldset/legend`、原生 radio/checkbox、ARIA role、列表选项、data-question 属性和有名称的选择组；高度自定义的富文本/Canvas/自研组件可能识别不到或题型/题号不准。`choose_batch` 同样依赖可见题号与单选项 DOM，若题组被虚拟列表卸载、题号不唯一或选项不在当前 DOM，会拒绝或漏识别；识别不全时请用 `mode:"text"` / 截图核对，不要把结构化结果当作完整题库。
- 点击通过 DOM 的 `.click()` 触发，不产生物理坐标/可信用户手势；依赖 `event.isTrusted` 的控件、拖拽、悬停、右键菜单、键盘快捷键、文件选择、验证码交互、下载和上传不支持。脚本对话框自动拒绝。
- 插件不内置解题器、不提交作业/考试、不处理登录认证、不操作支付。是否让我基于读取到的文本/截图协助分析或练习作答，由你在对话中决定；考试/测验的提交按钮仍保持硬拦截，最终提交需你手动完成。不要尝试把密码或验证码交给助手填写。
- **默认不是接管你日常浏览器**：是独立配置的托管 Edge/Chrome。要在已有浏览器上使用，需要 attach 模式及用户自己以非默认 `--user-data-dir` 开启远程调试；attach 模式未在本次验证中覆盖。
- **已附着标签页会对用户的手动跨来源导航生效**：工具为拦截越界重定向而在已附着的标签页上保留主文档 Fetch 守卫，它不区分导航由工具还是用户手动触发。因此在一个助手读过/点过的标签页里，用户自己点击跨来源 SSO/登录链接也可能被拦截；这不影响从未被助手附着的标签页。请在新开的普通标签页中登录，再授权给助手；或使用域名授权让该登录来源也在范围内。插件停用/重载后旧表项守卫随连接移除。
- **语言范围**：工具说明、错误、问题/确认文案目前为中文；`locale/en.json` 提供英文的插件标题/说明元数据，但不代表工具或提示已完整英文化。
- **上下文判定偏保守，可能误拦**：支付/登录/考试上下文由标题、标题层级和可见正文样本中的关键词与敏感字段标志共同触发。例如一篇普通文章若出现「支付 / 购买 / checkout / payment」等词，该页的文本写入或某些按钮可能被硬拦。这是有意的 fail-closed 取舍；需要时请换到不触发上下文的页面，或由用户手动完成。
- 读取到的文本和显式 `look` 得到的截图都会成为工具结果，进入当前 DSH 会话上下文并发给当前配置的模型提供方（这是“让模型读取/看见”的必要条件）。请只授权你愿意让当前模型处理的范围。

## 开发与验证

源码目录即本包；修改后在 DSH 插件管理中禁用再启用，或对 `include:scoped-browser-assistant` 调用 `set_plugin(enabled:true)` 触发重载。HMR 会重新创建控制器，旧内存授权失效，但托管浏览器进程可通过 `runtime.json` 重用。

```powershell
# 清单、模块导入、双语元数据、图标
npm run check

# 单元测试（Unicode、分页、策略、范围、写路径允许列表；共 12 项）
npm run test:unit

# 真实浏览器集成测试（本地 127.0.0.1 夹具，不访问真实网站）
npm run test:integration
```

集成测试（21 项）自启无头 Edge/Chrome（`headless:true`）和本地夹具来源：验证 Unicode/分页/结构化提取、**同源嵌套 iframe 的文本/题目/点击/输入与跨域 iframe 隔离**、**真实 PNG 截图与视口相对裁剪/放大/越界拒绝**、**单次 choose_batch 的整批预校验、按题号升序点击、五项题组与失败不产生部分点击**、**scoped_browser_capture 的 manifest 写入、图片/尺寸/哈希校验、max_sections 分页、resume 续拍、空目录/缺失清单校验，以及模拟超时后拒绝旧帧并连续两帧确认后重试成功**、**输出路径允许列表对 save_path/output_dir 的越界拒绝**、安全点击/输入/滚动、越界打开/链接/重定向/弹窗、域名与绑定来源的标签授权撤销、标签授权下的跨来源打开/链接/重定向拒绝、一次性人工确认的拒绝/取消/不可用/允许且不缓存、支付/密码/考试提交/凭证字段和上下文硬拦截、`<input type=file>` 点击硬拦截等。本机验证时，测试进程须有权限启动带调试端口的真实浏览器（普通桌面终端/DSH Host 进程）；受限沙箱终端可能无法得到可响应的渲染进程。审批 UI 的最终人工点击体验需在实际 DSH 界面中由用户验证；自动化套件用可注入的确认回调覆盖了四种结果分支。视觉工具到 DSH 附件/模型输入的实际链路在已安装插件中用真实超星页面验证过（截图进入模型上下文并正确显示题干）；`deliver:"file"` 给子智能体读图的链路另在真实页面裁剪截图上验证。

真实第三方站点冒烟记录（非超星：BWiki 黑暗之魂重制版 WIKI、GitHub `BLD-design/hr-trust-guard`、Python 官方教程、MDN）见 [docs/SMOKE_TEST_2026-12-19.md](docs/SMOKE_TEST_2026-12-19.md)。同源 iframe、标签级授权、attach 模式与其他浏览器/系统仍未在真实第三方站点覆盖。

## 文件结构

```text
index.js                  Host 插件入口（注入 tools/approval/userQuestions/attachments/workingDirectory）
src/tools.js              七个模型工具的定义和描述（含 screenshot 裁剪/文件交接、批量选择与后台连续截图）
src/controller.js         会话范围、授权、确认、读写/交互编排
src/browser.js            托管浏览器启动/重连、CDP 页面会话、网络范围守卫
src/cdp.js                WebSocket CDP 客户端与回环端口工具
src/page-runtime.js       注入隔离世界的文本/题目提取、控件定位与 DOM 操作
src/policy.js             支付/凭据/考试/高风险点击与字段的确定性策略
src/scope.js              精确来源/标签授权存储与 URL 规范
src/write-paths.js        save_path / output_dir 写入允许列表与 realpath 解析
src/unicode.js            Unicode 清洗
src/pagination.js         字素簇/条目分页
locale/{zh,en}.json       插件页标题与详细说明（英文仅元数据；工具/提示为中文）
icon.svg                  原创 36×36 图标
cordis.patch.yml          DSH bundle 插入行（默认 baselineOrigins: []）
tests/                    单元、真实浏览器集成和本地夹具服务
tools/live-fixture-server.mjs  开发用 4173/4174 本地夹具
README.en.md              英文摘要与安装/安全说明
SECURITY.md               漏洞报告渠道、范围内外与威胁边界
CONTRIBUTING.md           开发、测试与安全敏感改动指南
CHANGELOG.md              版本变更记录
RELEASE_CHECKLIST.md      维护者发版/公开仓库前检查清单
.github/                  CI 与 issue / PR 模板
```

## License

[MIT](LICENSE)。本地测试夹具均为原创且只绑定 `127.0.0.1`。安全报告与贡献指南见 [SECURITY.md](SECURITY.md) 和 [CONTRIBUTING.md](CONTRIBUTING.md)。
