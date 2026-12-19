import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { CdpConnection, CdpError, freeLoopbackPort, normalizeHttpEndpoint, probeEndpoint, waitFor } from './cdp.js'
import { AssistantError } from './errors.js'
import { installPageRuntime, pageCallExpression } from './page-runtime.js'
import { cropPng } from './png-crop.js'
import { sanitizedPageUrl, sameOrigin } from './scope.js'

function fileExists(filePath) {
  try { return fs.statSync(filePath).isFile() } catch { return false }
}

export function defaultStateDirectory() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'scoped-browser-assistant')
}

export function findBrowserExecutable(configured = '') {
  const candidates = []
  if (configured) candidates.push(configured)
  if (process.env.DSH_SCOPED_BROWSER_PATH) candidates.push(process.env.DSH_SCOPED_BROWSER_PATH)
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files'
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
    candidates.push(
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(pf86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    )
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    )
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge')
  }
  for (const candidate of candidates) {
    if (candidate && fileExists(candidate)) return path.resolve(candidate)
  }
  return ''
}

function normalizePathForCompare(value) {
  let resolved = path.resolve(String(value || ''))
  if (process.platform === 'win32') resolved = resolved.toLowerCase()
  return resolved
}

function commandLineUsesProfile(args, profileDir) {
  const wanted = normalizePathForCompare(profileDir)
  return Array.isArray(args) && args.some(argument => {
    if (!argument.startsWith('--user-data-dir=')) return false
    let value = argument.slice('--user-data-dir='.length).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
    return normalizePathForCompare(value) === wanted
  })
}

export class BrowserManager {
  constructor(options) {
    this.endpoint = normalizeHttpEndpoint(options.endpoint || '')
    this.managed = !this.endpoint
    this.browserPath = options.browserPath || ''
    this.stateDir = path.resolve(options.stateDir || defaultStateDirectory())
    this.profileDir = path.resolve(options.profileDir || path.join(this.stateDir, 'browser-profile'))
    this.runtimeFile = path.join(this.stateDir, 'runtime.json')
    this.headless = options.headless === true
    this.launchTimeoutMs = options.launchTimeoutMs || 20000
    this.requestTimeoutMs = options.requestTimeoutMs || 15000
    this.isUrlAllowedForAgent = options.isUrlAllowedForAgent
    this.isUrlAllowedForAny = options.isUrlAllowedForAny
    this.connection = null
    this.version = null
    this.connecting = null
    this.lastAttachError = ''
    this.attachments = new Map()
    this.sessionToTarget = new Map()
    this.disposed = false
  }

  describe() {
    return {
      mode: this.managed ? 'managed' : 'attached',
      connected: Boolean(this.connection && !this.connection.closed),
      ...(this.version ? { product: this.version.product || this.version.Browser || '' } : {}),
    }
  }

  async ensureConnection(signal) {
    if (signal?.aborted) throw signal.reason || new Error('aborted')
    if (this.connection && !this.connection.closed) return this.connection
    if (this.disposed) throw new AssistantError('PLUGIN_DISPOSED', '插件已卸载，无法继续使用浏览器。')
    if (!this.connecting) {
      this.connecting = (this.managed ? this.connectManaged() : this.connectAttached())
        .finally(() => { this.connecting = null })
    }
    try {
      return await this.connecting
    } catch (error) {
      if (error instanceof AssistantError) throw error
      throw new AssistantError('BROWSER_UNAVAILABLE', `无法连接浏览器：${String(error?.message || error).slice(0, 300)}`)
    }
  }

  async connectAttached() {
    const info = await probeEndpoint(this.endpoint)
    const connection = new CdpConnection(info.webSocketDebuggerUrl, {
      onEvent: message => this.handleEvent(message),
      onClose: () => this.handleDisconnect(connection),
      defaultTimeoutMs: this.requestTimeoutMs,
    })
    await connection.connect({ timeoutMs: 8000 })
    this.installConnection(connection, info)
    return connection
  }

