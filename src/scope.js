import { AssistantError } from './errors.js'

export function normalizeOrigin(value) {
  const raw = String(value ?? '').trim()
  if (!raw) throw new AssistantError('INVALID_ORIGIN', '来源不能为空。')
  let url
  try { url = new URL(raw) } catch { throw new AssistantError('INVALID_ORIGIN', `不是有效的来源：${raw.slice(0, 120)}`) }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AssistantError('INVALID_ORIGIN', '只允许 http:// 或 https:// 来源。')
  }
  if (url.username || url.password) {
    throw new AssistantError('INVALID_ORIGIN', '来源中不能包含用户名或密码。')
  }
  if ((url.pathname && url.pathname !== '/') || url.search || url.hash) {
    throw new AssistantError('INVALID_ORIGIN', '请只提供精确来源（协议 + 主机 + 可选端口），不要包含路径、查询或片段。')
  }
  return url.origin
}

export function parseHttpUrl(value) {
  let url
  try { url = new URL(String(value ?? '').trim()) } catch { return null }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username || url.password) return null
  return url
}

export function sanitizedPageUrl(value) {
  const url = parseHttpUrl(value)
  if (!url) return ''
  let path = url.pathname || '/'
  if (path.length > 180) path = path.slice(0, 177) + '…'
  return `${url.origin}${path}`
}

export function sameOrigin(value) {
  return parseHttpUrl(value)?.origin ?? null
}

export class ScopeStore {
  constructor(baselineOrigins = []) {
    if (!Array.isArray(baselineOrigins)) {
      throw new AssistantError('INVALID_CONFIG', 'baselineOrigins 必须是来源字符串数组。')
    }
    this.baseline = new Set()
    for (const raw of baselineOrigins) this.baseline.add(normalizeOrigin(raw))
    this.sessions = new Map()
  }

  session(agentId) {
    const key = String(agentId)
    let value = this.sessions.get(key)
    if (!value) {
      value = { origins: new Set(), tabs: new Map() }
      this.sessions.set(key, value)
    }
    return value
  }

  effectiveOrigins(agentId) {
    return Array.from(new Set([...this.baseline, ...this.session(agentId).origins])).sort()
  }

  sessionOrigins(agentId) {
    return Array.from(this.session(agentId).origins).sort()
  }

  grantedTabs(agentId) {
    return Array.from(this.session(agentId).tabs.keys()).sort()
  }

  isOriginAllowed(agentId, origin) {
    return typeof origin === 'string' && (this.baseline.has(origin) || this.session(agentId).origins.has(origin))
  }

  isUrlAllowed(agentId, url) {
    const origin = sameOrigin(url)
    return origin !== null && this.isOriginAllowed(agentId, origin)
  }

  isTabGranted(agentId, targetId, url) {
    const boundOrigin = this.session(agentId).tabs.get(targetId)
    return typeof boundOrigin === 'string' && sameOrigin(url) === boundOrigin
  }

  isUrlAllowedForTarget(agentId, targetId, url) {
    return this.isUrlAllowed(agentId, url) || this.isTabGranted(agentId, targetId, url)
  }

  isUrlAllowedForAnySession(targetId, url) {
    const origin = sameOrigin(url)
    if (!origin) return false
    if (this.baseline.has(origin)) return true
    for (const session of this.sessions.values()) {
      if (session.origins.has(origin) || session.tabs.get(targetId) === origin) return true
    }
    return false
  }

  grantOrigins(agentId, origins) {
    const session = this.session(agentId)
    const added = []
    for (const origin of origins) {
      if (this.baseline.has(origin) || session.origins.has(origin)) continue
      session.origins.add(origin)
      added.push(origin)
    }
    return added
  }

  grantTabs(agentId, grants) {
    const session = this.session(agentId)
    const added = []
    for (const grant of grants) {
      const targetId = String(grant.targetId)
      const origin = normalizeOrigin(grant.origin)
      if (session.tabs.get(targetId) === origin) continue
      session.tabs.set(targetId, origin)
      added.push(targetId)
    }
    return added
  }

  revoke(agentId, { origins = [], tabs = [], all = false } = {}) {
    const session = this.session(agentId)
    const removed = { origins: [], tabs: [] }
    const protectedBaseline = []
    if (all) {
      removed.origins = Array.from(session.origins).sort()
      removed.tabs = Array.from(session.tabs).sort()
      session.origins.clear()
      session.tabs.clear()
    } else {
      for (const raw of origins) {
        const origin = normalizeOrigin(raw)
        if (session.origins.delete(origin)) removed.origins.push(origin)
        else if (this.baseline.has(origin)) protectedBaseline.push(origin)
      }
      for (const id of tabs) {
        if (session.tabs.delete(id)) removed.tabs.push(id)
      }
      removed.origins.sort()
      removed.tabs.sort()
    }
    return { removed, protectedBaseline: protectedBaseline.sort() }
  }

  status(agentId) {
    return {
      baseline_origins: Array.from(this.baseline).sort(),
      session_origins: this.sessionOrigins(agentId),
      effective_origins: this.effectiveOrigins(agentId),
      granted_tab_ids: this.grantedTabs(agentId),
    }
  }
}
