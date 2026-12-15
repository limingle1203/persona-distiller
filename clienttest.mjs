/**
 * Client 端渲染冒烟测试：node clienttest.mjs
 * 用最小 React/fetch mock 在 Node 中渲染两个入口：
 *   1) 设置页 settings.section「人格蒸馏 / 机主认知卡」；
 *   2) 会话页 conversation.view 页签「人格」单会话工作台（加载、判定、蒸馏、保存并应用、档案库、任务型、样本不足、无会话）。
 * 用于在重启 DSH 前捕获 client.js 的运行时错误与关键交互回归。
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const pluginDir = path.dirname(fileURLToPath(import.meta.url)).replace(/\\/g, '/')
let captured = null
globalThis.window = { __ModuleLoader__: { load(def) { captured = def } } }

let hooks = []
let cursor = 0
let effectSlots = []
let effectCursor = 0
let pendingEffects = []
globalThis.__resetCursor = () => { cursor = 0; effectCursor = 0 }

function resetHooks() {
  hooks = []
  cursor = 0
  effectSlots = []
  effectCursor = 0
  pendingEffects = []
}

const React = {
  Fragment: 'Fragment',
  createElement(type, props, ...children) {
    return { type, props: props || {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false) }
  },
  useState(init) {
    const i = cursor++
    if (!(i in hooks)) hooks[i] = typeof init === 'function' ? init() : init
    return [hooks[i], (v) => { hooks[i] = typeof v === 'function' ? v(hooks[i]) : v }]
  },
  useEffect(fn, deps) {
    const i = effectCursor++
    const prev = effectSlots[i]
    const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, k) => d !== prev.deps[k])
    if (changed) {
      effectSlots[i] = { deps }
      pendingEffects.push(fn)
    }
  },
}

const NOW = Date.now()
const settings = {
  filterEnabled: true, minChatMessages: 12, minUserTurns: 4, maxProfiles: 50, useLlm: true,
  ownerCardEnabled: true, ownerCardInjection: true, ownerCardMinConfidence: 0.55, ownerCardMaxChars: 300,
  ownerCardMinOwnerMessages: 10, ownerCardRefreshHint: 30, ownerCardLlmTimeoutMs: 20000,
}
const card = {
  version: 1, cardVersion: 2,
  summary: '喜欢直接、有来有回的聊天；反感客套与说教。',
  channel: 'llm', model: 'deepseek-account/deepseek-flash',
  dimensions: [
    { id: 'D1', name: '表达节奏', value: '短句连发，常用“哈哈”和波浪号', confidence: 0.7, status: 'active', locked: false, evidence: [{ quote: '最近加班太多，周末只想躺平哈哈', sessionId: 's1', seq: 3, time: NOW - 1000 }] },
    { id: 'D2', name: '情绪与需求', value: '累了想先被听见，反感被急着给建议', confidence: 0.7, status: 'active', locked: false, evidence: [{ quote: '今天好累啊，你先听我说就行', sessionId: 's1', seq: 1, time: NOW - 2000 }] },
    { id: 'D3', name: '在意与价值排序', value: null, confidence: 0, status: 'insufficient', locked: false, evidence: [] },
    { id: 'D4', name: '互动角色期待', value: null, confidence: 0, status: 'rejected', locked: false, evidence: [], rejectReason: '机主驳回', prevValue: '旧的互动判断' },
    { id: 'D5', name: '兴趣与话题偏好', value: null, confidence: 0, status: 'insufficient', locked: false, evidence: [] },
    { id: 'D6', name: '沟通雷区与边界', value: '反感说教、鸡汤', confidence: 0.7, status: 'active', locked: true, evidence: [{ quote: '你少来鸡汤那套', sessionId: 's1', seq: 7, time: NOW - 3000 }] },
  ],
  tips: ['短句为主，少铺垫', '情绪倾诉先接住'],
  sources: { sessionIds: ['s1'], ownerMessages: 12, ownerUserTurns: 12, segments: 1, filterVersion: 'chat-v1' },
  builtAt: NOW - 1000, updatedAt: NOW - 1000,
  newOwnerMessagesSinceBuild: 0,
  history: [{ cardVersion: 1, summary: '旧摘要', savedAt: NOW - 5000, reason: 'build' }],
}
const ownerStatus = {
  exists: true, enabled: true, injectionEnabled: true, usable: true, stale: false,
  cardVersion: 2, summary: card.summary, channel: 'llm', model: card.model,
  updatedAt: card.updatedAt, builtAt: card.builtAt, newOwnerMessagesSinceBuild: 0,
  refreshHint: 30, minConfidence: 0.55, maxChars: 300, minOwnerMessages: 10,
  fallbackReason: '', activeDimCount: 4, highConfDimCount: 4, tips: card.tips.slice(0, 2),
}
const owner = { ok: true, ...ownerStatus, card }

const profileOne = {
  id: 'p-1', name: '温和聊天对象', personality: '温和随性', persona: '平等聊天对象', tone: '短句口语',
  evidence: ['晚安，做个好梦。'], confidence: 0.7,
  source: {
    sessionIds: ['s1'], sessionTitle: '晚安闲聊', channel: 'llm', model: 'p/m',
    cardRef: { applied: true, cardVersion: 2, tipsHash: 'abcd1234', influence: '短句为主，少铺垫' },
    sampleStats: { filtered: true, keptMessages: 24, ignoredMessages: 0, keptSessions: 1, keptUserTurns: 6, skippedSessions: 0, segments: 2 },
    filterVersion: 'chat-v1',
  },
  createdAt: NOW - 9000, updatedAt: NOW - 1000,
}

const state = {
  ok: true,
  profiles: [profileOne],
  bindings: { s1: { profileId: 'p-1', enabled: true, appliedAt: NOW - 1000 } },
  settings,
  llm: { available: true, model: 'deepseek-account/deepseek-flash', useLlm: true },
  sectionName: 'persona-distiller:active', ownerSectionName: 'persona-distiller:owner-card',
  ownerCard: { ...ownerStatus },
  filterVersion: 'chat-v1', ownerCardVersion: 1,
}

const sessionsList = {
  ok: true,
  workspaces: [{ id: 'w1', name: '默认工作区', path: 'C:/w', count: 1 }],
  sessions: [{
    sessionId: 's1', workspaceDir: 'w1', workspaceName: '默认工作区', title: '晚安闲聊', preview: '晚安',
    updatedAt: NOW - 1000, readable: true, label: 'chat', keptMessageCount: 24, keptUserTurns: 6,
    totalMessageCount: 24, messageCount: 24, override: 'auto', reasons: ['命中闲聊词'], filterReason: '命中闲聊词',
  }],
}

const distillResult = {
  ok: true, personality: '温和随性', persona: '平等聊天对象', tone: '短句口语',
  evidence: ['晚安，做个好梦。'], confidence: 0.7, channel: 'llm', model: 'p/m',
  sampleStats: { filtered: true, keptMessages: 24, ignoredMessages: 0, keptSessions: 1, keptUserTurns: 6, skippedSessions: 0, segments: 1 },
  filterVersion: 'chat-v1',
  sessions: [{ sessionId: 's1', title: '晚安闲聊', messageCount: 24, originalMessageCount: 24 }],
  cardRef: { applied: true, cardVersion: 2, tipsHash: 'abcd1234', influence: '短句为主，少铺垫', tips: ['短句为主，少铺垫'], reason: '' },
  cardInfluence: '短句为主，少铺垫',
}

function makeWorkbench(over = {}, sessionOver = {}) {
  return {
    ok: true, filterVersion: 'chat-v1',
    session: {
      sessionId: 's1', title: '晚安闲聊', workspaceName: '默认工作区', preview: '晚安',
      updatedAt: NOW - 1000, messageCount: 24, readable: true,
      label: 'chat', baseLabel: 'chat', sufficient: true, chatScore: 0.8, taskScore: 0.1,
      totalMessageCount: 24, keptMessageCount: 24, ignoredMessageCount: 0, keptUserTurns: 6,
      override: 'auto', decidedBy: 'rule', needsArbitration: false,
      reasons: ['命中闲聊词'], filterReason: '命中闲聊词', ...sessionOver,
    },
    thresholds: { minChatMessages: 12, minUserTurns: 4 },
    binding: { profileId: 'p-1', enabled: true, appliedAt: NOW - 1000 },
    profile: {
      id: 'p-1', name: '温和聊天对象', personality: '温和随性', persona: '平等聊天对象', tone: '短句口语',
      updatedAt: NOW - 1000, cardRef: profileOne.source.cardRef, sampleStats: null,
    },
    settings, llm: { available: true, model: 'deepseek-account/deepseek-flash', useLlm: true },
    ownerCard: { ...ownerStatus }, ownerCardVersion: 1,
    ...over,
  }
}

const workbenchMain = makeWorkbench()
const workbenchTask = makeWorkbench(
  { binding: null, profile: null },
  {
    sessionId: 's-task', title: '排查报错', readable: true, label: 'task', baseLabel: 'task', sufficient: false,
    keptMessageCount: 0, ignoredMessageCount: 96, totalMessageCount: 96, keptUserTurns: 0,
    reasons: ['工具调用 12 次', '命中任务词：报错'], filterReason: '工具调用 12 次；命中任务词：报错',
  },
)
const workbenchInsufficient = makeWorkbench(
  { binding: null, profile: null },
  {
    sessionId: 's-small', title: '只聊了两句', readable: true, label: 'insufficient', baseLabel: 'insufficient',
    sufficient: false, keptMessageCount: 3, ignoredMessageCount: 5, totalMessageCount: 8, keptUserTurns: 2,
    reasons: ['保留闲聊不足'], filterReason: '保留闲聊不足',
  },
)

const workbenches = { s1: workbenchMain, 's-task': workbenchTask, 's-small': workbenchInsufficient }
const fetchCalls = []

function jsonResponse(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => data }
}

globalThis.fetch = async (url, init = {}) => {
  const method = String(init.method || 'GET').toUpperCase()
  let body = null
  try {
    body = init.body ? JSON.parse(init.body) : null
  } catch {
    body = init.body
  }
  fetchCalls.push({ url: String(url), method, body })

  if (url.includes('/workbench')) {
    const sid = decodeURIComponent(String(url).split('/sessions/')[1].split('/')[0])
    const wb = workbenches[sid]
    return wb ? jsonResponse(wb) : jsonResponse({ error: '会话不存在或不可读取', code: 'SESSION_NOT_FOUND' }, 404)
  }
  if (url.includes('/segments')) {
    return jsonResponse({
      ok: true, sessionId: 's1', title: '晚安闲聊',
      filter: { label: 'chat', reasons: ['命中闲聊词'], keptMessageCount: 24, totalMessageCount: 24, keptUserTurns: 6, override: 'auto', decidedBy: 'rule' },
      thresholds: { minChatMessages: 12, minUserTurns: 4 },
      segments: [
        { index: 0, fromSeq: 1, toSeq: 4, label: 'chat', kept: true, turnCount: 2, messageCount: 4, chatScore: 0.8, taskScore: 0.1, reasons: ['命中闲聊词'], preview: [{ role: 'user', text: '今天好累啊，你先听我说就行' }, { role: 'assistant', text: '好，我听着，你慢慢说。' }] },
        { index: 1, fromSeq: 5, toSeq: 6, label: 'task', kept: false, turnCount: 1, messageCount: 2, chatScore: 0.1, taskScore: 0.8, reasons: ['命中任务词：报错'], preview: [{ role: 'user', text: '帮我看下这个报错' }, { role: 'assistant', text: '先看结论：这是空指针导致的。' }] },
      ],
    })
  }
  if (url.includes('/filter')) {
    return jsonResponse({ ok: true, sessionId: 's1', override: body && body.override, filter: { label: 'chat', reasons: ['人工纳入'] } })
  }
  if (url.includes('/distill')) return jsonResponse(distillResult)
  if (url.includes('/profiles')) {
    if (method === 'POST') {
      return jsonResponse({
        ok: true,
        profile: {
          ...profileOne, id: 'p-new',
          source: { sessionIds: ['s1'], sessionTitle: '晚安闲聊', channel: 'llm', model: 'p/m', cardRef: distillResult.cardRef, sampleStats: distillResult.sampleStats, filterVersion: 'chat-v1' },
          updatedAt: Date.now(),
        },
      })
    }
    if (method === 'PATCH') return jsonResponse({ ok: true, profile: { ...profileOne } })
    return jsonResponse({ ok: true, deleted: true })
  }
  if (url.includes('/bindings')) {
    if (method === 'POST') return jsonResponse({ ok: true, sessionId: body && body.sessionId, profileId: body && body.profileId, enabled: body ? body.enabled !== false : true })
    if (method === 'DELETE') return jsonResponse({ ok: true, sessionId: 's1', unbound: true })
    return jsonResponse({ ok: true })
  }
  if (url.includes('/owner-card/build')) {
    return jsonResponse({ ok: true, card: { ...card, cardVersion: 3 }, status: { ...ownerStatus, cardVersion: 3 }, sessions: [], skippedSensitive: 0, piiRedacted: 0 })
  }
  if (url.includes('/owner-card/settings')) {
    const next = body || {}
    return jsonResponse({ ok: true, status: { ...ownerStatus, enabled: next.ownerCardEnabled !== false, injectionEnabled: next.ownerCardInjection !== false }, settings: { ...settings, ...next } })
  }
  if (url.includes('/owner-card/restore')) return jsonResponse({ ok: true, card: { ...card, cardVersion: 3, restoredFrom: body && body.cardVersion }, status: ownerStatus })
  if (url.includes('/owner-card')) {
    if (method === 'DELETE') return jsonResponse({ ok: true, deleted: true })
    if (method === 'PATCH') return jsonResponse({ ok: true, card: { ...card }, status: ownerStatus })
    return jsonResponse(owner)
  }
  if (url.includes('/export')) return jsonResponse({ ok: true, exportedAt: new Date().toISOString(), profiles: [profileOne], bindings: state.bindings })
  if (url.endsWith('/state')) return jsonResponse(state)
  if (url.includes('/sessions')) return jsonResponse(sessionsList)
  return jsonResponse({ ok: true })
}

await import('file:///' + pluginDir + '/client.js')
if (!captured) throw new Error('module not registered')
const factory = typeof captured.factory === 'function' ? captured.factory : null
if (!factory) throw new Error('no factory')
if (!['@local/dsh-persona-distiller', 'dsh-persona-distiller'].includes(captured.id)) throw new Error('id: ' + captured.id)
const mod = factory((name) => {
  if (name === 'react') return React
  throw new Error('unexpected require ' + name)
})
if (!mod || typeof mod.apply !== 'function') throw new Error('no apply')

const registrations = {}
const ctx = {
  slots: {
    inject(name, cb) {
      const out = cb()
      return typeof out === 'function' ? out : () => {}
    },
    register(def, comp) {
      registrations[def.name] = { def, comp }
      return () => {}
    },
  },
}
mod.apply(ctx)

const settingsReg = registrations['settings.section']
const tabReg = registrations['conversation.view']
if (!settingsReg || settingsReg.def.id !== 'persona-distiller') {
  console.error('settings.section registration missing')
  process.exit(1)
}
if (!tabReg) {
  console.error('conversation.view registration missing')
  process.exit(1)
}
if (tabReg.def.name !== 'conversation.view' || tabReg.def.id !== 'conv-persona' || tabReg.def.order !== 31) {
  console.error('conversation.view registration def mismatch:', tabReg.def)
  process.exit(1)
}
if (typeof tabReg.def.label !== 'function' || tabReg.def.label() !== '人格') {
  console.error('conversation.view label mismatch:', tabReg.def.label)
  process.exit(1)
}
if (tabReg.def.locale !== 'persona-distiller') {
  console.error('conversation.view locale mismatch:', tabReg.def.locale)
  process.exit(1)
}
console.log('registrations ok: settings.section + conversation.view(conv-persona, order 31, label 人格)')

function textOf(node) {
  if (node == null || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (node.children) return textOf(node.children)
  return ''
}
function findNode(node, pred, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    node.forEach((n) => findNode(n, pred, out))
    return out
  }
  if (pred(node)) out.push(node)
  if (node.children) findNode(node.children, pred, out)
  return out
}
function assertText(label, tree, needles) {
  const text = textOf(tree)
  for (const needle of needles) {
    if (!text.includes(needle)) {
      console.error(`[${label}] missing text: ${needle}`)
      process.exit(1)
    }
  }
  return text
}
async function renderComponent(Component, props, label) {
  globalThis.__resetCursor()
  pendingEffects = []
  let tree
  try {
    tree = Component(props)
  } catch (err) {
    console.error(`RENDER ERROR [${label}]:`, err.stack)
    process.exit(1)
  }
  const effects = pendingEffects.slice()
  pendingEffects = []
  for (const fn of effects) {
    try {
      await fn()
    } catch (err) {
      console.error(`EFFECT ERROR [${label}]:`, err.stack)
      process.exit(1)
    }
  }
  await new Promise((r) => setTimeout(r, 25))
  return tree
}
function findButton(tree, text) {
  return findNode(tree, (n) => n.type === 'button' && textOf(n).trim() === text)
}

/* ================= 1) 设置页入口回归 ================= */
const SettingsPage = settingsReg.comp
resetHooks()
let tree = await renderComponent(SettingsPage, {}, 'settings-boot')
tree = await renderComponent(SettingsPage, {}, 'settings-loaded')
assertText('settings-loaded', tree, ['人格蒸馏与机主认知卡', '参考机主认知卡', '关系适配', '档案库'])