  async connectManaged() {
    fs.mkdirSync(this.stateDir, { recursive: true })
    // Reuse a previously launched managed browser, but only after proving the
    // debug port belongs to this plugin's own profile directory.
    let saved = null
    try { saved = JSON.parse(fs.readFileSync(this.runtimeFile, 'utf8')) } catch {}
    if (saved && Number.isInteger(saved.port) && normalizePathForCompare(saved.profileDir) === normalizePathForCompare(this.profileDir)) {
      let alive = null
      try { alive = await probeEndpoint(`http://127.0.0.1:${saved.port}`, 1500) } catch {}
      if (alive) {
        const existing = await this.attachToManaged(saved.port, alive, saved.webSocketDebuggerUrl || '')
        if (existing) return existing
        // The saved pointer may be stale (for example the OS reused the port
        // for an unrelated service). Only a verified match is ever attached;
        // otherwise fall through and launch a fresh instance of our profile.
      }
    }

    const executable = findBrowserExecutable(this.browserPath)
    if (!executable) {
      throw new AssistantError('BROWSER_NOT_FOUND', '未找到可用的 Edge/Chrome。可在插件配置中设置 browserPath，或设置 endpoint 连接已有 Chromium 调试端点。')
    }
    fs.mkdirSync(this.profileDir, { recursive: true })
    const port = await freeLoopbackPort()
    const args = [
      '--remote-debugging-address=127.0.0.1',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${this.profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-mode',
      '--disable-extensions',
      '--disable-component-extensions-with-background-pages',
      '--disable-features=msEdgeFirstRunExperience,msEdgeSidebarV2,msEdgeWelcomePage',
      ...(this.headless ? ['--headless=new'] : []),
      'about:blank',
    ]
    const child = spawn(executable, args, { detached: true, stdio: 'ignore', windowsHide: false, cwd: this.stateDir })
    child.unref()
    let info
    try {
      info = await waitFor(async () => {
        try { return await probeEndpoint(`http://127.0.0.1:${port}`, 1200) } catch { return null }
      }, { timeoutMs: this.launchTimeoutMs, intervalMs: 180 })
    } catch {
      throw new AssistantError('BROWSER_LAUNCH_FAILED', '已尝试启动浏览器，但没有等到调试端口；可能被安全软件或浏览器策略拦截。')
    }
    const connection = new CdpConnection(info.webSocketDebuggerUrl, {
      onEvent: message => this.handleEvent(message),
      onClose: () => this.handleDisconnect(connection),
      defaultTimeoutMs: this.requestTimeoutMs,
    })
    await connection.connect({ timeoutMs: 8000 })
    try {
      const commandLine = await connection.send('Browser.getBrowserCommandLine')
      if (!commandLineUsesProfile(commandLine.arguments, this.profileDir)) {
        await connection.close()
        throw new AssistantError('BROWSER_LAUNCH_FAILED', '浏览器调试端口未使用插件的隔离配置目录，已拒绝连接。')
      }
    } catch (error) {
      if (error instanceof AssistantError) throw error
    }
    try {
      // Downloads are outside this plugin's requested capabilities. Deny them
      // at the managed browser boundary so an accidental click cannot save files.
      await connection.send('Browser.setDownloadBehavior', { behavior: 'deny', eventsEnabled: false })
    } catch {}
    try {
      fs.writeFileSync(this.runtimeFile, JSON.stringify({
        port, pid: child.pid, profileDir: this.profileDir, webSocketDebuggerUrl: info.webSocketDebuggerUrl,
        startedAt: new Date().toISOString(),
      }, null, 2))
    } catch {}
    this.installConnection(connection, info)
    try {
      const version = await connection.send('Browser.getVersion')
      this.version = { ...info, ...version }
    } catch {}
    return connection
  }

  async attachToManaged(port, info, expectedWebSocketUrl) {
    this.lastAttachError = ''
    let lastError = ''
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (attempt > 0) await delay(300)
      const connection = new CdpConnection(info.webSocketDebuggerUrl, {
        onEvent: message => this.handleEvent(message),
        onClose: () => this.handleDisconnect(connection),
        defaultTimeoutMs: this.requestTimeoutMs,
      })
      try {
        await connection.connect({ timeoutMs: 4000 })
        let verified = false
        try {
          const commandLine = await connection.send('Browser.getBrowserCommandLine', {}, undefined, { timeoutMs: 3000 })
          verified = commandLineUsesProfile(commandLine.arguments, this.profileDir)
          if (!verified) lastError = 'debug endpoint belongs to a different profile'
        } catch (error) {
          // Browser.getBrowserCommandLine is intentionally unavailable unless
          // --enable-automation is set. The per-launch browser WebSocket GUID
          // saved in runtime.json is an equally specific ownership proof.
          if (expectedWebSocketUrl && info.webSocketDebuggerUrl === expectedWebSocketUrl) verified = true
          else lastError = String(error?.message || error)
        }
        if (!verified) {
          await connection.close()
          break
        }
        this.installConnection(connection, info)
        return connection
      } catch (error) {
        lastError = String(error?.message || error)
        try { await connection.close() } catch {}
      }
    }
    this.lastAttachError = lastError
    return null
  }

