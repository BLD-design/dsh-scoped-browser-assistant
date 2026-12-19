import net from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'

export class CdpError extends Error {
  constructor(message, code, method) {
    super(message)
    this.name = 'CdpError'
    this.code = code
    this.method = method
  }
}

export class CdpConnection {
  constructor(url, { onEvent, onClose, defaultTimeoutMs = 15000 } = {}) {
    this.url = url
    this.onEvent = onEvent
    this.onClose = onClose
    this.defaultTimeoutMs = defaultTimeoutMs
    this.nextId = 1
    this.pending = new Map()
    this.ws = null
    this.closed = false
  }

  async connect({ timeoutMs = 10000, signal } = {}) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return this
    if (this.closed) throw new Error('CDP connection was closed')
    const ws = new WebSocket(this.url)
    this.ws = ws
    await new Promise((resolve, reject) => {
      let timer
      const cleanup = () => {
        clearTimeout(timer)
        ws.removeEventListener('open', onOpen)
        ws.removeEventListener('error', onError)
        ws.removeEventListener('close', onEarlyClose)
        if (signal) signal.removeEventListener('abort', onAbort)
      }
      const onOpen = () => { cleanup(); resolve() }
      const onError = () => { cleanup(); reject(new Error('无法建立浏览器调试连接')) }
      const onEarlyClose = () => { cleanup(); reject(new Error('浏览器调试连接在握手阶段关闭')) }
      const onAbort = () => { cleanup(); try { ws.close() } catch {}; reject(signal.reason || new Error('aborted')) }
      ws.addEventListener('open', onOpen, { once: true })
      ws.addEventListener('error', onError, { once: true })
      ws.addEventListener('close', onEarlyClose, { once: true })
      if (signal) {
        if (signal.aborted) { onAbort(); return }
        signal.addEventListener('abort', onAbort, { once: true })
      }
      timer = setTimeout(() => { cleanup(); try { ws.close() } catch {}; reject(new Error('浏览器调试连接超时')) }, timeoutMs)
    })
    ws.addEventListener('message', event => {
      let message
      try {
        const text = typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8')
        message = JSON.parse(text)
      } catch {
        return
      }
      if (message.id !== undefined) {
        const pending = this.pending.get(message.id)
        if (!pending) return
        this.pending.delete(message.id)
        pending.cleanup()
        if (message.error) {
          pending.reject(new CdpError(message.error.message || 'CDP command failed', message.error.code, pending.method))
        } else {
          pending.resolve(message.result || {})
        }
        return
      }
      if (message.method && this.onEvent) {
        try {
          const maybe = this.onEvent(message)
          if (maybe && typeof maybe.catch === 'function') maybe.catch(() => {})
        } catch {}
      }
    })
    ws.addEventListener('close', () => {
      const wasClosed = this.closed
      this.closed = true
      for (const pending of this.pending.values()) {
        pending.cleanup()
        pending.reject(new Error('浏览器调试连接已关闭'))
      }
      this.pending.clear()
      if (!wasClosed && this.onClose) {
        try { this.onClose() } catch {}
      }
    })
    return this
  }

  send(method, params = {}, sessionId, { timeoutMs, signal } = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('浏览器调试连接未打开'))
    }
    const id = this.nextId++
    const message = { id, method, params }
    if (sessionId) message.sessionId = sessionId
    return new Promise((resolve, reject) => {
      let onAbort
      const cleanup = () => {
        clearTimeout(timer)
        if (signal && onAbort) signal.removeEventListener('abort', onAbort)
      }
      const timer = setTimeout(() => {
        const pending = this.pending.get(id)
        if (!pending) return
        this.pending.delete(id)
        cleanup()
        reject(new CdpError(`CDP command timed out: ${method}`, 'CDP_TIMEOUT', method))
      }, timeoutMs || this.defaultTimeoutMs)
      if (signal) {
        onAbort = () => {
          if (!this.pending.has(id)) return
          this.pending.delete(id)
          cleanup()
          reject(signal.reason || new Error('aborted'))
        }
        if (signal.aborted) { onAbort(); return }
        signal.addEventListener('abort', onAbort, { once: true })
      }
      this.pending.set(id, { resolve, reject, cleanup, method })
      try {
        this.ws.send(JSON.stringify(message))
      } catch (error) {
        this.pending.delete(id)
        cleanup()
        reject(error)
      }
    })
  }

  async close() {
    if (this.closed) return
    this.closed = true
    try { this.ws?.close() } catch {}
  }
}

export async function fetchJson(url, timeoutMs = 3000) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

export function normalizeHttpEndpoint(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  let url
  try { url = new URL(raw) } catch { throw new Error('浏览器调试 endpoint 不是有效 URL') }
  if (url.protocol !== 'http:') throw new Error('浏览器调试 endpoint 必须是 http://127.0.0.1:<port> 形式')
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)) {
    throw new Error('浏览器调试 endpoint 只能指向本机回环地址')
  }
  return `${url.protocol}//${url.host}`
}

export async function probeEndpoint(endpoint, timeoutMs = 2500) {
  const version = await fetchJson(`${normalizeHttpEndpoint(endpoint)}/json/version`, timeoutMs)
  if (!version || typeof version.webSocketDebuggerUrl !== 'string' || !version.webSocketDebuggerUrl.startsWith('ws://')) {
    throw new Error('目标不是可用的 Chromium 调试端点')
  }
  return version
}

export async function freeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(error => error ? reject(error) : resolve(port))
    })
  })
}

export async function waitFor(fn, { timeoutMs = 15000, intervalMs = 150, signal } = {}) {
  const deadline = Date.now() + timeoutMs
  let lastError
  while (Date.now() < deadline) {
    if (signal?.aborted) throw signal.reason || new Error('aborted')
    try {
      const result = await fn()
      if (result) return result
    } catch (error) {
      lastError = error
    }
    await delay(Math.min(intervalMs, Math.max(1, deadline - Date.now())), undefined, { signal })
  }
  if (lastError) throw lastError
  throw new Error('等待浏览器响应超时')
}