const ownerTabs = findNode(tree, (n) => n.type === 'button' && textOf(n).includes('机主认知卡'))
if (!ownerTabs.length) {
  console.error('settings: owner tab button not found')
  process.exit(1)
}
ownerTabs[0].props.onClick()
tree = await renderComponent(SettingsPage, {}, 'settings-owner-tab')
assertText('settings-owner-tab', tree, ['认知摘要', '历史版本', '运行时注入认知适配段'])
console.log('settings page render ok')

/* ================= 2) 会话页签「人格」工作台 ================= */
const Tab = tabReg.comp
resetHooks()
fetchCalls.length = 0
tree = await renderComponent(Tab, { sessionId: 's1' }, 'tab-boot')
tree = await renderComponent(Tab, { sessionId: 's1' }, 'tab-loaded')
const tabText = assertText('tab-loaded', tree, [
  '人格蒸馏', '晚安闲聊', '日常', '保留 24 条', '查看判定',
  '蒸馏本会话', '参考机主认知卡 v2', '开始蒸馏',
  '性格 / 人设 / 语气', '保存并应用', '仅保存档案',
  '当前会话人设', '温和聊天对象', '全局认知卡 v2', '查看 / 纠正', '本会话', '档案库',
])
if (fetchCalls.some((c) => /\/api\/sessions(\?|$)/.test(c.url))) {
  console.error('tab should not fetch full session list', fetchCalls.map((c) => c.url))
  process.exit(1)
}
if (!fetchCalls.some((c) => c.method === 'GET' && c.url.includes('/sessions/s1/workbench'))) {
  console.error('tab did not call workbench endpoint')
  process.exit(1)
}
console.log('tab initial render ok, text length', tabText.length)