  installConnection(connection, info) {
    this.connection = connection
    this.version = { ...info }
    connection.send('Browser.getVersion', {}, undefined, { timeoutMs: 3000 })
      .then(version => { if (this.connection === connection) this.version = { ...info, ...version } })
      .catch(() => {})
  }

  handleDisconnect(connection) {
    if (this.connection !== connection) return
    this.connection = null
    this.attachments.clear()
    this.sessionToTarget.clear()
  }

  async send(method, params = {}, sessionId, options = {}) {
    const connection = await this.ensureConnection(options.signal)
    return connection.send(method, params, sessionId, {
      timeoutMs: options.timeoutMs || this.requestTimeoutMs,
      signal: options.signal,
    })
  }

  async getVersion() {
    return this.send('Browser.getVersion')
  }

  async getTargets() {
    const result = await this.send('Target.getTargets')
    return Array.isArray(result.targetInfos) ? result.targetInfos : []
  }

  async getPageTargets() {
    return (await this.getTargets()).filter(target => target.type === 'page')
  }

  async getTarget(targetId) {
    return (await this.getTargets()).find(target => target.targetId === targetId) || null
  }

  attachmentBySession(sessionId) {
    const targetId = this.sessionToTarget.get(sessionId)
    return targetId ? this.attachments.get(targetId) : null
  }

