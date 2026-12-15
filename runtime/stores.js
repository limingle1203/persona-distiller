/**
 * 持久化存储：档案状态（StateStore）与会话过滤判定缓存（FilterCache）。
 *
 * 均采用「临时文件 + rename」原子写，StateStore 额外保留 .bak 备份并在损坏时兜底恢复。
 */
import fs from 'node:fs'
import path from 'node:path'
import { FILTER_VERSION, normalizeFilterOptions } from '../core/filter.js'
import { normalizeOwnerCardOptions } from '../core/owner-card.js'
import { CAPS } from '../core/analyze.js'
import { isObject, sanitizeText, clamp, round2 } from '../core/utils.js'
import { SAFE_ID } from '../core/session.js'
import { DEFAULTS } from '../core/defaults.js'

function normalizeState(raw, config) {
  const baseSettings = {
    maxInputChars: Number(config.maxInputChars) || DEFAULTS.maxInputChars,
    useLlm: config.useLlm !== false,
    maxProfiles: Number(config.maxProfiles) || DEFAULTS.maxProfiles,
    ...normalizeFilterOptions(config),
    ...normalizeOwnerCardOptions(config),
    filterVersion: FILTER_VERSION,
  }
  const out = { version: 1, profiles: [], bindings: {}, settings: baseSettings, updatedAt: Date.now() }
  if (!isObject(raw)) return out
  if (Array.isArray(raw.profiles)) {
    for (const item of raw.profiles) {
      if (!isObject(item) || typeof item.id !== 'string' || !item.id) continue
      const personality = sanitizeText(item.personality, CAPS.personality)
      const persona = sanitizeText(item.persona, CAPS.persona)
      const tone = sanitizeText(item.tone, CAPS.tone)
      if (!personality && !persona && !tone) continue
      const rawConf = Number(item.confidence)
      out.profiles.push({
        id: item.id,
        name: sanitizeText(item.name, CAPS.name) || '未命名人设',
        personality,
        persona,
        tone,
        evidence: Array.isArray(item.evidence)
          ? item.evidence.filter((x) => typeof x === 'string').map((x) => sanitizeText(x, CAPS.evidence)).filter(Boolean).slice(0, 5)
          : [],
        confidence: Number.isFinite(rawConf) ? round2(clamp(rawConf, 0, 1)) : 0.5,
        source: isObject(item.source) ? item.source : {},
        createdAt: Number(item.createdAt) || Date.now(),
        updatedAt: Number(item.updatedAt) || Number(item.createdAt) || Date.now(),
      })
    }
  }
  if (isObject(raw.bindings)) {
    for (const [sessionId, binding] of Object.entries(raw.bindings)) {
      if (!SAFE_ID.test(sessionId) || !isObject(binding) || typeof binding.profileId !== 'string') continue
      out.bindings[sessionId] = {
        profileId: binding.profileId,
        enabled: binding.enabled !== false,
        appliedAt: Number(binding.appliedAt) || Date.now(),
      }
    }
  }
  if (isObject(raw.settings)) {
    const maxInputChars = Number(raw.settings.maxInputChars)
    if (Number.isFinite(maxInputChars)) out.settings.maxInputChars = clamp(Math.round(maxInputChars), 2000, 40000)
    if (typeof raw.settings.useLlm === 'boolean') out.settings.useLlm = raw.settings.useLlm
    const maxProfiles = Number(raw.settings.maxProfiles)
    if (Number.isFinite(maxProfiles)) out.settings.maxProfiles = clamp(Math.round(maxProfiles), 1, 200)
    Object.assign(
      out.settings,
      normalizeFilterOptions({ ...out.settings, ...raw.settings }),
      normalizeOwnerCardOptions({ ...out.settings, ...raw.settings }),
      { filterVersion: FILTER_VERSION },
    )
  }
  return out
}

export class StateStore {
  constructor(file, config) {
    this.file = file
    this.config = config
    this.state = normalizeState(null, config)
  }

  load() {
    let raw
    let firstError = false
    try {
      raw = JSON.parse(fs.readFileSync(this.file, 'utf8'))
    } catch {
      firstError = fs.existsSync(this.file)
      if (firstError) {
        try {
          fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`)
        } catch {
          /* 改名失败忽略 */
        }
      }
      try {
        raw = JSON.parse(fs.readFileSync(`${this.file}.bak`, 'utf8'))
      } catch {
        raw = null
      }
    }
    this.state = normalizeState(raw, this.config)
    return this
  }

  save() {
    this.state.updatedAt = Date.now()
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp-${process.pid}`
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8')
    try {
      if (fs.existsSync(this.file)) fs.copyFileSync(this.file, `${this.file}.bak`)
    } catch {
      /* 备份失败不影响主写 */
    }
    fs.renameSync(tmp, this.file)
  }
}

const FILTER_CACHE_VERSION = 1

export class FilterCache {
  constructor(file) {
    this.file = file
    this.entries = {}
    this.overrides = {}
    this.loaded = false
    this.dirty = false
  }

  load() {
    if (this.loaded) return
    this.loaded = true
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      if (isObject(parsed) && parsed.version === FILTER_CACHE_VERSION) {
        if (isObject(parsed.entries)) {
          for (const [sid, entry] of Object.entries(parsed.entries)) {
            if (!SAFE_ID.test(sid) || !isObject(entry) || !isObject(entry.record)) continue
            this.entries[sid] = entry
          }
        }
        if (isObject(parsed.overrides)) {
          for (const [sid, value] of Object.entries(parsed.overrides)) {
            if (SAFE_ID.test(sid) && (value === 'chat' || value === 'task')) this.overrides[sid] = value
          }
        }
      }
    } catch {
      /* 缓存不存在或损坏时按空缓存处理 */
    }
  }

  persistIfDirty() {
    if (!this.dirty) return
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      const tmp = `${this.file}.tmp-${process.pid}`
      const payload = { version: FILTER_CACHE_VERSION, filterVersion: FILTER_VERSION, entries: this.entries, overrides: this.overrides }
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8')
      fs.renameSync(tmp, this.file)
      this.dirty = false
    } catch {
      /* 缓存写失败不影响主流程 */
    }
  }

  getBase(sessionId, fingerprint, version = FILTER_VERSION) {
    this.load()
    const entry = this.entries[sessionId]
    if (!entry || !isObject(entry.record)) return null
    if (entry.mtimeMs !== fingerprint.mtimeMs || entry.sizeBytes !== fingerprint.sizeBytes) return null
    if (entry.record.filterVersion !== version) return null
    return entry.record
  }

  setBase(sessionId, fingerprint, record) {
    this.load()
    this.entries[sessionId] = {
      mtimeMs: fingerprint.mtimeMs,
      sizeBytes: fingerprint.sizeBytes,
      record,
    }
    this.dirty = true
  }

  deleteSession(sessionId) {
    this.load()
    if (this.entries[sessionId]) {
      delete this.entries[sessionId]
      this.dirty = true
    }
  }

  getOverride(sessionId) {
    this.load()
    return this.overrides[sessionId] || 'auto'
  }

  setOverride(sessionId, value) {
    this.load()
    if (value === 'chat' || value === 'task') this.overrides[sessionId] = value
    else delete this.overrides[sessionId]
    this.dirty = true
  }
}