// 查看判定 → 片段预览与人工覆盖按钮
const judgeBtn = findButton(tree, '查看判定')
if (!judgeBtn.length || judgeBtn[0].props.disabled) {
  console.error('查看判定 button missing/disabled')
  process.exit(1)
}
await judgeBtn[0].props.onClick()
tree = await renderComponent(Tab, { sessionId: 's1' }, 'tab-judge')
assertText('tab-judge', tree, ['判定与片段预览', '仍按日常聊天纳入', '按任务型忽略', '恢复自动判定', '闲聊片段 · 保留', '任务片段 · 忽略', '帮我看下这个报错'])
console.log('judgement panel ok')

// 开始蒸馏 → 三栏自动填充、关系适配与证据
const startBtn = findButton(tree, '开始蒸馏')
if (!startBtn.length || startBtn[0].props.disabled) {
  console.error('开始蒸馏 button missing/disabled')
  process.exit(1)
}
await startBtn[0].props.onClick()
tree = await renderComponent(Tab, { sessionId: 's1' }, 'tab-distilled')
assertText('tab-distilled', tree, ['已参考机主认知卡 v2', '关系适配：', '分析样本：保留闲聊 24 条', '证据摘录', '重新蒸馏'])
const textareas = findNode(tree, (n) => n.type === 'textarea')
if (textareas.length !== 3) {
  console.error('expected 3 textareas, got', textareas.length)
  process.exit(1)
}
const values = textareas.map((n) => n.props.value)
if (values[0] !== '温和随性' || values[1] !== '平等聊天对象' || values[2] !== '短句口语') {
  console.error('distill did not fill fields:', values)
  process.exit(1)
}
const distillCall = fetchCalls.find((c) => c.method === 'POST' && c.url.includes('/distill'))
if (!distillCall || !distillCall.body || distillCall.body.sessionIds.length !== 1 || distillCall.body.sessionIds[0] !== 's1') {
  console.error('distill request body mismatch:', distillCall)
  process.exit(1)
}
if (distillCall.body.useCard !== true) {
  console.error('distill should default to useCard=true:', distillCall.body)
  process.exit(1)
}
console.log('distill flow ok, fields filled')