  async attach(targetId) {
    const existing = this.attachments.get(targetId)
    if (existing) return existing
    const connection = await this.ensureConnection()
    let sessionId
    try {
      const result = await connection.send('Target.attachToTarget', { targetId, flatten: true })
      sessionId = result.sessionId
      if (!sessionId) throw new Error('missing sessionId')
      await connection.send('Page.enable', {}, sessionId)
      await connection.send('Runtime.enable', {}, sessionId).catch(() => {})
      const frameTree = await connection.send('Page.getFrameTree', {}, sessionId)
      const mainFrameId = frameTree.frameTree?.frame?.id
      if (!mainFrameId) throw new Error('missing main frame id')
      const attachment = {
        targetId,
        sessionId,
        mainFrameId,
        guardAgentId: null,
        blockedNavigations: [],
        dialogDismissed: 0,
        executionContextId: null,
        createdAt: Date.now(),
      }
      this.attachments.set(targetId, attachment)
      this.sessionToTarget.set(sessionId, targetId)
      await connection.send('Fetch.enable', {
        patterns: [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Request' }],
      }, sessionId)
      return attachment
    } catch (error) {
      if (sessionId) {
        this.sessionToTarget.delete(sessionId)
        try { await connection.send('Target.detachFromTarget', { sessionId }) } catch {}
      }
      throw error
    }
  }

  handleEvent(message) {
    const sessionId = message.sessionId
    if (!sessionId) return
    const attachment = this.attachmentBySession(sessionId)
    if (!attachment) return
    const connection = this.connection
    if (!connection) return
    if (message.method === 'Fetch.requestPaused') {
      const params = message.params || {}
      const requestId = params.requestId
      if (!requestId) return
      const resourceType = params.resourceType || ''
      const isMainDocument = resourceType === 'Document' && params.frameId === attachment.mainFrameId
      if (!isMainDocument) {
        void connection.send('Fetch.continueRequest', { requestId }, sessionId).catch(() => {})
        return
      }
      const url = params.request?.url || ''
      if (attachment.allowInternalBlankOnce && url === 'about:blank') {
        attachment.allowInternalBlankOnce = false
        void connection.send('Fetch.continueRequest', { requestId }, sessionId).catch(() => {})
        return
      }
      const allowed = attachment.guardAgentId !== null
        ? this.isUrlAllowedForAgent(attachment.guardAgentId, attachment.targetId, url)
        : this.isUrlAllowedForAny(attachment.targetId, url)
      if (allowed) {
        void connection.send('Fetch.continueRequest', { requestId }, sessionId).catch(() => {})
      } else {
        attachment.blockedNavigations.push({ origin: sameOrigin(url) || 'opaque', at: Date.now() })
        void connection.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sessionId).catch(() => {})
      }
      return
    }
    if (message.method === 'Page.javascriptDialogOpening') {
      attachment.dialogDismissed += 1
      void connection.send('Page.handleJavaScriptDialog', { accept: false }, sessionId).catch(() => {})
      return
    }
    if (message.method === 'Target.detachedFromTarget') {
      const detachedSession = message.params?.sessionId
      const detachedTarget = detachedSession ? this.sessionToTarget.get(detachedSession) : null
      if (detachedSession) this.sessionToTarget.delete(detachedSession)
      if (detachedTarget) this.attachments.delete(detachedTarget)
    }
  }

  setGuardAgent(targetId, agentId) {
    const attachment = this.attachments.get(targetId)
    if (attachment) attachment.guardAgentId = agentId === null || agentId === undefined ? null : String(agentId)
  }

  takeBlockedNavigations(targetId) {
    const attachment = this.attachments.get(targetId)
    if (!attachment) return []
    const blocked = attachment.blockedNavigations.splice(0)
    return blocked
  }

  takeDialogCount(targetId) {
    const attachment = this.attachments.get(targetId)
    if (!attachment) return 0
    const count = attachment.dialogDismissed
    attachment.dialogDismissed = 0
    return count
  }

  async evaluateInIsolated(targetId, method, payload, options = {}) {
    const attachment = await this.attach(targetId)
    if (options.agentId !== undefined) attachment.guardAgentId = String(options.agentId)
    const connection = await this.ensureConnection(options.signal)
    const run = async contextId => {
      const install = await connection.send('Runtime.evaluate', {
        expression: `(${installPageRuntime.toString()})()`,
        contextId,
        returnByValue: true,
        awaitPromise: true,
        userGesture: false,
      }, attachment.sessionId, { timeoutMs: 8000, signal: options.signal })
      if (install.exceptionDetails) throw new Error('page runtime installation failed')
      const result = await connection.send('Runtime.evaluate', {
        expression: pageCallExpression(method, payload),
        contextId,
        returnByValue: true,
        awaitPromise: true,
        userGesture: options.userGesture === true,
      }, attachment.sessionId, { timeoutMs: options.timeoutMs || this.requestTimeoutMs, signal: options.signal })
      if (result.exceptionDetails) {
        const description = result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'page script failed'
        const error = new AssistantError('PAGE_SCRIPT_FAILED', '页面脚本执行失败，页面可能已导航或关闭。', {
          detail: String(description).slice(0, 300),
        })
        throw error
      }
      return result.result?.value
    }
    const createWorld = async () => {
      const world = await connection.send('Page.createIsolatedWorld', {
        frameId: attachment.mainFrameId,
        worldName: 'dsh_scoped_browser_assistant',
      }, attachment.sessionId, { timeoutMs: options.timeoutMs || 8000, signal: options.signal })
      if (!world.executionContextId) throw new Error('isolated world was not created')
      attachment.executionContextId = world.executionContextId
      return attachment.executionContextId
    }
    let contextId = attachment.executionContextId
    let retried = false
    for (;;) {
      try {
        if (!contextId) contextId = await createWorld()
        return await run(contextId)
      } catch (error) {
        const message = String(error?.message || error)
        const lostContext = message.includes('Cannot find context') || message.includes('Execution context was destroyed')
          || message.includes('uniqueContextId not found') || message.includes('Cannot find default execution context')
        if (!retried && lostContext) {
          retried = true
          attachment.executionContextId = null
          contextId = null
          continue
        }
        throw error
      }
    }
  }

