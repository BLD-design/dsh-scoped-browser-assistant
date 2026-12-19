import fs from 'node:fs/promises'
import path from 'node:path'
import { AssistantError } from './errors.js'

function normalizedForCompare(value) {
  return process.platform === 'win32' ? value.toLowerCase() : value
}

function stripLongPathPrefix(value) {
  if (value.startsWith('\\\\?\\UNC\\')) return `\\\\${value.slice(8)}`
  if (value.startsWith('\\\\?\\')) return value.slice(4)
  return value
}

export function normalizeWriteRoots(values, fallback = []) {
  const source = Array.isArray(values) && values.length > 0 ? values : fallback
  const roots = []
  for (const value of Array.isArray(source) ? source : []) {
    if (typeof value !== 'string' || value.trim() === '' || !path.isAbsolute(value)) continue
    const resolved = path.resolve(value)
    if (resolved === path.parse(resolved).root) continue
    if (!roots.some(root => normalizedForCompare(root) === normalizedForCompare(resolved))) roots.push(resolved)
  }
  return roots
}

export function isPathInsideRoot(root, target) {
  const relative = path.relative(normalizedForCompare(path.resolve(root)), normalizedForCompare(path.resolve(target)))
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

async function canonicalPathWithMissingTail(target) {
  let current = path.resolve(target)
  const tail = []
  for (;;) {
    try {
      const real = stripLongPathPrefix(await fs.realpath(current))
      return tail.length > 0 ? path.join(real, ...tail) : real
    } catch (error) {
      if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error
      const parent = path.dirname(current)
      if (parent === current) return path.resolve(target)
      tail.unshift(path.basename(current))
      current = parent
    }
  }
}

/**
 * Resolve a user/model-supplied output path and enforce the configured write
 * allowlist. Both the lexical path and the nearest existing ancestor are
 * checked (realpath), so symlinks cannot redirect a permitted path outside.
 * This is a guardrail, not an OS sandbox.
 */
export async function assertWritePath(rawPath, roots, { argument = 'path' } = {}) {
  if (typeof rawPath !== 'string' || rawPath.trim() === '') {
    throw new AssistantError('INVALID_ARGUMENT', `${argument} 必须是非空字符串。`, { argument })
  }
  if (!path.isAbsolute(rawPath)) {
    throw new AssistantError('INVALID_ARGUMENT', `${argument} 必须是绝对路径。`, { argument })
  }
  const resolved = path.resolve(rawPath.trim())
  if (resolved === path.parse(resolved).root) {
    throw new AssistantError('INVALID_ARGUMENT', `${argument} 不能是磁盘根目录。`, { argument })
  }
  if (!Array.isArray(roots) || roots.length === 0) {
    throw new AssistantError('WRITE_PATH_FORBIDDEN', `${argument} 被拒绝：没有配置 allowedWriteRoots。`, { argument })
  }
  let canonicalTarget
  const canonicalRoots = []
  try {
    canonicalTarget = await canonicalPathWithMissingTail(resolved)
    for (const root of roots) canonicalRoots.push(await canonicalPathWithMissingTail(root))
  } catch (error) {
    throw new AssistantError('WRITE_PATH_FORBIDDEN', `${argument} 无法解析为允许的本地路径：${String(error?.message || error).slice(0, 160)}`, { argument })
  }
  if (!canonicalRoots.some(root => isPathInsideRoot(root, canonicalTarget))) {
    throw new AssistantError('WRITE_PATH_FORBIDDEN', `${argument} 不在允许的写入目录内；请在插件配置 allowedWriteRoots 中加入工作目录，或改用允许目录下的路径。`, {
      argument,
      path: resolved,
      allowed_roots: roots,
    })
  }
  return resolved
}