// 保存并应用 → POST /profiles + POST /bindings
const saveApplyBtn = findButton(tree, '保存并应用')
if (!saveApplyBtn.length || saveApplyBtn[0].props.disabled) {
  console.error('保存并应用 button missing/disabled')
  process.exit(1)
}
await saveApplyBtn[0].props.onClick()
tree = await renderComponent(Tab, { sessionId: 's1' }, 'tab-saved')
assertText('tab-saved', tree, ['并应用到当前会话'])
const profilePost = fetchCalls.find((c) => c.method === 'POST' && c.url.endsWith('/profiles'))
if (!profilePost || !profilePost.body.source.sessionIds.includes('s1') || !profilePost.body.source.cardRef || profilePost.body.source.cardRef.cardVersion !== 2) {
  console.error('profile create body mismatch:', profilePost)
  process.exit(1)
}
if (!profilePost.body.source.sampleStats || profilePost.body.personality !== '温和随性') {
  console.error('profile create missing sampleStats/personality:', profilePost.body)
  process.exit(1)
}
const bindingPost = fetchCalls.find((c) => c.method === 'POST' && c.url.endsWith('/bindings') && c.body && c.body.profileId === 'p-new')
if (!bindingPost || bindingPost.body.sessionId !== 's1' || bindingPost.body.enabled !== true) {
  console.error('binding request mismatch:', bindingPost)
  process.exit(1)
}
console.log('save-and-apply flow ok')