  async snapshotDocument(targetId) {
    const attachment = await this.attach(targetId)
    const result = await this.send('Runtime.evaluate', {
      expression: '({timeOrigin: performance.timeOrigin, href: location.href, readyState: document.readyState})',
      returnByValue: true,
    }, attachment.sessionId)
    return result.result?.value || { timeOrigin: 0, href: '', readyState: 'loading' }
  }

  async captureScreenshot(targetId, { agentId, signal, fullPage = false, crop = null, scale = 1 } = {}) {
    const attachment = await this.attach(targetId)
    if (agentId !== undefined) attachment.guardAgentId = String(agentId)
    const params = { format: 'png', fromSurface: true }
    let clipped = false
    let normalizedCrop = null
    const numericScale = Number(scale)
    const zoom = Number.isFinite(numericScale) ? Math.max(1, Math.min(3, numericScale)) : 1
    if (crop && fullPage) {
      throw new AssistantError('INVALID_ARGUMENT', 'crop 与 full_page 不能同时使用。', { argument: 'crop' })
    }
    if (crop) {
      if (typeof crop !== 'object' || Array.isArray(crop)) {
        throw new AssistantError('INVALID_ARGUMENT', 'crop 必须是包含 x、y、width、height 的对象。', { argument: 'crop' })
      }
      const values = ['x', 'y', 'width', 'height'].map(key => Number(crop[key]))
      if (values.some(value => !Number.isFinite(value))) {
        throw new AssistantError('INVALID_ARGUMENT', 'crop.x、crop.y、crop.width、crop.height 都必须是数字。', { argument: 'crop' })
      }
      const [x, y, width, height] = values.map(value => Math.round(value))
      const viewport = await this.send('Runtime.evaluate', {
        expression: '({x: window.scrollX, y: window.scrollY, width: window.innerWidth, height: window.innerHeight})',
        returnByValue: true,
      }, attachment.sessionId, { signal, timeoutMs: 8000 })
      const bounds = viewport.result?.value || {}
      const viewportWidth = Math.round(Number(bounds.width) || 0)
      const viewportHeight = Math.round(Number(bounds.height) || 0)
      const valid = width >= 16 && height >= 16 && x >= 0 && y >= 0
        && x + width <= viewportWidth && y + height <= viewportHeight
      if (!valid) {
        throw new AssistantError('CROP_OUT_OF_BOUNDS', '裁剪区域超出当前可见视口；crop 坐标相对当前视口左上角，单位为 CSS 像素。', {
          argument: 'crop',
          crop: { x, y, width, height },
          viewport: { width: viewportWidth, height: viewportHeight },
        })
      }
      normalizedCrop = { x, y, width, height }
      // Capture the complete physical viewport without a CDP clip and crop
      // locally.  Chrome's captureBeyondViewport+clip can leave innerWidth at
      // the clip size after a timeout (or return a blank frame on a scrolled
      // page), which breaks later captures and the user's window.
      params.__localCrop = { x, y, width, height, scale: zoom, viewportWidth, viewportHeight }
    } else if (fullPage) {
      const metrics = await this.send('Page.getLayoutMetrics', {}, attachment.sessionId, { signal, timeoutMs: 8000 })
      const size = metrics.cssContentSize || metrics.contentSize || {}
      const width = Math.max(1, Math.ceil(Number(size.width) || 0))
      const height = Math.max(1, Math.ceil(Number(size.height) || 0))
      const boundedWidth = Math.min(width, 3000)
      const boundedHeight = Math.min(height, 12000)
      clipped = boundedWidth !== width || boundedHeight !== height
      params.captureBeyondViewport = true
      params.clip = { x: 0, y: 0, width: boundedWidth, height: boundedHeight, scale: 1 }
    }
    const localCrop = params.__localCrop
    delete params.__localCrop
    const result = await this.send('Page.captureScreenshot', params, attachment.sessionId, { signal, timeoutMs: 25000 })
    if (typeof result.data !== 'string' || result.data.length === 0) {
      throw new AssistantError('SCREENSHOT_FAILED', '浏览器没有返回截图数据。')
    }
    let data = Buffer.from(result.data, 'base64')
    if (data.length < 24 || data.readUInt32BE(0) !== 0x89504e47) {
      throw new AssistantError('SCREENSHOT_FAILED', '浏览器返回的截图不是有效 PNG。')
    }
    let width = data.readUInt32BE(16)
    let height = data.readUInt32BE(20)
    let croppedByLocal = null
    if (localCrop) {
      const factorX = width / Math.max(1, localCrop.viewportWidth)
      const factorY = height / Math.max(1, localCrop.viewportHeight)
      const pixelCrop = {
        x: Math.round(localCrop.x * factorX),
        y: Math.round(localCrop.y * factorY),
        width: Math.round(localCrop.width * factorX),
        height: Math.round(localCrop.height * factorY),
      }
      const cropped = cropPng(data, pixelCrop, localCrop.scale)
      data = cropped.data
      width = cropped.width
      height = cropped.height
      croppedByLocal = normalizedCrop
    }
    return {
      data,
      width,
      height,
      full_page: fullPage,
      clipped,
      ...(croppedByLocal ? { cropped: true, crop: croppedByLocal, scale: zoom } : {}),
    }
  }

