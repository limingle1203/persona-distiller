/**
 * 创建人格蒸馏服务：蒸馏流水线 + 会话筛选判定 + 机主认知卡 + 档案/绑定 + HTTP 路由。
 *
 * 通过 options 注入模型服务与存储路径，供宿主入口（index.js）与自测（selftest.mjs）共用。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import {
  ARBITER_SYSTEM_PROMPT,
  FILTER_VERSION,
  applyArbitration,
  applyOverride,
  buildArbiterUserPrompt,
  buildRuleFilter,
  normalizeFilterOptions,
  segmentTurns,
  selectKeptMessages,
  summarizeFilter,
} from '../core/filter.js'
import {
  OWNER_CARD_CAPS,
  OWNER_CARD_DEFAULTS,
  OWNER_CARD_SECTION,
  OWNER_CARD_VERSION,
  OwnerCardStore,
  appendHistory,
  buildOwnerCard,
  composeOwnerCardCondition,
  composeOwnerCardPrompt,
  extractOwnerEntries,
  getUsableDims,
  hasDisallowedCardText,
  isCardStale,
  normalizeOwnerCardOptions,
  normalizeStoredCard,
  ownerCardInfluenceLine,
  ownerCardTipsHash,
  ownerCardUsable,
  parseOwnerCardJson,
  publicOwnerCard,
  restoreOwnerCardFromHistory,
  tipsForUse,
} from '../core/owner-card.js'
import { isObject, clipChars, cleanOneLine, round2, clamp, sanitizeText, httpError, sanitizeSampleStats, sanitizeCardRef } from '../core/utils.js'
import { SAFE_ID } from '../core/session.js'
import { CAPS, sampleTranscript, computeRuleStats, ruleAnalyze } from '../core/analyze.js'
import { SessionCatalog } from './session-catalog.js'
import { DEFAULTS, MAX_DISTILL_SESSIONS, MAX_OWNER_CARD_SESSIONS, OVERRIDE_VALUES, API_PREFIX, SECTION_NAME } from '../core/defaults.js'
import { StateStore, FilterCache } from './stores.js'
import { DISTILL_SYSTEM_PROMPT, buildDistillUserPrompt, parseAnalysisJson, callLlmText, resolveModelRoute, normalizeAnalysis } from './llm.js'
import { composePersonaPrompt } from '../core/prompt.js'

export function createService(options = {}) {
  const dshHome = options.dshHome || process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const sessionsRoot = options.sessionsRoot || path.join(dshHome, 'sessions')
  const storageDir = options.storageDir || path.join(dshHome, 'storages', 'dsh-persona-distiller')
  const config = { ...DEFAULTS, ...(options.config || {}) }
  fs.mkdirSync(storageDir, { recursive: true })
  const store = new StateStore(path.join(storageDir, 'state.json'), config).load()
  const catalog = new SessionCatalog({ sessionsRoot, cacheFile: path.join(storageDir, 'sessions-cache.json') })
  const filterCache = new FilterCache(path.join(storageDir, 'filter-cache.json'))
  const ownerCardStore = new OwnerCardStore(path.join(storageDir, 'owner-card.json'))
  const getLlm = options.getLlm || (() => undefined)
  const getDefaultModel = options.getDefaultModel || (() => undefined)
  const logger = options.logger || console
  const locks = new Set()

  const safeGet = (fn) => {
    try {
      return fn()
    } catch {
      return undefined
    }
  }

  function llmInfo() {
    const llm = safeGet(getLlm)
    const route = safeGet(getDefaultModel)
    const available = Boolean(llm && typeof llm.stream === 'function')
    let model = '未检测到可用模型'
    if (available && isObject(route) && route.provider && route.model) model = `${route.provider}/${route.model}`
    else if (available) model = '当前默认模型'
    return { available, model, useLlm: store.state.settings.useLlm }
  }

  const currentFilterOptions = () => normalizeFilterOptions({ ...store.state.settings, filterVersion: FILTER_VERSION })
  const currentOwnerOptions = () => normalizeOwnerCardOptions({ ...store.state.settings })

  function ownerCardStatus({ computeDelta = false } = {}) {
    const opts = currentOwnerOptions()
    const rawCard = ownerCardStore.get()
    const enabled = opts.ownerCardEnabled !== false
    const now = Date.now()
    const card = enabled ? rawCard : null
    const usable = enabled && ownerCardUsable(card, opts, now)
    let newCount = card ? Number(card.newOwnerMessagesSinceBuild) || 0 : 0
    if (card && computeDelta) {
      try {
        newCount = countNewOwnerMessages(card, now)
      } catch {
        /* 增量统计失败时保留上次记录 */
      }
    }
    return {
      exists: Boolean(rawCard),
      enabled,
      injectionEnabled: opts.ownerCardInjection !== false,
      usable,
      stale: enabled && isCardStale(card, now),
      cardVersion: card ? card.cardVersion : 0,
      summary: card ? card.summary : '',
      channel: card ? card.channel : '',
      model: card ? card.model : '',
      updatedAt: card ? card.updatedAt : 0,
      builtAt: card ? card.builtAt : 0,
      newOwnerMessagesSinceBuild: newCount,
      refreshHint: opts.ownerCardRefreshHint,
      minConfidence: opts.ownerCardMinConfidence,
      maxChars: opts.ownerCardMaxChars,
      minOwnerMessages: opts.ownerCardMinOwnerMessages,
      fallbackReason: card ? card.fallbackReason || '' : '',
      activeDimCount: card ? card.dimensions.filter((d) => d.status === 'active' && d.value).length : 0,
      highConfDimCount: card ? getUsableDims(card, opts, now).length : 0,
      tips: card
        ? (opts.ownerCardInjection !== false ? tipsForUse(card, opts, now).slice(0, 4) : [])
        : [],
    }
  }

  function ownerCardPayload() {
    const opts = currentOwnerOptions()
    const enabled = opts.ownerCardEnabled !== false
    const card = enabled ? ownerCardStore.get() : null
    return {
      ok: true,
      ...ownerCardStatus({ computeDelta: enabled }),
      card: publicOwnerCard(card, { includeEvidence: true }),
    }
  }

  function statePayload() {
    const profiles = [...store.state.profiles].sort((a, b) => b.updatedAt - a.updatedAt)
    return {
      ok: true,
      profiles,
      bindings: store.state.bindings,
      settings: store.state.settings,
      llm: llmInfo(),
      sectionName: SECTION_NAME,
      ownerSectionName: OWNER_CARD_SECTION,
      ownerCard: ownerCardStatus(),
      filterVersion: FILTER_VERSION,
      ownerCardVersion: OWNER_CARD_VERSION,
    }
  }

  /** 取会话的规则判定基础记录：优先过滤缓存；未命中则只读解析一次并写缓存。 */
  function getBaseFor(meta, fileInfo) {
    filterCache.load()
    const fp = {
      mtimeMs: Number(fileInfo?.mtimeMs ?? meta.updatedAt),
      sizeBytes: Number(fileInfo?.sizeBytes ?? meta.sizeBytes),
    }
    const cached = filterCache.getBase(meta.sessionId, fp, FILTER_VERSION)
    if (cached) return { base: cached, data: null }
    const opts = currentFilterOptions()
    let base
    let data = null
    if (meta.readable === false) {
      base = buildRuleFilter({ sessionId: meta.sessionId, title: meta.title, messages: [], toolSeqs: [], options: opts })
      base.label = 'insufficient'
      base.baseLabel = 'insufficient'
      base.sufficient = false
      base.reasons = ['会话文件不可读，无法参与蒸馏']
      base.segments = []
      base.needsArbitration = false
    } else {
      data = catalog.read(meta.sessionId)
      base = buildRuleFilter({
        sessionId: meta.sessionId,
        title: data.title,
        messages: data.messages,
        toolSeqs: data.toolSeqs || [],
        options: opts,
      })
    }
    filterCache.setBase(meta.sessionId, fp, base)
    return { base, data }
  }

  function listSessions({ workspace, query, filter } = {}) {
    const snap = catalog.snapshot()
    const all = snap.all.filter((meta) => !meta.isSubagent).sort((a, b) => b.updatedAt - a.updatedAt)
    filterCache.load()
    const opts = currentFilterOptions()
    const sessionsAll = all.map((meta) => {
      let effective
      try {
        const fileInfo = snap.byId.get(meta.sessionId)?.file
        const { base } = getBaseFor(meta, fileInfo)
        effective = applyOverride(base, filterCache.getOverride(meta.sessionId), opts)
      } catch (err) {
        const failed = buildRuleFilter({ sessionId: meta.sessionId, title: meta.title, messages: [], toolSeqs: [], options: opts })
        effective = {
          ...failed,
          label: 'insufficient',
          baseLabel: 'insufficient',
          sufficient: false,
          reasons: [`判定失败：${clipChars(err instanceof Error ? err.message : String(err), 60)}`],
          override: 'auto',
        }
      }
      const summary = summarizeFilter(effective)
      return { ...meta, ...summary, filterReason: summary.reasons.join('；') }
    })
    filterCache.persistIfDirty()

    const workspacesMap = new Map()
    for (const s of sessionsAll) {
      const bw = workspacesMap.get(s.workspaceDir) || { id: s.workspaceDir, name: s.workspaceName, path: s.workspacePath, count: 0 }
      bw.count += 1
      workspacesMap.set(s.workspaceDir, bw)
    }
    const q = String(query || '').trim().toLowerCase()
    let sessions = sessionsAll
    if (workspace && workspace !== 'all') sessions = sessions.filter((s) => s.workspaceDir === workspace)
    if (q) {
      sessions = sessions.filter((s) =>
        `${s.title} ${s.preview} ${s.workspaceName} ${s.label} ${s.reasons.join(' ')}`.toLowerCase().includes(q),
      )
    }
    const mode = typeof filter === 'string' ? filter : 'all'
    if (mode === 'usable') sessions = sessions.filter((s) => s.label === 'chat' || s.label === 'mixed')
    else if (mode === 'chat' || mode === 'mixed' || mode === 'task' || mode === 'insufficient') {
      sessions = sessions.filter((s) => s.label === mode)
    }
    return { sessions, workspaces: [...workspacesMap.values()].sort((a, b) => b.count - a.count) }
  }

  function promptForSession(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return ''
    const binding = store.state.bindings[sessionId]
    if (!binding || binding.enabled === false) return ''
    const profile = store.state.profiles.find((p) => p.id === binding.profileId)
    if (!profile) return ''
    return composePersonaPrompt(profile)
  }

  function ownerCardPromptForSession(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return ''
    const opts = currentOwnerOptions()
    if (opts.ownerCardEnabled === false || opts.ownerCardInjection === false) return ''
    const binding = store.state.bindings[sessionId]
    if (!binding || binding.enabled === false) return ''
    const profile = store.state.profiles.find((p) => p.id === binding.profileId)
    if (!profile) return ''
    const card = ownerCardStore.get()
    if (!card) return ''
    return composeOwnerCardPrompt(card, opts, Date.now())
  }

  function composedPromptForSession(sessionId) {
    const parts = [promptForSession(sessionId), ownerCardPromptForSession(sessionId)].filter(Boolean)
    return parts.join('\n\n')
  }

  function normalizeCardSessionIds(sessionIds) {
    if (!Array.isArray(sessionIds)) throw httpError(400, 'BAD_INPUT', 'sessionIds 必须是数组')
    const ids = []
    for (const item of sessionIds) {
      const sid = String(item ?? '').trim()
      if (!sid) continue
      if (!SAFE_ID.test(sid)) throw httpError(400, 'BAD_SESSION_ID', '会话 ID 不合法')
      if (!ids.includes(sid)) ids.push(sid)
    }
    if (ids.length === 0) throw httpError(400, 'NO_SESSION', '请至少选择一个会话')
    if (ids.length > MAX_OWNER_CARD_SESSIONS) {
      throw httpError(400, 'TOO_MANY_SESSIONS', `单次建卡最多选择 ${MAX_OWNER_CARD_SESSIONS} 个会话`)
    }
    return ids
  }

  function collectOwnerEntriesFor(ids) {
    const opts = currentFilterOptions()
    const entries = []
    const sessions = []
    let segments = 0
    let keptMessages = 0
    for (const sid of ids) {
      const hit = catalog.find(sid)
      const { base, data } = getBaseFor(hit.meta, hit.file)
      const effective = applyOverride(base, filterCache.getOverride(sid), opts)
      let kept = []
      if (effective.label !== 'task' && effective.keptMessageCount > 0) {
        const decoded = data || catalog.read(sid)
        kept = selectKeptMessages(effective, decoded.messages)
      }
      const extracted = extractOwnerEntries(kept, { sessionId: sid, title: hit.meta.title })
      if (extracted.entries.length > 0) entries.push(...extracted.entries)
      keptMessages += kept.length
      segments += (effective.segments || []).filter((seg) => seg.kept).length
      sessions.push({
        sessionId: sid,
        title: hit.meta.title,
        label: effective.label,
        keptMessageCount: effective.keptMessageCount,
        keptUserTurns: effective.keptUserTurns,
        ownerMessages: extracted.entries.length,
        skippedSensitive: extracted.skippedSensitive,
        piiRedacted: extracted.piiRedacted,
        override: effective.override || 'auto',
      })
    }
    entries.sort((a, b) => a.time - b.time || a.seq - b.seq)
    filterCache.persistIfDirty()
    return { entries, sessions, segments, keptMessages }
  }

  function countNewOwnerMessages(card, now = Date.now()) {
    if (!card || !Array.isArray(card.sources?.sessionIds) || card.sources.sessionIds.length === 0) return 0
    const builtAt = Number(card.builtAt) || 0
    if (!builtAt) return 0
    const snap = catalog.snapshot()
    const opts = currentFilterOptions()
    let count = 0
    for (const sid of card.sources.sessionIds) {
      const hit = snap.byId.get(sid)
      if (!hit || !hit.meta || hit.meta.updatedAt <= builtAt) continue
      try {
        const { base, data } = getBaseFor(hit.meta, hit.file)
        const decoded = data || catalog.read(sid)
        const effective = applyOverride(base, filterCache.getOverride(sid), opts)
        if (effective.label === 'task') continue
        const kept = selectKeptMessages(effective, decoded.messages)
        const { entries } = extractOwnerEntries(kept, { sessionId: sid })
        count += entries.filter((e) => e.time > builtAt).length
      } catch {
        /* 单会话统计失败忽略 */
      }
    }
    filterCache.persistIfDirty()
    return count
  }

  async function buildOwnerCardForRequest({ sessionIds, useLLM, reason = 'build', signal } = {}) {
    const opts = currentOwnerOptions()
    if (opts.ownerCardEnabled === false) throw httpError(403, 'OWNER_CARD_DISABLED', '机主认知卡总开关已关闭')
    let ids
    if (Array.isArray(sessionIds) && sessionIds.length > 0) ids = normalizeCardSessionIds(sessionIds)
    else {
      ids = listSessions({ filter: 'usable' })
        .sessions.filter((s) => s.readable)
        .slice(0, MAX_OWNER_CARD_SESSIONS)
        .map((s) => s.sessionId)
    }
    if (ids.length === 0) throw httpError(400, 'NO_SESSION', '没有可用于建卡的日常会话')
    const collected = collectOwnerEntriesFor(ids)
    const ownerMessages = collected.entries.length
    if (ownerMessages < opts.ownerCardMinOwnerMessages) {
      const err = httpError(
        422,
        'OWNER_INSUFFICIENT',
        `机主可用闲聊消息不足：当前 ${ownerMessages} 条（至少需要 ${opts.ownerCardMinOwnerMessages} 条）。请多选以聊天为主的会话，或先人工纳入。`,
      )
      err.details = {
        ownerMessages,
        requiredMessages: opts.ownerCardMinOwnerMessages,
        keptMessages: collected.keptMessages,
        sessions: collected.sessions,
        filterVersion: FILTER_VERSION,
      }
      throw err
    }
    const wantLlm = useLLM !== false && store.state.settings.useLlm !== false
    const llm = safeGet(getLlm)
    let route
    if (wantLlm && llm && typeof llm.stream === 'function') route = await resolveModelRoute(llm, getDefaultModel)
    const previous = ownerCardStore.get()
    const timeoutMs = opts.ownerCardLlmTimeoutMs
    let callModel
    if (route) {
      callModel = async ({ system, userText }) => {
        const raw = await callLlmText({ llm, route, system, userText, timeoutMs, signal, maxTokens: 3000 })
        try {
          return parseOwnerCardJson(raw)
        } catch (err) {
          if (!/JSON|Unexpected|Expected|没有返回文本|不是/.test(String(err?.message || ''))) throw err
          const rawAgain = await callLlmText({
            llm,
            route,
            system,
            userText: `${userText}\n\n注意：上一次输出无法解析为合法 JSON。本次只输出一个 JSON 对象，不要代码围栏，不要任何其他文字。`,
            timeoutMs,
            signal,
            maxTokens: 3000,
          })
          return parseOwnerCardJson(rawAgain)
        }
      }
    }
    const fallbackReason =
      useLLM === false ? '未启用 LLM 分析' : !wantLlm ? '模型分析已在设置中关闭' : !route ? '未解析到可用模型' : ''
    const now = Date.now()
    const card = await buildOwnerCard({
      entries: collected.entries,
      previous,
      callModel,
      opts,
      now,
      model: route ? `${route.provider}/${route.model}` : '',
      sources: {
        sessionIds: ids,
        ownerMessages,
        ownerUserTurns: collected.sessions.reduce((n, s) => n + (s.keptUserTurns || 0), 0),
        segments: collected.segments,
        filterVersion: FILTER_VERSION,
      },
      fallbackReason,
      reason,
    })
    const stored = normalizeStoredCard(card) || card
    ownerCardStore.set(stored)
    return {
      card: stored,
      sessions: collected.sessions,
      skippedSensitive: collected.sessions.reduce((n, s) => n + (s.skippedSensitive || 0), 0),
      piiRedacted: collected.sessions.reduce((n, s) => n + (s.piiRedacted || 0), 0),
    }
  }

  function patchOwnerCard(patch = {}) {
    const opts = currentOwnerOptions()
    if (opts.ownerCardEnabled === false) throw httpError(403, 'OWNER_CARD_DISABLED', '机主认知卡总开关已关闭')
    const current = ownerCardStore.get()
    if (!current) throw httpError(404, 'OWNER_CARD_NOT_FOUND', '尚未建立机主认知卡')
    const card = JSON.parse(JSON.stringify(current))
    if (!isObject(patch)) throw httpError(400, 'BAD_INPUT', '请求体必须是对象')
    if (patch.summary !== undefined) {
      const summary = sanitizeText(String(patch.summary ?? ''), OWNER_CARD_CAPS.summary).replace(/\s+/g, ' ').trim()
      if (summary && hasDisallowedCardText(summary)) {
        throw httpError(400, 'CARD_VALUE_BLOCKED', '摘要包含禁用表述或敏感信息，未保存')
      }
      card.summary = summary
      card.summaryEditedBy = 'user'
    }
    if (Array.isArray(patch.dimensions)) {
      for (const item of patch.dimensions) {
        if (!isObject(item)) continue
        const id = String(item.id || '').toUpperCase()
        const dim = card.dimensions.find((d) => d.id === id)
        if (!dim) continue
        if (typeof item.value === 'string' || item.value === null) {
          const rawValue = item.value == null ? '' : sanitizeText(item.value, 160).replace(/\s+/g, ' ').trim()
          if (rawValue && hasDisallowedCardText(rawValue)) {
            throw httpError(400, 'CARD_VALUE_BLOCKED', '该维度包含禁用表述或敏感信息，未保存')
          }
          if (rawValue) {
            dim.value = clipChars(rawValue, OWNER_CARD_CAPS.value)
            dim.status = 'active'
            dim.editedBy = 'user'
            dim.confidence = Math.max(0.6, Number(dim.confidence) || 0)
            delete dim.rejectReason
            delete dim.prevValue
            delete dim.prevConfidence
            delete dim.prevEvidence
            if (!Array.isArray(dim.evidence)) dim.evidence = []
          } else {
            dim.value = null
            dim.confidence = 0
            dim.status = 'insufficient'
            dim.evidence = []
          }
        }
        if (item.status === 'rejected') {
          if (dim.status === 'active' && dim.value) {
            dim.prevValue = dim.value
            dim.prevConfidence = Number(dim.confidence) || 0
            dim.prevEvidence = Array.isArray(dim.evidence) ? dim.evidence : []
          }
          dim.status = 'rejected'
          dim.value = null
          dim.confidence = 0
          dim.evidence = []
          dim.locked = false
          dim.rejectReason = '机主驳回'
          dim.editedBy = 'user'
        } else if (item.status === 'active' && dim.status === 'rejected') {
          if (!dim.value && dim.prevValue) {
            dim.value = dim.prevValue
            dim.confidence = Math.max(Number(dim.prevConfidence) || 0.6, 0.6)
            dim.evidence = Array.isArray(dim.prevEvidence) ? dim.prevEvidence : []
          }
          dim.status = dim.value ? 'active' : 'insufficient'
          if (dim.status === 'insufficient') dim.confidence = 0
          delete dim.rejectReason
          delete dim.prevValue
          delete dim.prevConfidence
          delete dim.prevEvidence
          dim.editedBy = 'user'
        }
        if (typeof item.locked === 'boolean') {
          if (item.locked && dim.status === 'active' && dim.value) {
            dim.locked = true
            dim.editedBy = 'user'
            dim.confidence = 0.95
            delete dim.rejectReason
          } else if (!item.locked) {
            dim.locked = false
          }
        }
      }
    }
    if (Array.isArray(patch.tips)) {
      card.tips = patch.tips
        .filter((t) => typeof t === 'string')
        .map((t) => clipChars(sanitizeText(t, 80).replace(/\s+/g, ' ').trim(), OWNER_CARD_CAPS.tip))
        .filter(Boolean)
        .slice(0, 6)
      card.tipsEditedBy = 'user'
    }
    card.cardVersion = (Number(current.cardVersion) || 0) + 1
    card.updatedAt = Date.now()
    card.newOwnerMessagesSinceBuild = 0
    card.history = appendHistory(current, 'edit')
    const normalized = normalizeStoredCard(card)
    if (!normalized) throw httpError(500, 'INTERNAL', '认知卡整理失败')
    ownerCardStore.set(normalized)
    return normalized
  }

  function patchOwnerCardSettings(patch = {}) {
    if (!isObject(patch)) throw httpError(400, 'BAD_INPUT', '请求体必须是对象')
    const next = { ...store.state.settings }
    for (const key of Object.keys(OWNER_CARD_DEFAULTS)) {
      if (patch[key] !== undefined) next[key] = patch[key]
    }
    Object.assign(store.state.settings, normalizeOwnerCardOptions(next))
    store.save()
    return ownerCardStatus()
  }

  function deleteOwnerCard() {
    const had = Boolean(ownerCardStore.get())
    ownerCardStore.clear()
    return { ok: true, deleted: had }
  }

  function restoreOwnerCard(cardVersion) {
    const opts = currentOwnerOptions()
    if (opts.ownerCardEnabled === false) throw httpError(403, 'OWNER_CARD_DISABLED', '机主认知卡总开关已关闭')
    const current = ownerCardStore.get()
    if (!current) throw httpError(404, 'OWNER_CARD_NOT_FOUND', '尚未建立机主认知卡')
    const restored = restoreOwnerCardFromHistory(current, cardVersion)
    if (!restored) throw httpError(404, 'SNAPSHOT_NOT_FOUND', '历史版本不存在')
    const normalized = normalizeStoredCard(restored)
    if (!normalized) throw httpError(500, 'INTERNAL', '历史版本整理失败')
    ownerCardStore.set(normalized)
    return normalized
  }

  function uniqueSessionIds(sessionIds) {
    if (!Array.isArray(sessionIds)) throw httpError(400, 'BAD_INPUT', 'sessionIds 必须是数组')
    const ids = []
    for (const item of sessionIds) {
      const sid = String(item ?? '').trim()
      if (!sid) continue
      if (!SAFE_ID.test(sid)) throw httpError(400, 'BAD_SESSION_ID', '会话 ID 不合法')
      if (!ids.includes(sid)) ids.push(sid)
    }
    if (ids.length === 0) throw httpError(400, 'NO_SESSION', '请至少选择一个会话')
    if (ids.length > MAX_DISTILL_SESSIONS) throw httpError(400, 'TOO_MANY_SESSIONS', `单次最多蒸馏 ${MAX_DISTILL_SESSIONS} 个会话`)
    return ids
  }

  /** 按各会话保留闲聊条数分配字符预算；多会话时单会话上限 40%（注入式水位分配）。 */
  function allocateBudgets(counts, totalBudget, capRatio = 0.4) {
    const n = counts.length
    if (n === 0) return []
    if (n === 1) return [Math.max(500, totalBudget)]
    const caps = counts.map(() => Math.floor(totalBudget * capRatio))
    const budgets = counts.map(() => 0)
    const active = new Set(counts.map((_, i) => i))
    let remaining = totalBudget
    let guard = 0
    while (remaining > 0 && active.size > 0 && guard < 24) {
      guard += 1
      const activeIds = [...active]
      const totalCount = activeIds.reduce((sum, i) => sum + Math.max(1, counts[i]), 0)
      let distributed = 0
      for (const i of activeIds) {
        const share = Math.floor((remaining * Math.max(1, counts[i])) / totalCount)
        const add = Math.min(share, caps[i] - budgets[i])
        if (add > 0) {
          budgets[i] += add
          distributed += add
        }
      }
      if (distributed === 0) break
      remaining -= distributed
      for (const i of activeIds) if (budgets[i] >= caps[i]) active.delete(i)
    }
    if (remaining > 0) {
      const each = Math.floor(remaining / n)
      for (let i = 0; i < n; i += 1) budgets[i] += each
    }
    return budgets.map((b) => Math.max(300, b))
  }

  async function arbitrateSession({ data, base, llm, route, timeoutMs, signal }) {
    const turns = segmentTurns(data.messages, data.toolSeqs || [])
    const prompt = buildArbiterUserPrompt({ title: data.title, turns, record: base })
    const tryOnce = async (suffix) => {
      const raw = await callLlmText({
        llm,
        route,
        system: ARBITER_SYSTEM_PROMPT,
        userText: `${prompt}${suffix}`,
        timeoutMs: Math.min(Number(timeoutMs) || 15000, 15000),
        signal,
      })
      const obj = parseAnalysisJson(raw)
      const label = typeof obj.label === 'string' ? obj.label.trim().toLowerCase() : ''
      if (!['chat', 'task', 'mixed'].includes(label)) throw new Error('分类结果 label 不合法')
      return {
        label,
        confidence: Number.isFinite(Number(obj.confidence)) ? Number(obj.confidence) : 0.6,
        reason: typeof obj.reason === 'string' ? obj.reason : '',
      }
    }
    try {
      return await tryOnce('')
    } catch (err) {
      if (!/JSON|Unexpected|Expected|分类结果|没有返回文本/.test(String(err?.message || ''))) throw err
      return await tryOnce('\n\n注意：上一次输出无法解析。本次只输出一个 JSON 对象，例如 {"label":"mixed","confidence":0.7,"reason":"..."}。')
    }
  }

  /** 蒸馏前取生效判定：缓存命中直接用；灰区且模型可用时做一次受限仲裁并回写缓存。 */
  async function evaluateForDistill(sessionId, arb = {}) {
    const hit = catalog.find(sessionId)
    const meta = hit.meta
    const fileInfo = hit.file
    const { base, data } = getBaseFor(meta, fileInfo)
    let currentBase = base
    let decoded = data || null
    if (currentBase.needsArbitration && arb.llm && arb.route && arb.budget && arb.budget.remaining > 0) {
      arb.budget.remaining -= 1
      try {
        if (!decoded) decoded = catalog.read(sessionId)
        const arbResult = await arbitrateSession({
          data: decoded,
          base: currentBase,
          llm: arb.llm,
          route: arb.route,
          timeoutMs: Number(config.llmTimeoutMs) || DEFAULTS.llmTimeoutMs,
          signal: arb.signal,
        })
        currentBase = applyArbitration(currentBase, arbResult, currentFilterOptions())
      } catch (err) {
        currentBase = {
          ...currentBase,
          decidedBy: 'rule',
          needsArbitration: false,
          reasons: [`仲裁降级：${clipChars(err instanceof Error ? err.message : String(err), 60)}`, ...currentBase.reasons].slice(0, 5),
        }
      }
      filterCache.setBase(sessionId, { mtimeMs: fileInfo.mtimeMs, sizeBytes: fileInfo.sizeBytes }, currentBase)
    }
    const override = filterCache.getOverride(sessionId)
    return { base: currentBase, effective: applyOverride(currentBase, override, currentFilterOptions()), meta, data: decoded }
  }

  function segmentsPayload(sessionId) {
    const hit = catalog.find(sessionId)
    const meta = hit.meta
    const { base, data } = getBaseFor(meta, hit.file)
    const decoded = data || catalog.read(sessionId)
    const opts = currentFilterOptions()
    const effective = applyOverride(base, filterCache.getOverride(sessionId), opts)
    filterCache.persistIfDirty()
    const segments = (effective.segments || []).map((seg) => {
      const msgs = decoded.messages.filter((m) => m.seq >= seg.fromSeq && m.seq <= seg.toSeq)
      const picked = msgs.length <= 4 ? msgs : [msgs[0], msgs[1], msgs[msgs.length - 2], msgs[msgs.length - 1]]
      return {
        index: seg.index,
        fromSeq: seg.fromSeq,
        toSeq: seg.toSeq,
        label: seg.label,
        kept: Boolean(seg.kept),
        turnCount: seg.turnCount,
        messageCount: seg.messageCount,
        chatScore: seg.chatScore,
        taskScore: seg.taskScore,
        reasons: seg.reasons || [],
        preview: picked.map((m) => ({ role: m.role, text: clipChars(cleanOneLine(m.text), 120) })),
      }
    })
    const summary = summarizeFilter(effective)
    return {
      ok: true,
      sessionId,
      title: decoded.title,
      filter: summary,
      filterReason: summary.reasons.join('；'),
      thresholds: { minChatMessages: opts.minChatMessages, minUserTurns: opts.minUserTurns },
      segments,
    }
  }

  /** 只读工作台接口：只判定/读取当前会话一次，返回页签首屏所需数据。 */
  function workbenchPayload(sessionId) {
    const hit = catalog.find(sessionId)
    const meta = hit.meta
    const opts = currentFilterOptions()
    const ownerOpts = currentOwnerOptions()
    let summary = null
    let readable = meta.readable !== false
    let readableError = readable ? '' : String(meta.error || '会话文件不可读')
    try {
      const { base } = getBaseFor(meta, hit.file)
      const effective = applyOverride(base, filterCache.getOverride(sessionId), opts)
      summary = summarizeFilter(effective)
    } catch (err) {
      readable = false
      readableError = readableError || (err instanceof Error ? err.message : String(err))
      const failed = buildRuleFilter({ sessionId, title: meta.title, messages: [], toolSeqs: [], options: opts })
      summary = summarizeFilter({
        ...failed,
        label: 'insufficient',
        baseLabel: 'insufficient',
        sufficient: false,
        reasons: [`判定失败：${clipChars(readableError, 60)}`],
        override: 'auto',
      })
    }
    filterCache.persistIfDirty()

    const rawBinding = store.state.bindings[sessionId]
    const binding = rawBinding
      ? {
          profileId: rawBinding.profileId,
          enabled: rawBinding.enabled !== false,
          appliedAt: Number(rawBinding.appliedAt) || 0,
        }
      : null
    const boundProfile = rawBinding ? store.state.profiles.find((p) => p.id === rawBinding.profileId) : null
    const profile = boundProfile
      ? {
          id: boundProfile.id,
          name: boundProfile.name,
          personality: boundProfile.personality,
          persona: boundProfile.persona,
          tone: boundProfile.tone,
          updatedAt: Number(boundProfile.updatedAt) || 0,
          cardRef: (boundProfile.source && boundProfile.source.cardRef) || null,
          sampleStats: (boundProfile.source && boundProfile.source.sampleStats) || null,
        }
      : null

    return {
      ok: true,
      filterVersion: FILTER_VERSION,
      session: {
        sessionId: meta.sessionId,
        title: meta.title,
        workspaceName: meta.workspaceName,
        preview: meta.preview,
        updatedAt: meta.updatedAt,
        messageCount: meta.messageCount,
        readable,
        ...(readableError ? { readableError } : {}),
        ...summary,
        filterReason: summary.reasons.join('；'),
      },
      thresholds: { minChatMessages: opts.minChatMessages, minUserTurns: opts.minUserTurns },
      binding,
      profile,
      settings: {
        filterEnabled: opts.filterEnabled !== false,
        useLlm: store.state.settings.useLlm !== false,
        minChatMessages: opts.minChatMessages,
        minUserTurns: opts.minUserTurns,
        ownerCardEnabled: ownerOpts.ownerCardEnabled !== false,
        ownerCardInjection: ownerOpts.ownerCardInjection !== false,
        ownerCardMinConfidence: ownerOpts.ownerCardMinConfidence,
        ownerCardMaxChars: ownerOpts.ownerCardMaxChars,
        ownerCardMinOwnerMessages: ownerOpts.ownerCardMinOwnerMessages,
        ownerCardRefreshHint: ownerOpts.ownerCardRefreshHint,
      },
      llm: llmInfo(),
      ownerCard: ownerCardStatus(),
      ownerCardVersion: OWNER_CARD_VERSION,
    }
  }

  function setSessionOverride(sessionId, override) {
    if (!OVERRIDE_VALUES.includes(override)) {
      throw httpError(400, 'BAD_OVERRIDE', 'override 只能是 auto、chat 或 task')
    }
    const hit = catalog.find(sessionId)
    const { base } = getBaseFor(hit.meta, hit.file)
    filterCache.setOverride(sessionId, override)
    filterCache.persistIfDirty()
    const effective = applyOverride(base, override, currentFilterOptions())
    const summary = summarizeFilter(effective)
    return { ok: true, sessionId, override, filter: summary, filterReason: summary.reasons.join('；') }
  }

  async function reanalyzeSessions({ sessionIds, useLLM } = {}) {
    if (!Array.isArray(sessionIds)) throw httpError(400, 'BAD_INPUT', 'sessionIds 必须是数组')
    const ids = []
    for (const item of sessionIds) {
      const sid = String(item ?? '').trim()
      if (!sid) continue
      if (!SAFE_ID.test(sid)) throw httpError(400, 'BAD_SESSION_ID', '会话 ID 不合法')
      if (!ids.includes(sid)) ids.push(sid)
    }
    if (ids.length === 0) throw httpError(400, 'NO_SESSION', '请至少提供一个会话')
    if (ids.length > 50) throw httpError(400, 'TOO_MANY_SESSIONS', '一次最多重新判定 50 个会话')
    const opts = currentFilterOptions()
    const wantLlm = useLLM !== false
    const llm = safeGet(getLlm)
    const route = wantLlm && llm && typeof llm.stream === 'function' ? await resolveModelRoute(llm, getDefaultModel) : undefined
    const budget = { remaining: opts.arbitrationMaxCalls }
    const out = []
    for (const id of ids) {
      const hit = catalog.find(id)
      filterCache.deleteSession(id)
      const { effective } = await evaluateForDistill(id, { arbitration: wantLlm && Boolean(route), budget, llm, route })
      const summary = summarizeFilter(effective)
      out.push({ sessionId: id, title: hit.meta.title, ...summary, filterReason: summary.reasons.join('；') })
    }
    filterCache.persistIfDirty()
    return { ok: true, filterVersion: FILTER_VERSION, sessions: out }
  }

  async function distill({ sessionIds, useLlm, filterMode, useCard, signal } = {}) {
    const ids = uniqueSessionIds(sessionIds)
    for (const id of ids) {
      if (locks.has(id)) throw httpError(409, 'BUSY', '所选会话已有蒸馏任务在进行，请稍后再试')
    }
    for (const id of ids) locks.add(id)
    try {
      const opts = currentFilterOptions()
      const filterActive = opts.filterEnabled !== false && filterMode !== 'off'
      const wantLlm = useLlm !== false && store.state.settings.useLlm !== false
      const llm = safeGet(getLlm)
      let routeCache
      const ensureRoute = async () => {
        if (routeCache !== undefined) return routeCache
        routeCache = wantLlm && llm && typeof llm.stream === 'function' ? await resolveModelRoute(llm, getDefaultModel) : null
        return routeCache
      }

      const prepared = []
      let filterRecords = []
      const budget = { remaining: opts.arbitrationMaxCalls }

      if (filterActive) {
        const arbRoute = wantLlm ? await ensureRoute() : null
        for (const id of ids) {
          const { effective, data: preData } = await evaluateForDistill(id, {
            arbitration: wantLlm && Boolean(arbRoute),
            budget,
            llm,
            route: arbRoute || undefined,
            signal,
          })
          filterRecords.push({ id, record: effective })
          if (effective.label !== 'task' && effective.keptMessageCount > 0) {
            const data = preData || catalog.read(id)
            const kept = selectKeptMessages(effective, data.messages)
            if (kept.length > 0) {
              prepared.push({
                id,
                title: data.title,
                allMessages: data.messages,
                sampleMessages: kept,
                effective,
              })
            }
          }
        }
        filterCache.persistIfDirty()

        const keptMessagesTotal = prepared.reduce((n, p) => n + p.sampleMessages.length, 0)
        const keptTurnsTotal = prepared.reduce((n, p) => n + (p.effective.keptUserTurns || 0), 0)
        if (prepared.length === 0 || keptMessagesTotal < opts.minChatMessages || keptTurnsTotal < opts.minUserTurns) {
          const err = httpError(
            422,
            'INSUFFICIENT_CHAT',
            `可用日常闲聊不足：保留 ${keptMessagesTotal} 条 / 用户 ${keptTurnsTotal} 轮（至少需要 ${opts.minChatMessages} 条且 ${opts.minUserTurns} 轮）。请改选日常聊天会话，或在判定预览中人工纳入。`,
          )
          err.details = {
            keptMessages: keptMessagesTotal,
            keptUserTurns: keptTurnsTotal,
            requiredMessages: opts.minChatMessages,
            requiredTurns: opts.minUserTurns,
            filterVersion: FILTER_VERSION,
            sessions: filterRecords.map((r) => ({
              sessionId: r.id,
              label: r.record.label,
              baseLabel: r.record.baseLabel,
              keptMessageCount: r.record.keptMessageCount,
              keptUserTurns: r.record.keptUserTurns,
              totalMessageCount: r.record.totalMessageCount,
              override: r.record.override,
              reasons: r.record.reasons,
            })),
          }
          throw err
        }
      } else {
        for (const id of ids) {
          const data = catalog.read(id)
          prepared.push({ id, title: data.title, allMessages: data.messages, sampleMessages: data.messages, effective: null })
        }
      }

      const allMessages = prepared.flatMap((p) => p.sampleMessages)
      if (allMessages.length === 0) throw httpError(422, 'NO_DIALOGUE', '所选会话没有可蒸馏的对话文本')
      const stats = computeRuleStats(allMessages)
      const fallback = ruleAnalyze(allMessages, stats, { chatOnly: filterActive })
      const sessionsInfo = prepared.map((p) => ({
        sessionId: p.id,
        title: p.title,
        messageCount: p.sampleMessages.length,
        ...(filterActive ? { originalMessageCount: p.allMessages.length } : {}),
      }))

      const budgetTotal = store.state.settings.maxInputChars
      const budgets = filterActive && prepared.length > 1
        ? allocateBudgets(prepared.map((p) => p.sampleMessages.length), budgetTotal, 0.4)
        : prepared.map(() => Math.max(1200, Math.floor(budgetTotal / Math.max(1, prepared.length))))
      const blocks = prepared
        .filter((p) => p.sampleMessages.length > 0)
        .map((p, i) => `【会话 ${i + 1}｜${clipChars(cleanOneLine(p.title), 40)}】\n${sampleTranscript(p.sampleMessages, budgets[Math.min(i, budgets.length - 1)])}`)

      let sampleStats
      if (filterActive) {
        sampleStats = {
          filtered: true,
          keptSessions: prepared.length,
          keptMessages: allMessages.length,
          keptUserTurns: prepared.reduce((n, p) => n + (p.effective.keptUserTurns || 0), 0),
          skippedSessions: filterRecords.filter((r) => r.record.label === 'task' || r.record.keptMessageCount === 0).length,
          ignoredMessages: filterRecords.reduce((n, r) => n + (r.record.label === 'task' ? r.record.totalMessageCount : r.record.ignoredMessageCount), 0),
          segments: filterRecords.reduce((n, r) => n + (r.record.segments || []).filter((s) => s.kept).length, 0),
          minChatMessages: opts.minChatMessages,
          minUserTurns: opts.minUserTurns,
          sessions: filterRecords.map((r) => ({
            sessionId: r.id,
            label: r.record.label,
            keptMessageCount: r.record.keptMessageCount,
            ignoredMessageCount: r.record.ignoredMessageCount,
            totalMessageCount: r.record.totalMessageCount,
            override: r.record.override,
            decidedBy: r.record.decidedBy,
            reasons: r.record.reasons,
          })),
        }
      } else {
        sampleStats = {
          filtered: false,
          keptSessions: prepared.length,
          keptMessages: allMessages.length,
          keptUserTurns: 0,
          skippedSessions: 0,
          ignoredMessages: 0,
          segments: 0,
        }
      }

      const cardOpts = currentOwnerOptions()
      const currentCard = ownerCardStore.get()
      const cardNow = Date.now()
      let cardRef = { applied: false, cardVersion: 0, tipsHash: '', influence: '', reason: '' }
      let cardConditionText = ''
      let cardTips = []
      if (useCard === false) cardRef.reason = '本次未参考认知卡'
      else if (cardOpts.ownerCardEnabled === false) cardRef.reason = '认知卡总开关已关闭'
      else if (!currentCard) cardRef.reason = '尚未建立机主认知卡'
      else {
        const condition = composeOwnerCardCondition(currentCard, cardOpts, cardNow)
        if (!condition) cardRef.reason = '认知卡高置信维度不足或已过期'
        else {
          cardConditionText = condition.text
          cardTips = tipsForUse(currentCard, cardOpts, cardNow)
          cardRef = {
            applied: true,
            cardVersion: currentCard.cardVersion,
            tipsHash: ownerCardTipsHash(currentCard, cardOpts, cardNow),
            influence: ownerCardInfluenceLine(currentCard, cardOpts, cardNow),
            reason: '',
          }
        }
      }

      let result
      let channel = 'rule'
      let modelLabel = '本地规则'
      let fallbackReason = ''

      if (wantLlm && llm && typeof llm.stream === 'function') {
        const route = await ensureRoute()
        if (!route) {
          fallbackReason = '未解析到可用模型'
        } else {
          const userContent = buildDistillUserPrompt(blocks.join('\n\n'), cardConditionText)
          try {
            let rawText
            try {
              rawText = await callLlmText({
                llm,
                route,
                system: DISTILL_SYSTEM_PROMPT,
                userText: userContent,
                timeoutMs: Number(config.llmTimeoutMs) || DEFAULTS.llmTimeoutMs,
                signal,
              })
              let parsed = parseAnalysisJson(rawText)
              result = normalizeAnalysis(parsed, fallback, 'llm')
            } catch (firstError) {
              if (!/JSON|Unexpected|Expected|模型没有返回文本/.test(String(firstError?.message || ''))) throw firstError
              rawText = await callLlmText({
                llm,
                route,
                system: DISTILL_SYSTEM_PROMPT,
                userText: `${userContent}\n\n注意：上一次输出无法解析为合法 JSON。本次只输出一个 JSON 对象，不要代码围栏，不要任何其他文字。`,
                timeoutMs: Number(config.llmTimeoutMs) || DEFAULTS.llmTimeoutMs,
                signal,
              })
              result = normalizeAnalysis(parseAnalysisJson(rawText), fallback, 'llm')
            }
            channel = 'llm'
            modelLabel = `${route.provider}/${route.model}`
          } catch (err) {
            fallbackReason = clipChars(err instanceof Error ? err.message : String(err), 100)
            result = fallback
            channel = 'rule'
            modelLabel = '本地规则'
          }
        }
      } else if (useLlm === false) {
        fallbackReason = '未启用 LLM 分析'
      } else {
        fallbackReason = '当前没有可用的模型服务'
      }
      if (!result) result = fallback

      return {
        ok: true,
        ...result,
        channel,
        model: modelLabel,
        fallbackReason,
        sessions: sessionsInfo,
        filterMode: filterActive ? 'chat-only' : 'off',
        filterVersion: FILTER_VERSION,
        sampleStats,
        cardRef: { ...cardRef, tips: cardRef.applied ? cardTips.slice(0, 4) : [] },
        cardInfluence: cardRef.applied ? cardRef.influence : '',
        stats: {
          messageCount: stats.messageCount,
          assistantCount: stats.assistantCount,
          avgChars: stats.avgChars,
          shortRatio: stats.shortRatio,
          exclamPerMsg: stats.exclamPerMsg,
          questionPerMsg: stats.questionPerMsg,
          particles: stats.particles,
          fillers: stats.fillers,
          emoji: stats.emoji,
        },
      }
    } finally {
      for (const id of ids) locks.delete(id)
    }
  }

  function createProfile(input = {}) {
    const state = store.state
    if (state.profiles.length >= state.settings.maxProfiles) {
      throw httpError(409, 'TOO_MANY_PROFILES', `档案数量已达上限（${state.settings.maxProfiles}），请先删除不再需要的人设`)
    }
    const personality = sanitizeText(input.personality, CAPS.personality)
    const persona = sanitizeText(input.persona, CAPS.persona)
    const tone = sanitizeText(input.tone, CAPS.tone)
    if (!personality && !persona && !tone) throw httpError(400, 'EMPTY_PROFILE', '性格、人设、语气不能全部为空')
    const now = Date.now()
    const date = new Date(now)
    const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
    const id = `p-${stamp}-${randomUUID().slice(0, 6)}`
    let name = sanitizeText(input.name, CAPS.name)
    if (!name) name = clipChars(cleanOneLine(persona || personality || '未命名人设'), 14) || '未命名人设'
    const source = isObject(input.source) ? input.source : {}
    const rawConf = Number(input.confidence)
    const profile = {
      id,
      name,
      personality,
      persona,
      tone,
      evidence: Array.isArray(input.evidence)
        ? input.evidence.filter((x) => typeof x === 'string').map((x) => sanitizeText(x, CAPS.evidence)).filter(Boolean).slice(0, 5)
        : [],
      confidence: Number.isFinite(rawConf) ? round2(clamp(rawConf, 0, 1)) : 0.5,
      source: {
        sessionIds: Array.isArray(source.sessionIds) ? source.sessionIds.map(String).slice(0, MAX_DISTILL_SESSIONS) : [],
        sessionTitle: sanitizeText(source.sessionTitle || '', 80),
        channel: source.channel === 'llm' ? 'llm' : 'rule',
        model: sanitizeText(source.model || '', 80),
        ...(isObject(source.sampleStats) ? { sampleStats: sanitizeSampleStats(source.sampleStats) } : {}),
        ...(typeof source.filterVersion === 'string' ? { filterVersion: sanitizeText(source.filterVersion, 20) } : {}),
        ...(sanitizeCardRef(source.cardRef) ? { cardRef: sanitizeCardRef(source.cardRef) } : {}),
      },
      createdAt: now,
      updatedAt: now,
    }
    state.profiles.push(profile)
    store.save()
    return profile
  }

  function updateProfile(id, patch = {}) {
    const profile = store.state.profiles.find((p) => p.id === id)
    if (!profile) throw httpError(404, 'PROFILE_NOT_FOUND', '人设档案不存在')
    if (patch.name !== undefined) profile.name = sanitizeText(patch.name, CAPS.name) || profile.name
    for (const key of ['personality', 'persona', 'tone']) {
      if (patch[key] !== undefined) profile[key] = sanitizeText(patch[key], CAPS[key])
    }
    if (!profile.personality && !profile.persona && !profile.tone) {
      throw httpError(400, 'EMPTY_PROFILE', '性格、人设、语气不能全部为空')
    }
    if (patch.evidence !== undefined && Array.isArray(patch.evidence)) {
      profile.evidence = patch.evidence.filter((x) => typeof x === 'string').map((x) => sanitizeText(x, CAPS.evidence)).filter(Boolean).slice(0, 5)
    }
    const rawConf = Number(patch.confidence)
    if (patch.confidence !== undefined && Number.isFinite(rawConf)) profile.confidence = round2(clamp(rawConf, 0, 1))
    if (isObject(patch.source)) {
      const prev = isObject(profile.source) ? profile.source : {}
      profile.source = {
        ...prev,
        sessionIds: Array.isArray(patch.source.sessionIds) ? patch.source.sessionIds.map(String).slice(0, MAX_DISTILL_SESSIONS) : (prev.sessionIds || []),
        sessionTitle: patch.source.sessionTitle !== undefined ? sanitizeText(patch.source.sessionTitle, 80) : (prev.sessionTitle || ''),
        channel: patch.source.channel === 'llm' ? 'llm' : (patch.source.channel === 'rule' ? 'rule' : (prev.channel || 'rule')),
        model: patch.source.model !== undefined ? sanitizeText(patch.source.model, 80) : (prev.model || ''),
        ...(isObject(patch.source.sampleStats) ? { sampleStats: sanitizeSampleStats(patch.source.sampleStats) } : (prev.sampleStats ? { sampleStats: prev.sampleStats } : {})),
        ...(typeof patch.source.filterVersion === 'string' ? { filterVersion: sanitizeText(patch.source.filterVersion, 20) } : (prev.filterVersion ? { filterVersion: prev.filterVersion } : {})),
        ...(sanitizeCardRef(patch.source.cardRef) ? { cardRef: sanitizeCardRef(patch.source.cardRef) } : (prev.cardRef ? { cardRef: prev.cardRef } : {})),
      }
    }
    profile.updatedAt = Date.now()
    store.save()
    return profile
  }

  function deleteProfile(id) {
    const index = store.state.profiles.findIndex((p) => p.id === id)
    if (index === -1) throw httpError(404, 'PROFILE_NOT_FOUND', '人设档案不存在')
    store.state.profiles.splice(index, 1)
    const removedBindings = []
    for (const [sid, binding] of Object.entries(store.state.bindings)) {
      if (binding.profileId === id) {
        delete store.state.bindings[sid]
        removedBindings.push(sid)
      }
    }
    store.save()
    return { ok: true, id, removedBindings }
  }

  function bindSession({ sessionId, profileId, enabled } = {}) {
    const sid = String(sessionId ?? '').trim()
    if (!SAFE_ID.test(sid)) throw httpError(400, 'BAD_SESSION_ID', '会话 ID 不合法')
    const hit = catalog.find(sid)
    const profile = store.state.profiles.find((p) => p.id === profileId)
    if (!profile) throw httpError(404, 'PROFILE_NOT_FOUND', '人设档案不存在')
    const binding = {
      profileId: profile.id,
      enabled: enabled !== false,
      appliedAt: Date.now(),
    }
    store.state.bindings[sid] = binding
    store.save()
    return { ok: true, sessionId: sid, binding, sessionTitle: hit.meta.title }
  }

  function unbindSession(sessionId) {
    const sid = String(sessionId ?? '').trim()
    if (!SAFE_ID.test(sid)) throw httpError(400, 'BAD_SESSION_ID', '会话 ID 不合法')
    if (!store.state.bindings[sid]) throw httpError(404, 'BINDING_NOT_FOUND', '该会话尚未绑定人设')
    delete store.state.bindings[sid]
    store.save()
    return { ok: true, sessionId: sid }
  }

  function exportPayload({ includeEvidence = false } = {}) {
    filterCache.load()
    const card = ownerCardStore.get()
    return {
      exportedAt: new Date().toISOString(),
      plugin: '@local/dsh-persona-distiller',
      version: 1,
      filterVersion: FILTER_VERSION,
      filterEnabled: store.state.settings.filterEnabled !== false,
      ownerCardVersion: OWNER_CARD_VERSION,
      ownerCard: card ? publicOwnerCard(card, { includeEvidence: includeEvidence === true }) : null,
      ownerCardSettings: currentOwnerOptions(),
      profiles: store.state.profiles,
      bindings: store.state.bindings,
      overrides: { ...filterCache.overrides },
    }
  }

  async function readBody(req, limit = 1024 * 1024) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > limit) throw httpError(413, 'BODY_TOO_LARGE', '请求体过大')
      chunks.push(chunk)
    }
    if (chunks.length === 0) return {}
    const text = Buffer.concat(chunks).toString('utf8').trim()
    if (!text) return {}
    try {
      const data = JSON.parse(text)
      if (!isObject(data)) throw new Error('not object')
      return data
    } catch {
      throw httpError(400, 'BAD_JSON', '请求体不是合法 JSON 对象')
    }
  }

  function sendJson(res, status, body) {
    try {
      const text = JSON.stringify(body)
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(text),
      })
      res.end(text)
    } catch {
      try {
        res.end()
      } catch {
        /* 响应已关闭 */
      }
    }
  }

  async function handleRequest(req, res) {
    const method = String(req.method || 'GET').toUpperCase()
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const sub = url.pathname.startsWith(API_PREFIX) ? url.pathname.slice(API_PREFIX.length) || '/' : url.pathname
    try {
      if (method === 'GET' && sub === '/state') {
        return sendJson(res, 200, statePayload())
      }
      if (method === 'GET' && sub === '/owner-card') {
        return sendJson(res, 200, ownerCardPayload())
      }
      if (method === 'POST' && sub === '/owner-card/build') {
        const body = await readBody(req)
        const result = await buildOwnerCardForRequest({ sessionIds: body.sessionIds, useLLM: body.useLLM, reason: 'build' })
        return sendJson(res, 200, {
          ok: true,
          card: result.card,
          sessions: result.sessions,
          skippedSensitive: result.skippedSensitive,
          piiRedacted: result.piiRedacted,
          status: ownerCardStatus(),
        })
      }
      if (method === 'PATCH' && sub === '/owner-card/settings') {
        const body = await readBody(req)
        const status = patchOwnerCardSettings(body)
        return sendJson(res, 200, { ok: true, status, settings: store.state.settings })
      }
      if (method === 'PATCH' && sub === '/owner-card') {
        const body = await readBody(req)
        const card = patchOwnerCard(body)
        return sendJson(res, 200, { ok: true, card, status: ownerCardStatus() })
      }
      if (method === 'DELETE' && sub === '/owner-card') {
        const result = deleteOwnerCard()
        return sendJson(res, 200, result)
      }
      if (method === 'POST' && sub === '/owner-card/restore') {
        const body = await readBody(req)
        const card = restoreOwnerCard(body.cardVersion)
        return sendJson(res, 200, { ok: true, card, status: ownerCardStatus() })
      }
      if (method === 'GET' && sub === '/prompt') {
        const sid = url.searchParams.get('sessionId') || ''
        if (!SAFE_ID.test(sid)) throw httpError(400, 'BAD_SESSION_ID', '会话 ID 不合法')
        return sendJson(res, 200, {
          ok: true,
          sessionId: sid,
          persona: promptForSession(sid),
          ownerCard: ownerCardPromptForSession(sid),
          composed: composedPromptForSession(sid),
        })
      }
      if (method === 'GET' && sub === '/sessions') {
        const result = listSessions({
          workspace: url.searchParams.get('workspace') || undefined,
          query: url.searchParams.get('query') || undefined,
          filter: url.searchParams.get('filter') || undefined,
        })
        return sendJson(res, 200, { ok: true, ...result })
      }
      if (method === 'POST' && sub === '/sessions/reanalyze') {
        const body = await readBody(req)
        const result = await reanalyzeSessions({ sessionIds: body.sessionIds, useLLM: body.useLLM })
        return sendJson(res, 200, result)
      }
      let match = sub.match(/^\/sessions\/([^/]+)\/workbench$/)
      if (method === 'GET' && match) {
        const result = workbenchPayload(decodeURIComponent(match[1]))
        return sendJson(res, 200, result)
      }
      match = sub.match(/^\/sessions\/([^/]+)\/segments$/)
      if (method === 'GET' && match) {
        const result = segmentsPayload(decodeURIComponent(match[1]))
        return sendJson(res, 200, result)
      }
      match = sub.match(/^\/sessions\/([^/]+)\/filter$/)
      if (match && method === 'PATCH') {
        const body = await readBody(req)
        const result = setSessionOverride(decodeURIComponent(match[1]), body.override)
        return sendJson(res, 200, result)
      }
      match = sub.match(/^\/sessions\/([^/]+)\/messages$/)
      if (method === 'GET' && match) {
        const sid = decodeURIComponent(match[1])
        const data = catalog.read(sid)
        const limitRaw = Number(url.searchParams.get('limit') || 40)
        const limit = Number.isFinite(limitRaw) ? clamp(Math.round(limitRaw), 1, 200) : 40
        return sendJson(res, 200, {
          ok: true,
          sessionId: sid,
          title: data.title,
          total: data.messages.length,
          messages: data.messages.slice(-limit).map((m) => ({ role: m.role, text: m.text, time: m.time })),
        })
      }
      if (method === 'GET' && sub === '/export') {
        return sendJson(res, 200, exportPayload({ includeEvidence: url.searchParams.get('evidence') === '1' }))
      }
      if (method === 'POST' && sub === '/distill') {
        const body = await readBody(req)
        const result = await distill({
          sessionIds: body.sessionIds,
          useLlm: body.useLlm,
          filterMode: body.filterMode,
          useCard: body.useCard,
        })
        return sendJson(res, 200, result)
      }
      if (method === 'POST' && sub === '/profiles') {
        const body = await readBody(req)
        const profile = createProfile(body)
        return sendJson(res, 200, { ok: true, profile })
      }
      match = sub.match(/^\/profiles\/([^/]+)$/)
      if (match && method === 'PATCH') {
        const body = await readBody(req)
        const profile = updateProfile(decodeURIComponent(match[1]), body)
        return sendJson(res, 200, { ok: true, profile })
      }
      if (match && method === 'DELETE') {
        const result = deleteProfile(decodeURIComponent(match[1]))
        return sendJson(res, 200, result)
      }
      if (method === 'POST' && sub === '/bindings') {
        const body = await readBody(req)
        const result = bindSession({ sessionId: body.sessionId, profileId: body.profileId, enabled: body.enabled })
        return sendJson(res, 200, result)
      }
      match = sub.match(/^\/bindings\/([^/]+)$/)
      if (match && method === 'DELETE') {
        const result = unbindSession(decodeURIComponent(match[1]))
        return sendJson(res, 200, result)
      }
      return sendJson(res, 404, { error: '接口不存在', code: 'NOT_FOUND' })
    } catch (err) {
      const status = Number(err?.status) || 500
      const code = err?.code || 'INTERNAL'
      if (status >= 500 && !err?.expose) {
        logger?.warn?.(`[persona-distiller] 请求处理失败 ${method} ${sub}: ${err instanceof Error ? err.message : String(err)}`)
      }
      const payload = {
        error: err?.expose ? err.message : '服务器内部错误',
        code,
      }
      if (status < 500 && isObject(err?.details)) payload.details = err.details
      return sendJson(res, status, payload)
    }
  }

  return {
    paths: { dshHome, sessionsRoot, storageDir },
    config,
    store,
    catalog,
    filterCache,
    ownerCardStore,
    statePayload,
    ownerCardStatus,
    ownerCardPayload,
    buildOwnerCard: buildOwnerCardForRequest,
    patchOwnerCard,
    patchOwnerCardSettings,
    deleteOwnerCard,
    restoreOwnerCard,
    listSessions,
    promptForSession,
    ownerCardPromptForSession,
    composedPromptForSession,
    workbenchPayload,
    segmentsPayload,
    setSessionOverride,
    reanalyzeSessions,
    distributeBudgets: allocateBudgets,
    distill,
    createProfile,
    updateProfile,
    deleteProfile,
    bindSession,
    unbindSession,
    exportPayload,
    handleRequest,
  }
}