// 档案库子视图
const libTab = findNode(tree, (n) => n.type === 'button' && textOf(n).trim().startsWith('档案库'))
if (!libTab.length) {
  console.error('档案库 tab button missing')
  process.exit(1)
}
libTab[0].props.onClick()
tree = await renderComponent(Tab, { sessionId: 's1' }, 'tab-library')
assertText('tab-library', tree, ['温和聊天对象', '载入编辑', '导出全部 JSON', '当前会话使用中'])
const searchInput = findNode(tree, (n) => n.type === 'input' && n.props && n.props.placeholder === '搜索档案名称或三栏内容…')
if (!searchInput.length) {
  console.error('library search input missing')
  process.exit(1)
}
console.log('profile library view ok')

/* ================= 3) 任务型会话：解释与人工覆盖入口 ================= */
resetHooks()
fetchCalls.length = 0
tree = await renderComponent(Tab, { sessionId: 's-task' }, 'task-boot')
tree = await renderComponent(Tab, { sessionId: 's-task' }, 'task-loaded')
assertText('task-loaded', tree, ['排查报错', '任务型 · 忽略', '此会话被判定为任务型，不会进入人格采样。', '仍按日常聊天纳入', '当前会话人设', '未绑定'])
const taskStart = findButton(tree, '开始蒸馏')
if (!taskStart.length || !taskStart[0].props.disabled) {
  console.error('task session should disable 开始蒸馏')
  process.exit(1)
}
const taskOverride = findButton(tree, '仍按日常聊天纳入')
if (!taskOverride.length) {
  console.error('task session missing 仍按日常聊天纳入 button')
  process.exit(1)
}
await taskOverride[0].props.onClick()
tree = await renderComponent(Tab, { sessionId: 's-task' }, 'task-override')
const overrideCall = fetchCalls.find((c) => c.method === 'PATCH' && c.url.includes('/sessions/s-task/filter'))
if (!overrideCall || !overrideCall.body || overrideCall.body.override !== 'chat') {
  console.error('override request mismatch:', overrideCall)
  process.exit(1)
}
console.log('task session explanation + override ok')