  async waitForDocument(targetId, before, signal, timeoutMs = this.requestTimeoutMs) {
    const attachment = await this.attach(targetId)
    const deadline = Date.now() + timeoutMs
    let last = null
    while (Date.now() < deadline) {
      if (signal?.aborted) throw signal.reason || new Error('aborted')
      const blocked = this.takeBlockedNavigations(targetId)
      if (blocked.length > 0) {
        attachment.blockedNavigations.push(...blocked)
        throw new AssistantError('SCOPE_NAVIGATION_BLOCKED', '导航被范围守卫拦截：目标来源不在本会话的允许范围内。', {
          blocked_origin: blocked[0].origin,
        })
      }
      try {
        const current = await this.snapshotDocument(targetId)
        last = current
        const changed = !before || current.timeOrigin !== before.timeOrigin || current.href !== before.href
        if (changed && (current.readyState === 'interactive' || current.readyState === 'complete')) {
          await delay(80, undefined, { signal })
          return current
        }
      } catch {}
      await delay(100, undefined, { signal })
    }
    const blocked = this.takeBlockedNavigations(targetId)
    if (blocked.length > 0) {
      throw new AssistantError('SCOPE_NAVIGATION_BLOCKED', '导航被范围守卫拦截：目标来源不在本会话的允许范围内。', {
        blocked_origin: blocked[0].origin,
      })
    }
    throw new AssistantError('NAVIGATION_TIMEOUT', '页面在限定时间内没有完成加载。', {
      state: last?.readyState || 'unknown',
    })
  }

