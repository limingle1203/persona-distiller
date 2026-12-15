/**
 * runtime/session-catalog.js — 会话索引与缓存（Host 装配层）。
 * 只读枚举会话目录，并按「目录 + mtime + 大小」命中磁盘缓存，避免每次全量解压。
 * 纯解析逻辑在 core/session.js。
 */
import fs from 'node:fs'
import path from 'node:path'
import { decodeZstdFrames, parseSessionText, SESSION_FILE, SAFE_ID } from '../core/session.js'
import { clipChars, cleanOneLine, httpError, isObject } from '../core/utils.js'

const SESSION_CACHE_VERSION = 2

export function discoverSessionFiles(sessionsRoot) {
  let wsDirs = []
  try {
    wsDirs = fs.readdirSync(sessionsRoot, { withFileTypes: true })
  } catch {
    return []
  }
  const out = []
  for (const ws of wsDirs) {
    if (!ws.isDirectory()) continue
    const wsPath = path.join(sessionsRoot, ws.name)
    let entries = []
    try {
      entries = fs.readdirSync(wsPath, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      // advisor-* 是插件子代理会话，不进入用户会话列表，直接跳过解压。
      if (entry.name.startsWith('advisor-')) continue
      const file = path.join(wsPath, entry.name, SESSION_FILE)
      let stat
      try {
        stat = fs.statSync(file)
      } catch {
        continue
      }
      if (!stat.isFile() || stat.size <= 0) continue
      out.push({
        sessionId: entry.name,
        workspaceDir: ws.name,
        file,
        mtimeMs: stat.mtimeMs,
        sizeBytes: stat.size,
      })
    }
  }
  return out
}

export function buildMeta(fileInfo, parsed, error) {
  const { header = {}, title = '', messages = [], toolSeqs = [] } = parsed || {}
  let userCount = 0
  let assistantCount = 0
  for (const m of messages) {
    if (m.role === 'user') userCount += 1
    else assistantCount += 1
  }
  const last = [...messages].reverse().find((m) => m.role === 'assistant') || messages[messages.length - 1]
  const firstUser = messages.find((m) => m.role === 'user')
  const cwd = typeof header.cwd === 'string' ? header.cwd : ''
  return {
    sessionId: fileInfo.sessionId,
    workspaceDir: fileInfo.workspaceDir,
    workspacePath: cwd || fileInfo.workspaceDir,
    workspaceName: cwd ? path.basename(cwd) : fileInfo.workspaceDir,
    title: title || (firstUser ? clipChars(cleanOneLine(firstUser.text), 24) : fileInfo.sessionId.slice(0, 18)),
    createdAt: header.createdAt || fileInfo.mtimeMs,
    updatedAt: fileInfo.mtimeMs,
    sizeBytes: fileInfo.sizeBytes,
    messageCount: userCount + assistantCount,
    userCount,
    assistantCount,
    toolCallCount: Array.isArray(toolSeqs) ? toolSeqs.length : 0,
    preview: last ? clipChars(cleanOneLine(last.text), 80) : '',
    readable: !error,
    ...(error ? { error } : {}),
    isSubagent:
      header.origin === 'subagent' ||
      (typeof header.delegationDepth === 'number' && header.delegationDepth > 0) ||
      fileInfo.sessionId.startsWith('advisor-'),
  }
}

/** 会话索引缓存：按会话目录 + mtime + 大小命中，避免每次刷新都全量解压。 */
export class SessionCatalog {
  constructor({ sessionsRoot, cacheFile }) {
    this.sessionsRoot = sessionsRoot
    this.cacheFile = cacheFile
    this.cache = new Map()
    this.loaded = false
  }

  loadDiskCache() {
    if (this.loaded) return
    this.loaded = true
    try {
      const parsed = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8'))
      if (isObject(parsed) && parsed.version === SESSION_CACHE_VERSION && isObject(parsed.entries)) {
        for (const [key, value] of Object.entries(parsed.entries)) {
          if (isObject(value) && isObject(value.meta)) this.cache.set(key, value)
        }
      }
    } catch {
      /* 缓存不存在或损坏时忽略 */
    }
  }

  persistDiskCache() {
    try {
      fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true })
      const entries = {}
      for (const [key, value] of this.cache) entries[key] = value
      const tmp = `${this.cacheFile}.tmp-${process.pid}`
      fs.writeFileSync(tmp, JSON.stringify({ version: SESSION_CACHE_VERSION, entries }), 'utf8')
      fs.renameSync(tmp, this.cacheFile)
    } catch {
      /* 缓存写失败不影响主流程 */
    }
  }

  pending() {
    const files = discoverSessionFiles(this.sessionsRoot)
    this.loadDiskCache()
    let dirty = false
    const metas = []
    const seen = new Set()
    for (const info of files) {
      const key = `${info.workspaceDir}/${info.sessionId}`
      seen.add(key)
      const cached = this.cache.get(key)
      if (
        cached &&
        cached.mtimeMs === info.mtimeMs &&
        cached.sizeBytes === info.sizeBytes &&
        isObject(cached.meta)
      ) {
        metas.push(cached.meta)
        continue
      }
      let parsed
      let error
      try {
        const raw = fs.readFileSync(info.file)
        parsed = parseSessionText(decodeZstdFrames(raw))
      } catch (err) {
        error = err instanceof Error ? err.message : String(err)
      }
      const meta = buildMeta(info, parsed, error)
      this.cache.set(key, { mtimeMs: info.mtimeMs, sizeBytes: info.sizeBytes, meta })
      metas.push(meta)
      dirty = true
    }
    for (const key of [...this.cache.keys()]) {
      if (!seen.has(key)) {
        this.cache.delete(key)
        dirty = true
      }
    }
    if (dirty) this.persistDiskCache()
    return { all: metas, byId: new Map(metas.map((m) => [m.sessionId, { meta: m, file: files.find((f) => f.sessionId === m.sessionId && f.workspaceDir === m.workspaceDir) }])) }
  }

  list() {
    const { all } = this.pending()
    return all
      .filter((meta) => !meta.isSubagent)
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }

  find(sessionId) {
    if (typeof sessionId !== 'string' || !SAFE_ID.test(sessionId)) {
      throw httpError(400, 'BAD_SESSION_ID', '会话 ID 不合法')
    }
    const { byId } = this.pending()
    const hit = byId.get(sessionId)
    if (!hit || hit.meta.isSubagent) throw httpError(404, 'SESSION_NOT_FOUND', '会话不存在或不可读取')
    return hit
  }

  /** 读取并解析一个会话；返回 meta 与完整消息数组。 */
  read(sessionId) {
    const hit = this.find(sessionId)
    const info = hit.file
    if (!info || typeof info.file !== 'string') throw httpError(404, 'SESSION_NOT_FOUND', '会话不存在或不可读取')
    let raw
    try {
      raw = fs.readFileSync(info.file)
    } catch {
      throw httpError(422, 'SESSION_UNREADABLE', '会话文件读取失败')
    }
    let parsed
    try {
      parsed = parseSessionText(decodeZstdFrames(raw))
    } catch {
      throw httpError(422, 'SESSION_UNREADABLE', '会话文件解析失败')
    }
    const meta = buildMeta(info, parsed)
    return { meta, messages: parsed.messages, title: meta.title, toolSeqs: parsed.toolSeqs }
  }

  /** 一次枚举 + 缓存命中的索引快照，供列表请求复用，避免每个会话重复扫描会话目录。 */
  snapshot() {
    return this.pending()
  }
}


/* ------------------------------------------------------------------ */
/* LLM 蒸馏                                                             */
/* ------------------------------------------------------------------ */