/* ================= 4) 样本不足会话：展示门槛与人工纳入 ================= */
resetHooks()
fetchCalls.length = 0
tree = await renderComponent(Tab, { sessionId: 's-small' }, 'small-boot')
tree = await renderComponent(Tab, { sessionId: 's-small' }, 'small-loaded')
assertText('small-loaded', tree, ['样本不足', '可用日常闲聊不足：', '当前保留 3 条 / 机主 2 轮（需 ≥12 条且 ≥4 轮）', '查看判定与片段', '整体按日常聊天纳入'])
const smallStart = findButton(tree, '开始蒸馏')
if (!smallStart.length || !smallStart[0].props.disabled) {
  console.error('insufficient session should disable 开始蒸馏')
  process.exit(1)
}
console.log('insufficient session notice ok')

/* ================= 5) 无会话：空状态且不发请求 ================= */
resetHooks()
fetchCalls.length = 0
tree = await renderComponent(Tab, {}, 'no-session')
assertText('no-session', tree, ['开始一段对话后，可在这里为它设置人格', '未选择会话'])
if (fetchCalls.length !== 0) {
  console.error('no-session should not fetch:', fetchCalls)
  process.exit(1)
}
console.log('no-session empty state ok')

console.log('CLIENT RENDER CHECK PASSED')