  async navigate(targetId, url, { agentId, signal, timeoutMs = this.requestTimeoutMs } = {}) {
    const attachment = await this.attach(targetId)
    attachment.guardAgentId = String(agentId)
    attachment.blockedNavigations.length = 0
    let before = null
    try { before = await this.snapshotDocument(targetId) } catch {}
    let result
    try {
      result = await this.send('Page.navigate', { url }, attachment.sessionId, { signal, timeoutMs })
    } catch (error) {
      const blocked = this.takeBlockedNavigations(targetId)
      if (blocked.length > 0) {
        const blockedError = new AssistantError('SCOPE_NAVIGATION_BLOCKED', '导航被范围守卫拦截：目标来源不在本会话的允许范围内。', {
          blocked_origin: blocked[0].origin,
        })
        await this.recoverAfterBlocked(targetId, agentId, before?.href)
        throw blockedError
      }
      throw error
    }
    if (result.errorText) {
      const blocked = this.takeBlockedNavigations(targetId)
      if (blocked.length > 0) {
        const blockedError = new AssistantError('SCOPE_NAVIGATION_BLOCKED', '导航被范围守卫拦截：目标来源不在本会话的允许范围内。', {
          blocked_origin: blocked[0].origin,
        })
        await this.recoverAfterBlocked(targetId, agentId, before?.href)
        throw blockedError
      }
      throw new AssistantError('NAVIGATION_FAILED', `浏览器无法打开该页面：${String(result.errorText).slice(0, 160)}`)
    }
    try {
      const snapshot = await this.waitForDocument(targetId, before, signal, timeoutMs)
      attachment.executionContextId = null
      return snapshot
    } catch (error) {
      if (error instanceof AssistantError && error.code === 'SCOPE_NAVIGATION_BLOCKED') {
        await this.recoverAfterBlocked(targetId, agentId, before?.href)
      }
      throw error
    }
  }

  /**
   * A blocked main-frame request can leave the target pointing at the denied
   * URL even though no allowed content was shown. Restore the last allowed
   * page (or a blank page) so the tab is not stranded outside scope.
   */
  async recoverAfterBlocked(targetId, agentId, fallbackUrl) {
    const attachment = this.attachments.get(targetId)
    if (!attachment) return
    attachment.blockedNavigations.length = 0
    attachment.guardAgentId = agentId === null || agentId === undefined ? null : String(agentId)
    let fallback = ''
    try { fallback = new URL(String(fallbackUrl || '')).href } catch {}
    if (fallback && this.isUrlAllowedForAgent(String(agentId), targetId, fallback)) {
      try {
        await this.send('Page.navigate', { url: fallback }, attachment.sessionId, { timeoutMs: 5000 })
        await delay(350)
        attachment.blockedNavigations.length = 0
        attachment.executionContextId = null
        return
      } catch {}
    }
    attachment.allowInternalBlankOnce = true
    attachment.guardAgentId = null
    try {
      await this.send('Page.navigate', { url: 'about:blank' }, attachment.sessionId, { timeoutMs: 3000 })
      await delay(250)
    } catch {}
    attachment.allowInternalBlankOnce = false
    attachment.blockedNavigations.length = 0
    attachment.executionContextId = null
  }

  async bringToFront(targetId) {
    const attachment = await this.attach(targetId)
    await this.send('Page.bringToFront', {}, attachment.sessionId, { timeoutMs: 5000 })
  }

  async closeTarget(targetId) {
    try { await this.send('Target.closeTarget', { targetId }, undefined, { timeoutMs: 5000 }) } catch {}
  }

  async browserCommand(method, params = {}) {
    return this.send(method, params)
  }

  async closeBrowser() {
    if (!this.managed) return
    const connection = this.connection
    if (!connection || connection.closed) return
    try { await connection.send('Browser.close', {}, undefined, { timeoutMs: 3000 }) } catch {}
    await connection.close()
  }

  async disconnect() {
    this.disposed = true
    const connection = this.connection
    this.connection = null
    this.attachments.clear()
    this.sessionToTarget.clear()
    if (connection) await connection.close()
  }
}
