/**
 * 人格蒸馏插件 Client 端（v0.4 会话页签与工作台版）。
 *
 * 两个入口：
 *   - 会话页顶部 conversation.view 页签「人格」（id conv-persona，order 31）：单会话工作台；
 *   - DSH 设置页 settings.section「人格蒸馏」分区：多会话批处理与完整管理。
 * 由宿主 __ModuleLoader__ 加载，React 由宿主提供，无构建步骤。
 * 通过同源 HTTP 接口 /plugins/dsh-persona-distiller/api/* 与 Host 半通信。
 */
const personaDistillerFactory = (require) => {
  const React = require('react')
  const h = React.createElement
  const { useState, useEffect } = React

  /* ---- i18n：以中文原文为 key 的零依赖字典；默认 zh 原样返回，行为零漂移 ----
   * 语言来源（优先级）：window.__PD_LOCALE__ > <html lang> > 默认 zh。
   * 完整可校对字典见 locale/en-ui.json；新增语言只需在 HOST_LOCALES 注册一张同构表。 */
  const PD_EN = {
    '人格蒸馏': 'Persona Distiller', '人格蒸馏与机主认知卡': 'Persona Distiller & Owner Card',
    '机主认知卡': 'Owner Card', '人格': 'Persona', '性格': 'Personality', '人设': 'Persona', '语气': 'Tone',
    '档案库': 'Library', '关系适配': 'Relationship fit', '保存并应用': 'Save & apply',
    '仅保存档案': 'Save profile only', '开始蒸馏': 'Start distillation', '蒸馏本会话': 'Distill this chat',
    '重新蒸馏': 'Re-distill', '查看判定': 'View judgement', '查看判定与片段': 'View judgement & segments',
    '查看 / 纠正': 'View / correct', '当前会话人设': "This chat's persona", '当前会话': 'This chat',
    '未绑定': 'Not bound', '未选择会话': 'No chat selected', '未命名人设': 'Untitled persona',
    '导出全部 JSON': 'Export all JSON', '载入编辑': 'Load to edit', '搜索档案名称或三栏内容…': 'Search profiles…',
    '认知摘要': 'Summary', '历史版本': 'History', '运行时注入认知适配段': 'Inject adaptation section at runtime',
    '关系条件': 'Relationship condition', '证据摘录': 'Evidence', '修改': 'Edit', '删除': 'Delete',
    '取消': 'Cancel', '确定': 'OK',
    '开始一段对话后，可在这里为它设置人格': 'Start a chat, then set its persona here',
    '此会话被判定为任务型，不会进入人格采样。': 'This chat is judged as task-oriented and is excluded from persona sampling.',
    '仍按日常聊天纳入': 'Include as casual chat', '按任务型忽略': 'Ignore as task-oriented',
    '恢复自动判定': 'Reset to auto', '整体按日常聊天纳入': 'Include all as casual chat',
    '可用日常闲聊不足：': 'Not enough casual chat: ', '样本不足': 'Insufficient samples',
    '任务型 · 忽略': 'Task · ignored', '日常': 'Casual', '混合 · 取闲聊段': 'Mixed · casual part',
    '闲聊片段 · 保留': 'Casual segment · kept', '任务片段 · 忽略': 'Task segment · ignored',
    '中性片段 · 忽略': 'Neutral segment · ignored', '判定与片段预览': 'Judgement & segment preview',
    '性格 / 人设 / 语气': 'Personality / Persona / Tone', '机主认知卡 v': 'Owner Card v',
    '全局认知卡 v': 'Global card v', '参考机主认知卡': 'Use Owner Card',
    '参考机主认知卡 v': 'Use Owner Card v', '已参考机主认知卡 v': 'Used Owner Card v',
    '手动纠正': 'Correct manually', '分析样本：保留闲聊': 'Sample: kept casual ', '条': ' messages',
    '暂无可用人设档案': 'No saved personas yet', '暂无可用会话': 'No chats available',
    '已开启': 'On', '已关闭': 'Off', '锁定': 'Lock', '驳回': 'Reject', '恢复': 'Restore',
    '重新生成': 'Regenerate', '刷新': 'Refresh', '关闭': 'Close', '关闭提示': 'Dismiss',
    '复制会话 ID': 'Copy chat ID', '已复制': 'Copied', '全部': 'All', '可用': 'Usable',
    '日常聊天': 'Casual chat', '混合': 'Mixed', '任务型': 'Task', '更多': 'More',
    '读取会话': 'Reading chats', '清洗采样': 'Cleaning samples', '分析': 'Analyzing',
    '校验填充': 'Validating & filling', '可用': 'Usable', '全部': 'All',
  }
  const HOST_LOCALES = { en: PD_EN }
  const detectLocale = () => {
    try {
      const forced = globalThis.__PD_LOCALE__
      if (typeof forced === 'string') return forced.toLowerCase().slice(0, 2)
      const lang = (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) || ''
      return String(lang).toLowerCase().slice(0, 2)
    } catch {
      return ''
    }
  }
  const PD_LOCALE = detectLocale()
  const PD_DICT = HOST_LOCALES[PD_LOCALE] || null
  /** 翻译：中文原文 → 当前语言；未命中或中文环境原样返回。 */
  const t = (zh) => {
    if (!PD_DICT || typeof zh !== 'string') return zh
    // 精确命中优先
    if (PD_DICT[zh] !== undefined) return PD_DICT[zh]
    // 含动态后缀的文案：把字典里最长的 key 作为前缀替换（如「参考机主认知卡 v2」）
    let best = null
    for (const k of Object.keys(PD_DICT)) {
      if (zh.startsWith(k) && (!best || k.length > best.length)) best = k
    }
    return best ? PD_DICT[best] + zh.slice(best.length) : zh
  }

  const API = '/plugins/dsh-persona-distiller/api'
  const MAX_SELECT = 5
  const STEPS = [t('读取会话'), t('清洗采样'), t('分析'), t('校验填充')]
  const FIELD_LABEL = { personality: t('性格'), persona: t('人设'), tone: t('语气') }
  const FILTER_TABS = [
    { key: 'usable', label: t('可用') },
    { key: 'all', label: t('全部') },
    { key: 'chat', label: t('日常聊天') },
    { key: 'mixed', label: t('混合') },
    { key: 'task', label: t('任务型') },
    { key: 'insufficient', label: t('样本不足') },
  ]

  const request = async (sub, options = {}) => {
    const init = { method: options.method || 'GET', headers: {} }
    if (options.body !== undefined) {
      init.headers['content-type'] = 'application/json'
      init.body = JSON.stringify(options.body)
    }
    const res = await fetch(API + sub, init)
    let data = null
    try {
      data = await res.json()
    } catch {
      data = null
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || `请求失败（${res.status}）`)
      err.code = data && data.code
      err.status = res.status
      throw err
    }
    return data
  }

  const pad2 = (n) => String(n).padStart(2, '0')
  const fmtTime = (ts) => {
    if (!ts) return '—'
    const d = new Date(ts)
    if (Number.isNaN(d.getTime())) return '—'
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  }
  const clip = (text, max) => {
    const s = String(text || '').replace(/\s+/g, ' ').trim()
    return [...s].length > max ? `${[...s].slice(0, max - 1).join('')}…` : s
  }
  const charCount = (text) => [...String(text || '')].length
  const typeLabel = (label) => (label === 'chat' ? t('日常') : label === 'mixed' ? t('混合 · 取闲聊段') : label === 'task' ? t('任务型 · 忽略') : t('样本不足'))
  const typeBadgeClass = (label) => (label === 'chat' ? ' on' : label === 'task' ? ' warn' : label === 'insufficient' ? ' ins' : '')
  const segLabel = (seg) => (seg.label === 'chat' ? t('闲聊片段 · 保留') : seg.label === 'task' ? t('任务片段 · 忽略') : t('中性片段 · 忽略'))
  const EMPTY_DRAFT = { name: '', personality: '', persona: '', tone: '' }
  const EMPTY_META = { evidence: [], confidence: null, channel: '', model: '', fallbackReason: '', source: null, sampleStats: null, filterVersion: '', cardRef: null, cardInfluence: '' }

  const css = `
.pd-root { color: var(--pd-text); font-size: 13px; line-height: 1.6; max-width: 1120px; padding: 4px 2px 28px; }
.pd-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.pd-title { font-size: 18px; font-weight: 700; margin: 0 0 2px; }
.pd-sub { color: var(--pd-muted); font-size: 12px; margin: 0; }
.pd-badges { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.pd-badge { font-size: 11px; padding: 2px 7px; border-radius: 999px; border: 1px solid var(--pd-border); color: var(--pd-muted); white-space: nowrap; }
.pd-badge.on { border-color: var(--pd-accent); color: var(--pd-accent); }
.pd-badge.warn { border-color: var(--pd-warn); color: var(--pd-warn); }
.pd-grid { display: flex; gap: 14px; align-items: flex-start; flex-wrap: wrap; }
.pd-left { flex: 0 0 330px; max-width: 100%; }
.pd-right { flex: 1 1 500px; min-width: 300px; display: flex; flex-direction: column; gap: 12px; }
.pd-card { border: 1px solid var(--pd-border); border-radius: 10px; background: var(--pd-bg); padding: 12px; }
.pd-card h3 { margin: 0 0 8px; font-size: 13px; font-weight: 700; display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.pd-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pd-muted { color: var(--pd-muted); font-size: 12px; }
.pd-input, .pd-select, .pd-ta { width: 100%; box-sizing: border-box; font: inherit; color: inherit; background: var(--pd-bg); border: 1px solid var(--pd-border); border-radius: 8px; padding: 6px 8px; outline: none; }
.pd-input:focus, .pd-select:focus, .pd-ta:focus { border-color: var(--pd-accent); }
.pd-ta { min-height: 72px; resize: vertical; line-height: 1.6; }
.pd-field { margin-bottom: 10px; }
.pd-field-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; gap: 8px; }
.pd-label { font-weight: 700; font-size: 12.5px; }
.pd-hint { color: var(--pd-muted); font-size: 11px; }
.pd-btn { font: inherit; font-size: 12px; padding: 5px 10px; border: 1px solid var(--pd-border); border-radius: 7px; background: var(--pd-bg); color: inherit; cursor: pointer; white-space: nowrap; }
.pd-btn:hover:not(:disabled) { border-color: var(--pd-accent); color: var(--pd-accent); }
.pd-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.pd-btn.primary { background: var(--pd-accent); border-color: transparent; color: #fff; font-weight: 600; }
.pd-btn.primary:hover:not(:disabled) { color: #fff; filter: brightness(1.06); }
.pd-btn.danger:hover:not(:disabled) { border-color: var(--pd-danger); color: var(--pd-danger); }
.pd-btn.big { padding: 7px 16px; font-size: 13px; }
.pd-tabs { display: flex; gap: 5px; flex-wrap: wrap; margin-bottom: 8px; }
.pd-tab { font: inherit; font-size: 11.5px; padding: 3px 8px; border-radius: 999px; border: 1px solid var(--pd-border); background: var(--pd-bg); color: var(--pd-muted); cursor: pointer; white-space: nowrap; }
.pd-tab:hover { border-color: var(--pd-accent); color: var(--pd-accent); }
.pd-tab.on { border-color: var(--pd-accent); color: var(--pd-accent); font-weight: 700; background: var(--pd-hover); }
.pd-session-list { max-height: 500px; overflow: auto; margin-top: 8px; display: flex; flex-direction: column; gap: 4px; }
.pd-ws { font-size: 11px; font-weight: 700; color: var(--pd-muted); padding: 6px 2px 2px; }
.pd-session { display: flex; gap: 8px; align-items: flex-start; padding: 7px 8px; border: 1px solid transparent; border-radius: 8px; cursor: pointer; }
.pd-session:hover { background: var(--pd-hover); }
.pd-session.on { border-color: var(--pd-accent); background: var(--pd-hover); }
.pd-session.off { opacity: 0.62; cursor: not-allowed; }
.pd-session input { margin-top: 3px; }
.pd-session-main { min-width: 0; flex: 1; }
.pd-session-title { font-weight: 600; font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pd-session-meta { color: var(--pd-muted); font-size: 11px; display: flex; gap: 5px; flex-wrap: wrap; align-items: center; margin-top: 2px; }
.pd-tag { font-size: 10.5px; padding: 0 5px; border-radius: 4px; border: 1px solid var(--pd-border); color: var(--pd-muted); white-space: nowrap; }
.pd-tag.on { border-color: var(--pd-accent); color: var(--pd-accent); }
.pd-tag.warn { border-color: var(--pd-warn); color: var(--pd-warn); }
.pd-tag.ins { border-color: #9aa4b2; color: #5b6675; }
.pd-tag.link { cursor: pointer; }
.pd-tag.link:hover { border-color: var(--pd-accent); color: var(--pd-accent); }
.pd-persona-line { display: flex; gap: 8px; margin: 4px 0; font-size: 12.5px; }
.pd-persona-key { flex: 0 0 34px; color: var(--pd-muted); }
.pd-persona-val { flex: 1; min-width: 0; word-break: break-word; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.pd-progress { display: flex; gap: 6px; margin: 6px 0 2px; flex-wrap: wrap; }
.pd-step { font-size: 11px; padding: 2px 7px; border-radius: 999px; border: 1px solid var(--pd-border); color: var(--pd-muted); }
.pd-step.on { border-color: var(--pd-accent); color: var(--pd-accent); font-weight: 700; }
.pd-step.done { border-color: var(--pd-success); color: #2e7d32; }
.pd-msg { padding: 7px 10px; border-radius: 8px; font-size: 12.5px; border: 1px solid var(--pd-border); margin-bottom: 10px; }
.pd-msg.ok { border-color: var(--pd-success); background: rgba(46, 125, 50, 0.08); color: var(--pd-success); }
.pd-msg.err { border-color: var(--pd-danger); background: rgba(192, 57, 43, 0.08); color: var(--pd-danger); }
.pd-msg.info { border-color: var(--pd-accent); background: rgba(47, 143, 216, 0.08); }
.pd-actions { margin-top: 8px; }
.pd-archive { border: 1px solid var(--pd-border); border-radius: 8px; padding: 9px 10px; margin-top: 8px; }
.pd-archive-line { font-size: 12px; margin: 2px 0; word-break: break-word; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.pd-archive-line b { font-weight: 600; }
.pd-details { margin-top: 8px; font-size: 12px; }
.pd-details summary { cursor: pointer; color: var(--pd-muted); }
.pd-details ul { margin: 6px 0 0; padding-left: 18px; }
.pd-details li { margin-bottom: 3px; word-break: break-word; }
.pd-seg { border: 1px solid var(--pd-border); border-radius: 8px; padding: 6px 8px; margin-top: 6px; }
.pd-seg[open] { background: var(--pd-bg); }
.pd-seg summary { cursor: pointer; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; list-style: none; }
.pd-seg summary::-webkit-details-marker { display: none; }
.pd-seg-line { font-size: 12px; margin: 5px 0 0; word-break: break-word; line-height: 1.55; }
.pd-seg-line b { font-weight: 600; }
.pd-warn-line { color: var(--pd-warn); font-size: 12px; line-height: 1.55; }
.pd-empty { color: var(--pd-muted); font-size: 12px; padding: 6px 0; }
.pd-applied { margin-top: 12px; }
.pd-applied-row { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-top: 1px solid var(--pd-border); flex-wrap: wrap; }
.pd-applied-row:first-of-type { border-top: none; }
.pd-grow { flex: 1; min-width: 160px; }
.pd-dot { width: 7px; height: 7px; border-radius: 50%; background: #9aa4b2; display: inline-block; margin-right: 4px; }
.pd-dot.on { background: var(--pd-success); }
.pd-count { font-weight: 400; color: var(--pd-muted); font-size: 11px; }
.pd-maintab { font-size: 13px; padding: 6px 14px; border-radius: 8px; }
.pd-dim-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 8px; margin-top: 8px; }
.pd-owner-dim { border: 1px solid var(--pd-border); border-radius: 8px; padding: 9px 10px; }
.pd-switch-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 0; border-top: 1px solid var(--pd-border); flex-wrap: wrap; }
.pd-switch-row:first-of-type { border-top: none; }
.pd-summary-box { border: 1px solid var(--pd-border); border-radius: 8px; padding: 8px 10px; margin: 6px 0; font-size: 12.5px; line-height: 1.6; }
`

  function PersonaDistillerPage() {
    const [booting, setBooting] = useState(true)
    const [loadError, setLoadError] = useState('')
    const [state, setState] = useState(null)
    const [sessions, setSessions] = useState([])
    const [workspaces, setWorkspaces] = useState([])
    const [wsFilter, setWsFilter] = useState('all')
    const [typeFilter, setTypeFilter] = useState('usable')
    const [query, setQuery] = useState('')
    const [selected, setSelected] = useState([])
    const [draft, setDraft] = useState(EMPTY_DRAFT)
    const [meta, setMeta] = useState(EMPTY_META)
    const [currentProfileId, setCurrentProfileId] = useState(null)
    const [dirty, setDirty] = useState(false)
    const [busy, setBusy] = useState('')
    const [stage, setStage] = useState(-1)
    const [message, setMessage] = useState(null)
    const [judgement, setJudgement] = useState(null)
    const [judgementBusy, setJudgementBusy] = useState(null)
    const [tab, setTab] = useState('distill')
    const [owner, setOwner] = useState(null)
    const [ownerBusy, setOwnerBusy] = useState('')
    const [useCard, setUseCard] = useState(true)
    const [editingDim, setEditingDim] = useState(null)
    const [editValue, setEditValue] = useState('')

    const notify = (kind, text) => setMessage({ kind, text })

    const refreshState = async () => {
      const [st, ss, oc] = await Promise.all([request('/state'), request('/sessions'), request('/owner-card')])
      setState(st)
      setSessions(Array.isArray(ss.sessions) ? ss.sessions : [])
      setWorkspaces(Array.isArray(ss.workspaces) ? ss.workspaces : [])
      setOwner(oc)
      return st
    }

    const loadAll = async () => {
      setBooting(true)
      setLoadError('')
      try {
        const [st, ss, oc] = await Promise.all([request('/state'), request('/sessions'), request('/owner-card')])
        setState(st)
        setSessions(Array.isArray(ss.sessions) ? ss.sessions : [])
        setWorkspaces(Array.isArray(ss.workspaces) ? ss.workspaces : [])
        setOwner(oc)
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : String(err))
      } finally {
        setBooting(false)
      }
    }

    useEffect(() => {
      loadAll()
    }, [])

    useEffect(() => {
      if (busy !== 'distill') return undefined
      setStage(0)
      const timers = [
        setTimeout(() => setStage(1), 600),
        setTimeout(() => setStage(2), 1300),
        setTimeout(() => setStage(3), 2100),
      ]
      return () => timers.forEach((t) => clearTimeout(t))
    }, [busy])

    const profiles = (state && state.profiles) || []
    const bindings = (state && state.bindings) || {}
    const settings = (state && state.settings) || {}
    const llm = (state && state.llm) || { available: false, model: '检测中', useLlm: true }
    const ownerCard = owner && owner.card ? owner.card : null
    const ownerStatus = (state && state.ownerCard) || owner || {}
    const ownerEnabled = owner ? owner.enabled !== false : ownerStatus.enabled !== false
    const ownerUsable = Boolean(ownerCard && owner && owner.usable)
    const ownerInjection = owner ? owner.injectionEnabled !== false : ownerStatus.injectionEnabled !== false
    const ownerMinConfidence = Number(owner && owner.minConfidence) || Number(settings.ownerCardMinConfidence) || 0.55
    const ownerMaxChars = Number(owner && owner.maxChars) || Number(settings.ownerCardMaxChars) || 300
    const ownerRefreshHint = owner && owner.refreshHint != null && Number.isFinite(Number(owner.refreshHint)) ? Number(owner.refreshHint) : (Number(settings.ownerCardRefreshHint) || 30)
    const ownerMinMessages = Number(owner && owner.minOwnerMessages) || Number(settings.ownerCardMinOwnerMessages) || 10
    const ownerNewCount = Number(owner && owner.newOwnerMessagesSinceBuild) || 0
    const filterOn = settings.filterEnabled !== false
    const minChatMessages = Number(settings.minChatMessages) || 12
    const minUserTurns = Number(settings.minUserTurns) || 4
    const profilesById = new Map(profiles.map((p) => [p.id, p]))
    const currentProfile = currentProfileId ? profilesById.get(currentProfileId) : null
    const applied = Object.entries(bindings)
      .map(([sid, b]) => ({
        sid,
        profileId: b.profileId,
        enabled: b.enabled !== false,
        appliedAt: b.appliedAt || 0,
        profile: profilesById.get(b.profileId),
        session: sessions.find((s) => s.sessionId === sid),
      }))
      .sort((a, b) => b.appliedAt - a.appliedAt)
    const boundCountForCurrent = currentProfile ? applied.filter((a) => a.profileId === currentProfile.id).length : 0

    const selectableOf = (s) => {
      if (!s || !s.readable || s.messageCount === 0) return false
      if (!filterOn) return true
      if (s.label === 'task') return false
      return (s.keptMessageCount || 0) > 0 || s.override === 'chat'
    }

    const tabCounts = { usable: 0, all: sessions.length, chat: 0, mixed: 0, task: 0, insufficient: 0 }
    for (const s of sessions) {
      if (s.label === 'chat' || s.label === 'mixed') tabCounts.usable += 1
      if (Object.prototype.hasOwnProperty.call(tabCounts, s.label)) tabCounts[s.label] += 1
    }

    const lowerQuery = query.trim().toLowerCase()
    const visibleSessions = sessions.filter((s) => {
      if (wsFilter !== 'all' && s.workspaceDir !== wsFilter) return false
      if (typeFilter === 'usable') {
        if (!(s.label === 'chat' || s.label === 'mixed')) return false
      } else if (typeFilter !== 'all' && s.label !== typeFilter) return false
      if (!lowerQuery) return true
      return `${s.title} ${s.preview} ${s.workspaceName} ${s.label || ''} ${s.filterReason || ''} ${s.sessionId}`.toLowerCase().includes(lowerQuery)
    })
    const sessionGroups = []
    for (const s of visibleSessions) {
      let group = sessionGroups.find((g) => g.key === s.workspaceDir)
      if (!group) {
        group = { key: s.workspaceDir, name: s.workspaceName || s.workspaceDir, items: [] }
        sessionGroups.push(group)
      }
      group.items.push(s)
    }

    const selectedSessions = selected.map((sid) => sessions.find((s) => s.sessionId === sid)).filter(Boolean)
    const selectedKeptMessages = selectedSessions.reduce((n, s) => n + (s.keptMessageCount || 0), 0)
    const selectedKeptTurns = selectedSessions.reduce((n, s) => n + (s.keptUserTurns || 0), 0)
    const selectedSkipped = selectedSessions.filter((s) => s.label === 'task').length
    const selectionInsufficient = filterOn && selectedSessions.length > 0 && (selectedKeptMessages < minChatMessages || selectedKeptTurns < minUserTurns)
    const canDistill = busy === '' && selected.length > 0 && (!filterOn || !selectionInsufficient)

    const toggleSession = (sessionId) => {
      setSelected((prev) => {
        if (prev.includes(sessionId)) return prev.filter((x) => x !== sessionId)
        if (prev.length >= MAX_SELECT) {
          notify('info', `单次最多选择 ${MAX_SELECT} 个会话，可先取消部分勾选。`)
          return prev
        }
        return [...prev, sessionId]
      })
    }

    const selectCurrentList = () => {
      const ids = visibleSessions.filter((s) => selectableOf(s)).map((s) => s.sessionId)
      const merged = selected.slice()
      for (const id of ids) {
        if (merged.length >= MAX_SELECT) break
        if (!merged.includes(id)) merged.push(id)
      }
      setSelected(merged)
    }

    const openJudgement = async (event, s) => {
      if (event && event.stopPropagation) event.stopPropagation()
      if (!s.readable) return
      setJudgementBusy(s.sessionId)
      try {
        const r = await request(`/sessions/${encodeURIComponent(s.sessionId)}/segments`)
        setJudgement(r)
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setJudgementBusy(null)
      }
    }

    const applyOverrideToSession = async (sessionId, override) => {
      if (busy) return
      setBusy('override')
      try {
        await request(`/sessions/${encodeURIComponent(sessionId)}/filter`, { method: 'PATCH', body: { override } })
        if (override === 'task') setSelected((prev) => prev.filter((id) => id !== sessionId))
        await refreshState()
        try {
          const r = await request(`/sessions/${encodeURIComponent(sessionId)}/segments`)
          setJudgement(r)
        } catch {
          setJudgement(null)
        }
        if (override === 'chat') notify('ok', '已人工纳入该会话（强制整会话）：蒸馏时按全部消息取样，并在结果中标注“人工纳入”。')
        else if (override === 'task') notify('ok', '已人工忽略该会话：不再参与任何蒸馏，并已从已选中移除。')
        else notify('ok', '已恢复自动判定。')
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setBusy('')
      }
    }

    const updateField = (key, value) => {
      setDraft((d) => ({ ...d, [key]: value }))
      setDirty(true)
    }

    const clearEditor = () => {
      setDraft(EMPTY_DRAFT)
      setMeta(EMPTY_META)
      setCurrentProfileId(null)
      setDirty(false)
      setJudgement(null)
      setMessage(null)
    }

    const editProfile = (p) => {
      setDraft({ name: p.name || '', personality: p.personality || '', persona: p.persona || '', tone: p.tone || '' })
      setMeta({
        evidence: Array.isArray(p.evidence) ? p.evidence : [],
        confidence: typeof p.confidence === 'number' ? p.confidence : null,
        channel: (p.source && p.source.channel) || 'rule',
        model: (p.source && p.source.model) || '',
        fallbackReason: '',
        source: p.source || null,
        sampleStats: (p.source && p.source.sampleStats) || null,
        filterVersion: (p.source && p.source.filterVersion) || '',
        cardRef: (p.source && p.source.cardRef) || null,
        cardInfluence: ((p.source && p.source.cardRef) || {}).influence || '',
      })
      setCurrentProfileId(p.id)
      setDirty(false)
      setMessage(null)
    }

    const runDistill = async () => {
      if (busy) return
      if (selected.length === 0) {
        notify('err', '请先在左侧勾选至少一个会话，再点击“开始蒸馏”。')
        return
      }
      if (filterOn && selectionInsufficient) {
        notify('err', `可用日常闲聊不足：当前保留 ${selectedKeptMessages} 条 / 用户 ${selectedKeptTurns} 轮（需≥${minChatMessages}条且≥${minUserTurns}轮）。请改选日常聊天会话，或在“判定”中人工纳入。`)
        return
      }
      setBusy('distill')
      setMessage({ kind: 'info', text: `正在读取 ${selected.length} 个会话并蒸馏（仅保留日常闲聊片段），请稍候……` })
      try {
        const r = await request('/distill', {
          method: 'POST',
          body: { sessionIds: selected, useLlm: llm.available ? true : false, useCard },
        })
        setDraft({ name: '', personality: r.personality || '', persona: r.persona || '', tone: r.tone || '' })
        setMeta({
          evidence: Array.isArray(r.evidence) ? r.evidence : [],
          confidence: typeof r.confidence === 'number' ? r.confidence : null,
          channel: r.channel || 'rule',
          model: r.model || '',
          fallbackReason: r.fallbackReason || '',
          sampleStats: r.sampleStats || null,
          filterVersion: r.filterVersion || '',
          cardRef: r.cardRef || null,
          cardInfluence: r.cardInfluence || '',
          source: {
            sessionIds: selected.slice(),
            sessionTitle: (r.sessions && r.sessions[0] && r.sessions[0].title) || '',
            channel: r.channel || 'rule',
            model: r.model || '',
            cardRef: r.cardRef || null,
          },
        })
        setCurrentProfileId(null)
        setDirty(true)
        const channelText = r.channel === 'llm' ? 'LLM 分析' : '规则生成'
        const fallbackText = r.fallbackReason ? `（${r.fallbackReason}）` : ''
        const sampleText = r.sampleStats && r.sampleStats.filtered
          ? `已保留闲聊 ${r.sampleStats.keptMessages} 条，忽略任务内容 ${r.sampleStats.ignoredMessages} 条。`
          : ''
        const cardText = r.cardRef && r.cardRef.applied
          ? `已参考机主认知卡 v${r.cardRef.cardVersion}${r.cardInfluence ? `（${r.cardInfluence}）` : ''}。`
          : r.cardRef && r.cardRef.reason
            ? `未参考认知卡：${r.cardRef.reason}。`
            : ''
        notify('ok', `蒸馏完成：已通过${channelText}自动填充性格 / 人设 / 语气三栏，${sampleText}${cardText}请确认或编辑后保存。${fallbackText}`)
        await refreshState().catch(() => {})
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setBusy('')
      }
    }

    const validateDraft = () => {
      if (!draft.personality.trim() && !draft.persona.trim() && !draft.tone.trim()) {
        return '性格、人设、语气不能全部为空：请先蒸馏或手动填写。'
      }
      return ''
    }

    const persistDraft = async () => {
      const invalid = validateDraft()
      if (invalid) {
        notify('err', invalid)
        return null
      }
      const selectedTitles = selected
        .map((sid) => (sessions.find((s) => s.sessionId === sid) || {}).title)
        .filter(Boolean)
      const body = {
        name: draft.name,
        personality: draft.personality,
        persona: draft.persona,
        tone: draft.tone,
        evidence: meta.evidence || [],
        confidence: meta.confidence == null ? 0.5 : meta.confidence,
        source: {
          sessionIds: selected.length ? selected.slice() : ((meta.source && meta.source.sessionIds) || []),
          sessionTitle:
            (selectedTitles.length ? selectedTitles[0] : '') ||
            (meta.source && meta.source.sessionTitle) ||
            '',
          channel: meta.channel || 'rule',
          model: meta.model || '',
          sampleStats: meta.sampleStats || null,
          filterVersion: meta.filterVersion || (state && state.filterVersion) || '',
          ...(meta.cardRef ? { cardRef: meta.cardRef } : {}),
        },
      }
      const res = currentProfileId
        ? await request(`/profiles/${encodeURIComponent(currentProfileId)}`, { method: 'PATCH', body })
        : await request('/profiles', { method: 'POST', body })
      const profile = res.profile
      setCurrentProfileId(profile.id)
      setDraft((d) => ({ ...d, name: profile.name }))
      setDirty(false)
      return profile
    }

    const onSave = async () => {
      if (busy) return
      setBusy('save')
      try {
        const profile = await persistDraft()
        if (profile) {
          await refreshState()
          notify('ok', `已保存人设档案「${profile.name}」`)
        }
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setBusy('')
      }
    }

    const bindToSelected = async (profile) => {
      if (selected.length === 0) {
        notify('err', '请先在左侧勾选要应用人设的会话。')
        return false
      }
      for (const sid of selected) {
        await request('/bindings', {
          method: 'POST',
          body: { sessionId: sid, profileId: profile.id, enabled: true },
        })
      }
      await refreshState()
      return true
    }

    const onSaveAndApply = async () => {
      if (busy) return
      if (selected.length === 0) {
        notify('err', '请先在左侧勾选要应用人设的会话，再点击“保存并应用”。')
        return
      }
      setBusy('save')
      try {
        const profile = await persistDraft()
        if (!profile) return
        await bindToSelected(profile)
        notify('ok', `已保存「${profile.name}」并应用到 ${selected.length} 个会话；未选中的会话不受影响。`)
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setBusy('')
      }
    }

    const applyProfile = async (profile) => {
      if (busy) return
      if (selected.length === 0) {
        notify('err', '请先在左侧勾选要应用人设的会话。')
        return
      }
      setBusy('apply')
      try {
        const ok = await bindToSelected(profile)
        if (ok) notify('ok', `已将「${profile.name}」应用到 ${selected.length} 个会话；未选中的会话不受影响。`)
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setBusy('')
      }
    }

    const toggleBinding = async (item) => {
      if (busy) return
      setBusy('bind')
      try {
        await request('/bindings', {
          method: 'POST',
          body: { sessionId: item.sid, profileId: item.profileId, enabled: !item.enabled },
        })
        await refreshState()
        notify('ok', !item.enabled ? '已恢复该会话的人设注入。' : '已暂停该会话的人设注入（绑定保留）。')
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setBusy('')
      }
    }

    const unbind = async (item) => {
      if (busy) return
      setBusy('bind')
      try {
        await request(`/bindings/${encodeURIComponent(item.sid)}`, { method: 'DELETE' })
        await refreshState()
        notify('ok', '已解除该会话的人设绑定，提示词恢复原状。')
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setBusy('')
      }
    }

    const deleteProfile = async (p) => {
      if (busy) return
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        const ok = window.confirm(`删除人设档案「${p.name}」？关联的会话绑定也会一起解除。`)
        if (!ok) return
      }
      setBusy('delete')
      try {
        await request(`/profiles/${encodeURIComponent(p.id)}`, { method: 'DELETE' })
        const st = await refreshState()
        if (currentProfileId === p.id) clearEditor()
        const removed = Object.keys(st.bindings || {}).length
        notify('ok', `已删除档案「${p.name}」，当前剩余 ${removed} 个已绑定会话。`)
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setBusy('')
      }
    }

    const renameProfile = async (p) => {
      if (busy) return
      if (typeof window === 'undefined' || typeof window.prompt !== 'function') return
      const next = window.prompt('新的人设名称', p.name)
      if (!next || !next.trim() || next.trim() === p.name) return
      setBusy('rename')
      try {
        await request(`/profiles/${encodeURIComponent(p.id)}`, { method: 'PATCH', body: { name: next.trim() } })
        await refreshState()
        if (currentProfileId === p.id) setDraft((d) => ({ ...d, name: next.trim() }))
        notify('ok', `已重命名为「${next.trim()}」。`)
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setBusy('')
      }
    }

    const exportAll = async () => {
      if (busy) return
      setBusy('export')
      try {
        const data = await request('/export')
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = 'persona-distiller-profiles.json'
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        notify('ok', '已导出全部人设档案、绑定关系与人工过滤覆盖。')
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setBusy('')
      }
    }

    const refreshOwner = async () => {
      const [oc, st] = await Promise.all([request('/owner-card'), request('/state')])
      setOwner(oc)
      setState(st)
      return oc
    }

    const runOwnerBuild = async () => {
      if (ownerBusy) return
      setOwnerBusy('build')
      try {
        const r = await request('/owner-card/build', {
          method: 'POST',
          body: { sessionIds: selected, useLLM: llm.available ? true : false },
        })
        await refreshOwner()
        const activeDims = (r.card.dimensions || []).filter((d) => d.status === 'active' && d.value).length
        const channelText = r.card.channel === 'llm' ? 'LLM 分析' : '规则统计'
        const fallbackText = r.card.fallbackReason ? `（${r.card.fallbackReason}）` : ''
        const sensitiveText = r.skippedSensitive ? `，已跳过敏感句 ${r.skippedSensitive} 处` : ''
        notify('ok', `机主认知卡已${ownerCard ? '更新' : '生成'}：v${r.card.cardVersion}，${activeDims} 个维度有结论，${channelText}${fallbackText}${sensitiveText}。请查看证据，必要时编辑、锁定或驳回。`)
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setOwnerBusy('')
      }
    }

    const patchOwnerCard = async (body, okText) => {
      if (ownerBusy) return
      setOwnerBusy('patch')
      try {
        await request('/owner-card', { method: 'PATCH', body })
        await refreshOwner()
        if (okText) notify('ok', okText)
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setOwnerBusy('')
      }
    }

    const startEditDim = (dim) => {
      setEditingDim(dim.id)
      setEditValue(dim.value || '')
    }

    const saveEditDim = async (dim) => {
      if (!editValue.trim()) {
        notify('err', '维度内容不能为空；如需停用该维度，请点“这不像我”驳回。')
        return
      }
      await patchOwnerCard({ dimensions: [{ id: dim.id, value: editValue.trim() }] }, `已保存「${dim.name}」的修改，并锁定为你的表述。`)
      setEditingDim(null)
    }

    const toggleLockDim = async (dim) => {
      await patchOwnerCard(
        { dimensions: [{ id: dim.id, locked: !dim.locked }] },
        dim.locked ? `已取消锁定「${dim.name}」。` : `已锁定「${dim.name}」：置信度按人工确认计 0.95，自动更新不会覆盖。`,
      )
    }

    const rejectDim = async (dim) => {
      await patchOwnerCard(
        { dimensions: [{ id: dim.id, status: 'rejected' }] },
        `已驳回「${dim.name}」：该维度不再进入摘要、蒸馏条件与对话适配，重新生成也不会自动恢复。`,
      )
    }

    const restoreDim = async (dim) => {
      await patchOwnerCard(
        { dimensions: [{ id: dim.id, status: 'active' }] },
        dim.prevValue ? `已恢复「${dim.name}」为驳回前的结论。` : `已恢复「${dim.name}」为待判断：请编辑填写，或重新生成认知卡。`,
      )
    }

    const editOwnerSummary = async () => {
      if (!ownerCard || ownerBusy) return
      if (typeof window === 'undefined' || typeof window.prompt !== 'function') return
      const next = window.prompt('认知卡摘要（最多 80 字，仅作相处提示）', ownerCard.summary || '')
      if (next === null || next.trim() === (ownerCard.summary || '')) return
      await patchOwnerCard({ summary: next.trim() }, '已更新认知卡摘要。')
    }

    const deleteOwnerCard = async () => {
      if (ownerBusy) return
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        const ok = window.confirm('删除机主认知卡？删除后，对话将不再参考你的聊天偏好与适配提示；已保存的人设档案不受影响；历史快照也会一并清除。')
        if (!ok) return
      }
      setOwnerBusy('delete')
      try {
        await request('/owner-card', { method: 'DELETE' })
        await refreshOwner()
        setEditingDim(null)
        notify('ok', '已删除机主认知卡，运行时适配提示已移除；已保存的人设档案保持不变。')
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setOwnerBusy('')
      }
    }

    const restoreOwnerVersion = async (version) => {
      if (ownerBusy) return
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        const ok = window.confirm(`回滚到认知卡 v${version}？回滚会生成一个新版本，当前版本会保留在历史中。`)
        if (!ok) return
      }
      setOwnerBusy('restore')
      try {
        const r = await request('/owner-card/restore', { method: 'POST', body: { cardVersion: version } })
        await refreshOwner()
        notify('ok', `已恢复认知卡 v${version} 的内容，当前版本 v${r.card.cardVersion}。`)
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setOwnerBusy('')
      }
    }

    const changeOwnerSetting = async (key, value) => {
      if (ownerBusy) return
      setOwnerBusy('setting')
      try {
        await request('/owner-card/settings', { method: 'PATCH', body: { [key]: value } })
        await refreshOwner()
        if (key === 'ownerCardEnabled') notify('ok', value ? '已启用机主认知卡。' : '已关闭机主认知卡：入口隐藏，蒸馏与注入全部回退 v0.2 行为（数据保留）。')
        else if (key === 'ownerCardInjection') notify('ok', value ? '已开启运行时认知适配注入段。' : '已关闭运行时认知适配注入段：系统提示词只保留人设段。')
      } catch (err) {
        notify('err', err instanceof Error ? err.message : String(err))
      } finally {
        setOwnerBusy('')
      }
    }

    const canSave = busy === '' && (draft.personality.trim() !== '' || draft.persona.trim() !== '' || draft.tone.trim() !== '')

    const renderTextarea = (key, label, hint, max) =>
      h('div', { className: 'pd-field', key },
        h('div', { className: 'pd-field-head' },
          h('span', { className: 'pd-label' }, label),
          h('span', { className: 'pd-hint' }, hint)
        ),
        h('textarea', {
          className: 'pd-ta',
          value: draft[key],
          maxLength: max,
          placeholder: `点击“开始蒸馏”自动填充，也可以直接在这里编辑……`,
          onChange: (e) => updateField(key, e.target.value),
        }),
        h('div', { className: 'pd-field-head', style: { marginTop: '3px', marginBottom: 0 } },
          h('span', { className: 'pd-hint' }, ' '),
          h('span', { className: 'pd-hint' }, `${charCount(draft[key])} / ${max}`)
        )
      )

    const renderSession = (s) => {
      const checked = selected.includes(s.sessionId)
      const binding = bindings[s.sessionId]
      const boundProfile = binding ? profilesById.get(binding.profileId) : null
      const label = s.label || 'insufficient'
      const disabled = !selectableOf(s)
      const overridden = s.override && s.override !== 'auto'
      const countText =
        label === 'task'
          ? `已忽略 · 共 ${s.messageCount} 条`
          : label === 'insufficient'
            ? `闲聊 ${s.keptMessageCount} 条（不足）· 共 ${s.messageCount} 条`
            : `保留闲聊 ${s.keptMessageCount} / 共 ${s.messageCount} 条`
      return h('div', {
        key: s.sessionId,
        className: `pd-session${checked ? ' on' : ''}${disabled ? ' off' : ''}`,
        title: `${s.preview || s.title}${s.filterReason ? `\n判定：${s.filterReason}` : ''}`,
        onClick: () => { if (!disabled) toggleSession(s.sessionId) },
      },
        h('input', {
          type: 'checkbox',
          checked,
          disabled,
          onChange: (e) => { e.stopPropagation(); if (!disabled) toggleSession(s.sessionId) },
          onClick: (e) => e.stopPropagation(),
        }),
        h('div', { className: 'pd-session-main' },
          h('div', { className: 'pd-session-title' }, s.title || s.sessionId),
          h('div', { className: 'pd-session-meta' },
            h('span', { className: `pd-tag${typeBadgeClass(label)}` }, typeLabel(label)),
            overridden ? h('span', { className: 'pd-tag warn' }, s.override === 'chat' ? '人工纳入' : '人工忽略') : null,
            h('span', null, countText),
            h('span', null, fmtTime(s.updatedAt)),
            boundProfile
              ? h('span', { className: `pd-tag${binding.enabled !== false ? ' on' : ''}` }, `${binding.enabled !== false ? '已应用' : '已暂停'} · ${boundProfile.name}`)
              : null,
            s.readable
              ? h('span', { className: 'pd-tag link', onClick: (e) => openJudgement(e, s) }, judgementBusy === s.sessionId ? '判定中…' : '判定')
              : null
          )
        )
      )
    }

    const renderArchive = (p) => {
      const source = p.source || {}
      const channelText = source.channel === 'llm' ? 'LLM 分析' : '规则生成'
      const confText = typeof p.confidence === 'number' ? p.confidence.toFixed(2) : '—'
      const stats = source.sampleStats
      return h('div', { className: 'pd-archive', key: p.id },
        h('div', { className: 'pd-row', style: { justifyContent: 'space-between' } },
          h('strong', null, p.name),
          h('span', { className: 'pd-muted' }, fmtTime(p.updatedAt))
        ),
        h('div', { className: 'pd-archive-line' }, h('b', null, '性格：'), p.personality || '—'),
        h('div', { className: 'pd-archive-line' }, h('b', null, '人设：'), p.persona || '—'),
        h('div', { className: 'pd-archive-line' }, h('b', null, '语气：'), p.tone || '—'),
        h('div', { className: 'pd-muted', style: { marginTop: '4px' } },
          `来源：${source.sessionTitle || '—'} · ${channelText}${source.model ? `（${source.model}）` : ''} · 置信度 ${confText}${source.cardRef && source.cardRef.applied ? ` · 认知卡 v${source.cardRef.cardVersion}` : ''}`
        ),
        source.cardRef && source.cardRef.applied && source.cardRef.influence
          ? h('div', { className: 'pd-muted' }, `关系适配：${source.cardRef.influence}`)
          : null,
        stats && stats.filtered !== false
          ? h('div', { className: 'pd-muted' }, `样本：保留日常闲聊 ${stats.keptMessages || 0} 条，忽略任务内容 ${stats.ignoredMessages || 0} 条`)
          : null,
        h('div', { className: 'pd-row pd-actions' },
          h('button', {
            className: 'pd-btn primary',
            disabled: busy !== '' || selected.length === 0,
            onClick: () => applyProfile(p),
          }, selected.length ? `应用到已选会话（${selected.length}）` : '应用到已选会话'),
          h('button', { className: 'pd-btn', disabled: busy !== '', onClick: () => editProfile(p) }, '编辑'),
          h('button', { className: 'pd-btn', disabled: busy !== '', onClick: () => renameProfile(p) }, '重命名'),
          h('button', { className: 'pd-btn danger', disabled: busy !== '', onClick: () => deleteProfile(p) }, '删除')
        )
      )
    }

    if (booting) {
      return h('div', { className: 'pd-root' },
        h('style', null, STYLES),
        h('div', { className: 'pd-card' }, h('div', { className: 'pd-empty' }, '正在加载人格蒸馏…'))
      )
    }

    if (loadError) {
      return h('div', { className: 'pd-root' },
        h('style', null, STYLES),
        h('div', { className: 'pd-head' },
          h('div', null,
            h('div', { className: 'pd-title' }, '人格蒸馏'),
            h('p', { className: 'pd-sub' }, '选择会话 → 开始蒸馏（仅日常闲聊）→ 自动填充性格 / 人设 / 语气 → 按会话应用')
          )
        ),
        h('div', { className: 'pd-msg err' }, `加载失败：${loadError}`),
        h('button', { className: 'pd-btn', onClick: loadAll }, '重新加载')
      )
    }

    const sessionCard = h('div', { className: 'pd-card' },
      h('h3', null,
        '会话列表',
        h('span', { className: 'pd-count' }, `${visibleSessions.length} / ${sessions.length}`)
      ),
      h('div', { className: 'pd-tabs' },
        FILTER_TABS.map((t) =>
          h('button', {
            key: t.key,
            className: `pd-tab${typeFilter === t.key ? ' on' : ''}`,
            onClick: () => setTypeFilter(t.key),
          }, `${t.label} · ${tabCounts[t.key] || 0}`)
        )
      ),
      h('div', { className: 'pd-row', style: { marginBottom: '6px' } },
        h('select', {
          className: 'pd-select',
          style: { flex: '1 1 140px', width: 'auto' },
          value: wsFilter,
          onChange: (e) => setWsFilter(e.target.value),
        },
          h('option', { value: 'all' }, '全部工作区'),
          workspaces.map((w) => h('option', { key: w.id, value: w.id }, `${w.name}（${w.count}）`))
        ),
        h('input', {
          className: 'pd-input',
          style: { flex: '1 1 120px', width: 'auto' },
          value: query,
          placeholder: '搜索标题 / 原因 / 内容',
          onChange: (e) => setQuery(e.target.value),
        })
      ),
      h('div', { className: 'pd-row', style: { justifyContent: 'space-between' } },
        h('span', { className: 'pd-muted' }, `已选 ${selected.length} / ${MAX_SELECT}`),
        h('span', { className: 'pd-row' },
          h('button', { className: 'pd-btn', disabled: visibleSessions.length === 0, onClick: selectCurrentList }, '全选当前列表'),
          h('button', { className: 'pd-btn', disabled: selected.length === 0, onClick: () => setSelected([]) }, '清空已选')
        )
      ),
      h('div', { className: 'pd-session-list' },
        visibleSessions.length === 0
          ? h('div', { className: 'pd-empty' }, sessions.length === 0 ? '没有找到本机会话记录。' : '没有符合当前筛选的会话；可切到“全部”或清空搜索。')
          : sessionGroups.map((g) =>
            h(React.Fragment, { key: g.key },
              h('div', { className: 'pd-ws' }, `${g.name}（${g.items.length}）`),
              g.items.map(renderSession)
            )
          )
      ),
      h('div', { className: 'pd-muted', style: { marginTop: '8px' } },
        '提示：会话日志只读；任务型会话默认忽略、不可勾选。点“判定”可看片段预览并人工纳入 / 忽略 / 恢复自动。'
      )
    )

    const judgementCard = judgement
      ? h('div', { className: 'pd-card' },
        h('h3', null,
          `判定与片段预览：${judgement.title || judgement.sessionId}`,
          h('button', { className: 'pd-btn', disabled: busy !== '', onClick: () => setJudgement(null) }, '关闭')
        ),
        h('div', { className: 'pd-row', style: { marginBottom: '4px' } },
          h('span', { className: `pd-badge${judgement.filter.label === 'chat' ? ' on' : judgement.filter.label === 'task' ? ' warn' : ''}` }, typeLabel(judgement.filter.label)),
          judgement.filter.override !== 'auto'
            ? h('span', { className: 'pd-badge warn' }, judgement.filter.override === 'chat' ? '人工纳入' : '人工忽略')
            : null,
          h('span', { className: 'pd-count' }, `保留 ${judgement.filter.keptMessageCount} 条 / 共 ${judgement.filter.totalMessageCount} 条 · 用户 ${judgement.filter.keptUserTurns} 轮`),
          h('span', { className: 'pd-hint' }, judgement.filter.decidedBy === 'llm' ? 'LLM 仲裁' : judgement.filter.decidedBy === 'manual' ? '人工覆盖' : '规则判定')
        ),
        h('div', { className: 'pd-muted', style: { marginBottom: '2px' } }, `命中原因：${(judgement.filter.reasons || []).join('；')}`),
        h('div', { className: 'pd-muted', style: { marginBottom: '2px' } }, `可蒸馏门槛：保留闲聊 ≥ ${judgement.thresholds.minChatMessages} 条且 ≥ ${judgement.thresholds.minUserTurns} 轮`),
        (judgement.segments || []).map((seg) =>
          h('details', { key: seg.index, className: 'pd-seg', open: seg.kept ? true : undefined },
            h('summary', null,
              h('span', { className: `pd-tag${seg.kept ? ' on' : seg.label === 'task' ? ' warn' : ' ins'}` }, segLabel(seg)),
              h('span', { className: 'pd-muted' }, `${seg.turnCount} 轮 · ${seg.messageCount} 条${seg.reasons && seg.reasons.length ? ` · ${seg.reasons.slice(0, 2).join(' / ')}` : ''}`)
            ),
            (seg.preview || []).map((m, i) =>
              h('div', { className: 'pd-seg-line', key: i },
                h('b', null, m.role === 'user' ? '用户：' : '助手：'),
                m.text
              )
            )
          )
        ),
        h('div', { className: 'pd-row pd-actions' },
          h('button', {
            className: 'pd-btn', disabled: busy !== '' || judgement.filter.override === 'chat',
            onClick: () => applyOverrideToSession(judgement.sessionId, 'chat'),
          }, '仍按日常聊天纳入'),
          h('button', {
            className: 'pd-btn danger', disabled: busy !== '' || judgement.filter.override === 'task',
            onClick: () => applyOverrideToSession(judgement.sessionId, 'task'),
          }, '按任务型忽略'),
          h('button', {
            className: 'pd-btn', disabled: busy !== '' || judgement.filter.override === 'auto',
            onClick: () => applyOverrideToSession(judgement.sessionId, 'auto'),
          }, '恢复自动判定')
        ),
        h('div', { className: 'pd-muted', style: { marginTop: '6px' } }, '每段只展示首尾各两条截断原文；预览只读，人工覆盖只写入本机过滤缓存。')
      )
      : null

    const currentCardRef = (currentProfile && currentProfile.source && currentProfile.source.cardRef) || meta.cardRef || null
    const currentCardInfluence = (currentCardRef && currentCardRef.influence) || meta.cardInfluence || ''

    const personaCard = h('div', { className: 'pd-card' },
      h('h3', null,
        '当前人设卡',
        h('span', { className: 'pd-badges' },
          h('span', { className: `pd-badge${currentProfile ? ' on' : ''}` }, currentProfile ? `档案：${currentProfile.name}` : '未保存草稿'),
          meta.channel ? h('span', { className: `pd-badge${meta.channel === 'llm' ? ' on' : ''}` }, meta.channel === 'llm' ? 'LLM 分析' : '规则生成') : null,
          meta.confidence != null ? h('span', { className: `pd-badge${meta.confidence < 0.5 ? ' warn' : ''}` }, `置信度 ${Number(meta.confidence).toFixed(2)}`) : null,
          meta.sampleStats && meta.sampleStats.filtered !== false
            ? h('span', { className: 'pd-badge' }, `闲聊样本 ${meta.sampleStats.keptMessages || 0} 条`)
            : null
        )
      ),
      ['personality', 'persona', 'tone'].map((key) =>
        h('div', { className: 'pd-persona-line', key },
          h('span', { className: 'pd-persona-key' }, FIELD_LABEL[key]),
          h('span', { className: 'pd-persona-val' }, draft[key] || '—')
        )
      ),
      currentCardRef && currentCardRef.applied
        ? h('div', { className: 'pd-persona-line' },
            h('span', { className: 'pd-persona-key' }, '适配'),
            h('span', { className: 'pd-persona-val' }, `已参考认知卡 v${currentCardRef.cardVersion || '—'}${currentCardInfluence ? `：${currentCardInfluence}` : ''}`)
          )
        : null,
      h('div', { className: 'pd-muted' },
        currentProfile
          ? `档案已绑定 ${boundCountForCurrent} 个会话 · 最近更新 ${fmtTime(currentProfile.updatedAt)}`
          : dirty
            ? '未保存草稿：点击“保存为人设档案”或“保存并应用”后才会长期保存。'
            : '尚未蒸馏：在左侧勾选日常聊天或混合会话后点击「开始蒸馏」，或点击档案卡片上的“编辑”。'
      )
    )

    const samplePreviewLine = selectedSessions.length === 0
      ? h('div', { className: 'pd-muted', style: { marginBottom: '8px' } },
        filterOn
          ? `默认只列出可用于蒸馏的日常聊天与混合会话；任务型会话已忽略。可蒸馏门槛：保留闲聊 ≥ ${minChatMessages} 条且 ≥ ${minUserTurns} 轮。`
          : '过滤已在设置中关闭，将按 v0.1 全量采样。'
      )
      : h('div', { className: selectionInsufficient ? 'pd-warn-line' : 'pd-muted', style: { marginBottom: '8px' } },
        filterOn
          ? `样本预告：已选 ${selectedSessions.length} 个会话 · 可用日常闲聊 ${selectedKeptMessages} 条 / 用户 ${selectedKeptTurns} 轮${selectedSkipped ? `；任务型忽略 ${selectedSkipped} 个` : ''}${selectionInsufficient ? `。样本不足（需≥${minChatMessages}条且≥${minUserTurns}轮），请改选会话或在“判定”中人工纳入。` : '。'}`
          : `已选 ${selectedSessions.length} 个会话（过滤已关闭）。`
      )

    const editCard = h('div', { className: 'pd-card' },
      h('h3', null,
        '蒸馏工作区',
        h('span', { className: 'pd-badges' },
          h('span', { className: 'pd-count' }, `已选 ${selected.length} 个会话${dirty ? ' · 有未保存修改' : ''}`),
          meta.cardRef ? h('span', { className: `pd-badge${meta.cardRef.applied ? ' on' : ''}` }, meta.cardRef.applied ? `已参考认知卡 v${meta.cardRef.cardVersion}` : '未参考认知卡') : null
        )
      ),
      samplePreviewLine,
      h('div', { className: 'pd-field' },
        h('div', { className: 'pd-field-head' },
          h('span', { className: 'pd-label' }, '档案名称（可选）'),
          h('span', { className: 'pd-hint' }, '留空时自动从人设内容取名')
        ),
        h('input', {
          className: 'pd-input',
          value: draft.name,
          maxLength: 40,
          placeholder: '例如：温和聊天对象',
          onChange: (e) => updateField('name', e.target.value),
        })
      ),
      renderTextarea('personality', '性格', '内在倾向：3–5 个特质 + 一句行为解释', 300),
      renderTextarea('persona', '人设', '对外角色：身份 / 关系定位 / 边界感', 300),
      renderTextarea('tone', '语气', '说话方式：句式 / 口头禅 / 标点表情习惯', 200),
      (meta.evidence && meta.evidence.length > 0)
        ? h('details', { className: 'pd-details' },
          h('summary', null, `证据摘录（${meta.evidence.length} 条，仅取保留的闲聊片段）`),
          h('ul', null, meta.evidence.map((e, i) => h('li', { key: i }, `“${e}”`)))
        )
        : h('div', { className: 'pd-muted' }, '尚无证据摘录：蒸馏后显示，只引用保留的日常闲聊片段。'),
      (meta.model || meta.fallbackReason)
        ? h('div', { className: 'pd-muted', style: { marginTop: '6px' } },
          meta.model ? `分析来源：${meta.channel === 'llm' ? 'LLM' : '本地规则'} · ${meta.model}` : '',
          meta.fallbackReason ? `　降级说明：${meta.fallbackReason}` : ''
        )
        : null,
      meta.sampleStats && meta.sampleStats.filtered !== false
        ? h('div', { className: 'pd-muted', style: { marginTop: '4px' } },
          `分析样本：保留闲聊 ${meta.sampleStats.keptMessages || 0} 条（来自 ${meta.sampleStats.keptSessions || 0} 个会话），忽略任务内容 ${meta.sampleStats.ignoredMessages || 0} 条${meta.sampleStats.skippedSessions ? `，跳过会话 ${meta.sampleStats.skippedSessions} 个` : ''}`
        )
        : null,
      meta.cardRef && meta.cardRef.applied
        ? h('div', { className: 'pd-muted', style: { marginTop: '4px' } },
          `认知卡：已参考 v${meta.cardRef.cardVersion}${(meta.cardInfluence || meta.cardRef.influence) ? ` · 本次关系调整：${meta.cardInfluence || meta.cardRef.influence}` : ''}${meta.cardRef.tips && meta.cardRef.tips.length ? `（适配提示 ${meta.cardRef.tips.length} 条）` : ''}`
        )
        : meta.cardRef && meta.cardRef.reason && meta.cardRef.applied === false && meta.cardRef.reason !== '本次未参考认知卡'
          ? h('div', { className: 'pd-muted', style: { marginTop: '4px' } }, `认知卡：未参考（${meta.cardRef.reason}）`)
          : null,
      busy === 'distill'
        ? h('div', { className: 'pd-progress' },
          STEPS.map((label, i) =>
            h('span', { key: label, className: `pd-step${i === stage ? ' on' : i < stage ? ' done' : ''}` }, `${i + 1}. ${label}`)
          ),
          h('span', { className: 'pd-hint' }, '仅保留闲聊片段')
        )
        : null,
      h('div', { className: 'pd-row pd-actions' },
        h('button', {
          className: 'pd-btn primary big',
          disabled: !canDistill,
          onClick: runDistill,
        }, busy === 'distill' ? '蒸馏中…' : '开始蒸馏'),
        h('button', {
          className: 'pd-btn',
          disabled: !canSave,
          onClick: onSave,
        }, busy === 'save' ? '保存中…' : (currentProfileId ? '保存修改' : '保存为人设档案')),
        h('button', {
          className: 'pd-btn',
          disabled: !canSave || selected.length === 0,
          onClick: onSaveAndApply,
        }, busy === 'save' ? '处理中…' : '保存并应用'),
        h('button', { className: 'pd-btn', disabled: busy !== '', onClick: clearEditor }, '清空编辑')
      ),
      h('div', { className: 'pd-hint', style: { marginTop: '6px' } },
        '流程：勾选会话 →（可选）参考机主认知卡 → 开始蒸馏（只采样保留的日常闲聊，自动填充三栏）→ 检查 / 编辑 → 保存并应用。应用只影响已勾选的会话。'
      )
    )

    const archiveCard = h('div', { className: 'pd-card' },
      h('h3', null,
        '人设档案库',
        h('span', { className: 'pd-count' }, `${profiles.length} / ${settings.maxProfiles || 50}`)
      ),
      profiles.length === 0
        ? h('div', { className: 'pd-empty' }, '还没有存档。完成蒸馏后点击“保存为人设档案”，即可在不同会话间复用。')
        : profiles.map(renderArchive),
      h('div', { className: 'pd-row pd-actions' },
        h('button', { className: 'pd-btn', disabled: busy !== '' || profiles.length === 0, onClick: exportAll }, '导出全部（JSON）')
      )
    )

    const appliedCard = h('div', { className: 'pd-card pd-applied' },
      h('h3', null,
        '已应用会话',
        h('span', { className: 'pd-count' }, `${applied.length} 个会话`),
        h('span', { className: 'pd-hint' }, '每个会话独立绑定；暂停/解除后其系统提示词恢复原状')
      ),
      applied.length === 0
        ? h('div', { className: 'pd-empty' }, '还没有会话应用人设。勾选会话并点击“保存并应用”，或在档案卡片上点击“应用到已选会话”。')
        : applied.map((item) =>
          h('div', { className: 'pd-applied-row', key: item.sid },
            h('span', { className: `pd-dot${item.enabled ? ' on' : ''}` }),
            h('div', { className: 'pd-grow' },
              h('div', { style: { fontWeight: 600, fontSize: '12.5px' } }, (item.session && item.session.title) || item.sid),
              h('div', { className: 'pd-muted' }, `人设：${item.profile ? item.profile.name : '档案已删除'} · 应用时间 ${fmtTime(item.appliedAt)}${ownerCard && ownerEnabled && item.enabled ? ` · 运行时适配：${ownerUsable && ownerInjection ? `认知卡 v${ownerCard.cardVersion} 生效中` : '未注入'}` : ''}`)
            ),
            h('span', { className: 'pd-badge' }, item.profile && item.profile.source && item.profile.source.cardRef && item.profile.source.cardRef.applied ? `认知卡 v${item.profile.source.cardRef.cardVersion}` : '未参考认知卡'),
            h('span', { className: `pd-badge${item.enabled ? ' on' : ''}` }, item.enabled ? '生效中' : '已暂停'),
            h('button', { className: 'pd-btn', disabled: busy !== '' || !item.profile, onClick: () => toggleBinding(item) }, item.enabled ? '暂停' : '恢复'),
            h('button', { className: 'pd-btn danger', disabled: busy !== '', onClick: () => unbind(item) }, '解除')
          )
        )
    )

    const tabBar = h('div', { className: 'pd-tabs', style: { marginBottom: '10px' } },
      h('button', {
        className: `pd-tab pd-maintab${tab === 'distill' ? ' on' : ''}`,
        onClick: () => setTab('distill'),
      }, '人格蒸馏'),
      h('button', {
        className: `pd-tab pd-maintab${tab === 'owner' ? ' on' : ''}`,
        onClick: () => setTab('owner'),
      }, ownerEnabled ? (ownerCard ? `机主认知卡 · v${ownerCard.cardVersion}` : '机主认知卡') : '机主认知卡 · 已关闭')
    )

    const ownerBadges = h('div', { className: 'pd-badges' },
      h('span', { className: `pd-badge${ownerEnabled ? ' on' : ' warn'}` }, ownerEnabled ? '已启用' : '已关闭'),
      ownerCard ? h('span', { className: 'pd-badge on' }, `v${ownerCard.cardVersion}`) : h('span', { className: 'pd-badge' }, '未建立'),
      ownerCard ? h('span', { className: 'pd-badge' }, ownerCard.channel === 'llm' ? 'LLM 分析' : '规则统计') : null,
      ownerCard && owner.usable
        ? h('span', { className: `pd-badge${ownerInjection ? ' on' : ' warn'}` }, ownerInjection ? '运行时适配中' : '注入已关闭')
        : null
    )

    const ownerDims = ownerCard ? ownerCard.dimensions || [] : []

    const renderOwnerDim = (dim) => {
      const usableDim = dim.status === 'active' && Number(dim.confidence) >= ownerMinConfidence
      const statusText = dim.status === 'active'
        ? (usableDim ? '已生效' : '把握不大')
        : dim.status === 'rejected' ? '已驳回' : '证据不足'
      const badgeCls = dim.status === 'active' ? (usableDim ? ' on' : ' warn') : dim.status === 'rejected' ? ' warn' : ' ins'
      const isEditing = editingDim === dim.id
      return h('div', { className: 'pd-owner-dim', key: dim.id },
        h('div', { className: 'pd-row', style: { justifyContent: 'space-between' } },
          h('strong', null, `${dim.id} · ${dim.name}`),
          h('span', { className: `pd-badge${badgeCls}` }, dim.locked ? `${statusText} · 已锁定` : statusText)
        ),
        isEditing
          ? h('div', null,
              h('input', {
                className: 'pd-input',
                style: { marginTop: '6px' },
                value: editValue,
                maxLength: 40,
                placeholder: '用行为与偏好描述，最多 40 字',
                onChange: (e) => setEditValue(e.target.value),
              }),
              h('div', { className: 'pd-row', style: { marginTop: '6px' } },
                h('button', { className: 'pd-btn primary', disabled: ownerBusy !== '', onClick: () => saveEditDim(dim) }, '保存'),
                h('button', {
                  className: 'pd-btn',
                  disabled: ownerBusy !== '',
                  onClick: () => { setEditingDim(null); setEditValue('') },
                }, '取消'),
                h('span', { className: 'pd-hint' }, `${charCount(editValue)} / 40`)
              )
            )
          : h('div', { className: 'pd-archive-line', style: { marginTop: '6px' } },
              dim.value || (dim.status === 'rejected'
                ? `已驳回，不再影响蒸馏与对话${dim.rejectReason ? `（${dim.rejectReason}）` : ''}`
                : '证据不足，暂未判断')
            ),
        dim.status === 'active'
          ? h('div', { className: 'pd-row', style: { marginTop: '4px', gap: '10px' } },
              h('span', { className: 'pd-muted' }, `置信度 ${Number(dim.confidence || 0).toFixed(2)}`),
              h('span', { className: 'pd-muted' }, `证据 ${(dim.evidence || []).length} 条`),
              dim.editedBy === 'user' ? h('span', { className: 'pd-hint' }, '已人工编辑') : null
            )
          : null,
        dim.evidence && dim.evidence.length > 0
          ? h('details', { className: 'pd-details' },
              h('summary', null, `查看原话证据（${dim.evidence.length} 条）`),
              h('ul', null, dim.evidence.map((e, i) =>
                h('li', { key: i }, `“${e.quote}”（${e.seq ? `#${e.seq}` : '—'}）`)
              ))
            )
          : null,
        h('div', { className: 'pd-row', style: { marginTop: '7px' } },
          h('button', {
            className: 'pd-btn',
            disabled: ownerBusy !== '' || isEditing,
            onClick: () => startEditDim(dim),
          }, '编辑'),
          dim.status === 'rejected'
            ? h('button', {
                className: 'pd-btn',
                disabled: ownerBusy !== '',
                onClick: () => restoreDim(dim),
              }, dim.prevValue ? '恢复此维度' : '恢复待判断')
            : h('button', {
                className: 'pd-btn',
                disabled: ownerBusy !== '' || dim.status !== 'active',
                onClick: () => toggleLockDim(dim),
              }, dim.locked ? '取消锁定' : '锁定'),
          dim.status !== 'rejected'
            ? h('button', {
                className: 'pd-btn danger',
                disabled: ownerBusy !== '',
                onClick: () => rejectDim(dim),
              }, '这不像我')
            : null
        )
      )
    }

    const ownerPanel = h('div', { className: 'pd-card' },
      h('h3', null, '机主认知卡', ownerBadges),
      !ownerEnabled
        ? h('div', null,
            h('div', { className: 'pd-empty' }, '机主认知卡总开关已关闭：入口隐藏，蒸馏与运行时注入全部按 v0.2 行为执行，已有卡片数据保留。'),
            h('button', {
              className: 'pd-btn primary',
              disabled: ownerBusy !== '',
              onClick: () => changeOwnerSetting('ownerCardEnabled', true),
            }, '重新启用认知卡')
          )
        : !ownerCard
          ? h('div', null,
              h('div', { className: 'pd-empty' }, '还没有机主认知卡。先在左侧勾选几段以日常聊天为主的会话，再点“生成认知卡”；未勾选时会自动使用全部可用日常会话。'),
              h('div', { className: 'pd-muted', style: { marginBottom: '8px' } },
                `建卡门槛：保留闲聊中机主消息 ≥ ${ownerMinMessages} 条；只分析日常闲聊，任务段落不参与。`
              ),
              h('div', { className: 'pd-row pd-actions' },
                h('button', {
                  className: 'pd-btn primary big',
                  disabled: ownerBusy !== '' || busy !== '',
                  onClick: runOwnerBuild,
                }, ownerBusy === 'build' ? '正在生成认知卡…' : `从已选会话生成认知卡${selected.length ? `（${selected.length}）` : ''}`)
              ),
              h('div', { className: 'pd-hint', style: { marginTop: '6px' } },
                '只取机主本人在保留闲聊里的发言；敏感内容与隐私信息会先被过滤；不做心理诊断与人格标签；结论带原话证据与置信度，可编辑、锁定、驳回。'
              )
            )
          : h('div', null,
              h('div', { className: 'pd-row', style: { justifyContent: 'space-between' } },
                h('span', { className: 'pd-muted' },
                  `来源：${(ownerCard.sources && ownerCard.sources.sessionIds || []).length} 个会话 · ${ownerCard.sources && ownerCard.sources.ownerMessages || 0} 条机主闲聊消息 · ${ownerCard.sources && ownerCard.sources.segments || 0} 个闲聊片段`
                ),
                h('span', { className: 'pd-muted' }, `更新于 ${fmtTime(ownerCard.updatedAt)}`)
              ),
              h('div', { className: 'pd-summary-box' },
                h('div', { className: 'pd-row', style: { justifyContent: 'space-between', marginBottom: '2px' } },
                  h('span', { className: 'pd-label' }, '认知摘要'),
                  h('button', { className: 'pd-btn', disabled: ownerBusy !== '', onClick: editOwnerSummary }, '编辑摘要')
                ),
                ownerCard.summary || '—'
              ),
              h('div', { className: 'pd-muted' },
                `生成方式：${ownerCard.channel === 'llm' ? 'LLM 分析' : '本地规则统计'}${ownerCard.model ? `（${ownerCard.model}）` : ''}${ownerCard.fallbackReason ? ` · 降级：${ownerCard.fallbackReason}` : ''} · 高置信维度 ${Number(ownerStatus.highConfDimCount) || 0} 个（门槛 ${ownerMinConfidence}）`
              ),
              ownerNewCount >= ownerRefreshHint && ownerRefreshHint > 0
                ? h('div', { className: 'pd-warn-line', style: { marginTop: '4px' } },
                    `自上次建卡以来，所选会话新增了约 ${ownerNewCount} 条机主闲聊消息，可点“更新认知卡”刷新。`
                  )
                : null,
              owner.stale
                ? h('div', { className: 'pd-warn-line', style: { marginTop: '4px' } },
                    '这张认知卡已超过 30 天未更新：置信度会自动降权，90 天后停止注入。'
                  )
                : null,
              !owner.usable
                ? h('div', { className: 'pd-warn-line', style: { marginTop: '4px' } },
                    '当前可用高置信维度不足 2 个（或已过期）：蒸馏时不会参考此卡，也暂不注入对话；可编辑、锁定维度，或重新生成。'
                  )
                : null,
              h('div', { className: 'pd-row pd-actions' },
                h('button', {
                  className: 'pd-btn primary',
                  disabled: ownerBusy !== '' || busy !== '',
                  onClick: runOwnerBuild,
                }, ownerBusy === 'build' ? '处理中…' : (selected.length ? `从已选会话更新认知卡（${selected.length}）` : '从可用会话更新认知卡')),
                h('button', { className: 'pd-btn', disabled: ownerBusy !== '', onClick: () => setTab('distill') }, '去蒸馏并参考它'),
                h('button', { className: 'pd-btn danger', disabled: ownerBusy !== '', onClick: deleteOwnerCard }, '删除认知卡')
              ),
              h('div', { className: 'pd-dim-grid' }, ownerDims.map(renderOwnerDim)),
              ownerCard.history && ownerCard.history.length > 0
                ? h('details', { className: 'pd-details', style: { marginTop: '10px' } },
                    h('summary', null, `历史版本（${ownerCard.history.length} 个快照，保留最近 5 个）`),
                    h('ul', null, ownerCard.history.map((hst) =>
                      h('li', { key: `${hst.cardVersion}-${hst.savedAt}` },
                        `v${hst.cardVersion} · ${hst.reason || 'build'} · ${fmtTime(hst.savedAt)} · ${hst.summary || '—'} `,
                        h('button', {
                          className: 'pd-btn',
                          disabled: ownerBusy !== '',
                          onClick: () => restoreOwnerVersion(hst.cardVersion),
                        }, '回滚到此版本')
                      )
                    ))
                  )
                : null,
              h('div', { className: 'pd-hint', style: { marginTop: '8px' } },
                '证据原话只在本机展示；认知卡只用于调整表达方式与相处姿态，不做心理诊断、不推断敏感属性、不承担事实记忆；导出默认不含原话。'
              )
            )
    )

    const ownerSwitchCard = h('div', { className: 'pd-card' },
      h('h3', null, '认知卡开关与注入'),
      h('div', { className: 'pd-switch-row' },
        h('div', null,
          h('div', { className: 'pd-label' }, '启用机主认知卡'),
          h('div', { className: 'pd-hint' }, '总开关：关闭后隐藏认知卡入口，蒸馏与注入全部回退 v0.2 行为（数据保留）。')
        ),
        h('button', {
          className: `pd-btn${ownerEnabled ? ' primary' : ''}`,
          disabled: ownerBusy !== '',
          onClick: () => changeOwnerSetting('ownerCardEnabled', !ownerEnabled),
        }, ownerEnabled ? '已开启' : '已关闭')
      ),
      h('div', { className: 'pd-switch-row' },
        h('div', null,
          h('div', { className: 'pd-label' }, '运行时注入认知适配段'),
          h('div', { className: 'pd-hint' }, `作为独立段 persona-distiller:owner-card 拼在人设段之后；只取高置信维度，正文≤${ownerMaxChars} 字。`)
        ),
        h('button', {
          className: `pd-btn${ownerInjection ? ' primary' : ''}`,
          disabled: ownerBusy !== '' || !ownerEnabled,
          onClick: () => changeOwnerSetting('ownerCardInjection', !ownerInjection),
        }, ownerInjection ? '已开启' : '已关闭')
      ),
      h('div', { className: 'pd-hint', style: { marginTop: '4px' } },
        `置信门槛 ${ownerMinConfidence} · 最多 ${ownerMaxChars} 字 · 30 天后降权 0.10 · 90 天后停止注入。`
      )
    )

    const cardUseCard = h('div', { className: 'pd-card' },
      h('h3', null,
        '参考机主认知卡',
        h('span', { className: `pd-badge${ownerEnabled && ownerCard ? ' on' : ''}` },
          !ownerEnabled ? '已关闭' : ownerCard ? `v${ownerCard.cardVersion}` : '未建立')
      ),
      !ownerEnabled
        ? h('div', { className: 'pd-muted' }, '机主认知卡总开关已关闭：本次蒸馏不会参考认知卡。')
        : !ownerCard
          ? h('div', null,
              h('div', { className: 'pd-muted', style: { marginBottom: '6px' } },
                '尚未建立机主认知卡。建立后，蒸馏会把“你是怎样的人”作为关系条件，让性格 / 人设 / 语气更贴合平时聊天。'
              ),
              h('button', { className: 'pd-btn', disabled: ownerBusy !== '', onClick: () => setTab('owner') }, '去生成机主认知卡')
            )
          : h('div', null,
              h('label', { className: 'pd-row' },
                h('input', { type: 'checkbox', checked: useCard, onChange: (e) => setUseCard(e.target.checked) }),
                h('span', null, useCard ? `本次蒸馏参考认知卡 v${ownerCard.cardVersion}` : '本次蒸馏不参考认知卡')
              ),
              h('div', { className: 'pd-muted', style: { marginTop: '4px' } }, `摘要：${ownerCard.summary || '—'}`),
              !owner.usable
                ? h('div', { className: 'pd-warn-line', style: { marginTop: '4px' } },
                    '当前高置信维度不足 2 个或已过期：即使勾选也不会进入蒸馏；请到“机主认知卡”编辑、锁定或重新生成。'
                  )
                : null,
              h('div', { className: 'pd-row', style: { marginTop: '6px' } },
                h('button', { className: 'pd-btn', disabled: ownerBusy !== '', onClick: () => setTab('owner') }, '查看 / 编辑认知卡'),
                owner.usable && ownerInjection ? h('span', { className: 'pd-hint' }, '运行时也会按高置信偏好调整语气') : null
              )
            )
    )

    return h('div', { className: 'pd-root' },
      h('style', null, STYLES),
      h('div', { className: 'pd-head' },
        h('div', null,
          h('div', { className: 'pd-title' }, '人格蒸馏与机主认知卡'),
          h('p', { className: 'pd-sub' }, '选择会话 → 仅提取日常闲聊 → 机主认知卡作为关系条件 → 自动填充性格 / 人设 / 语气 → 按会话应用并展示')
        ),
        h('div', { className: 'pd-badges' },
          h('span', { className: 'pd-badge' }, `模型：${llm.model || '未检测到'}`),
          h('span', { className: `pd-badge${llm.available ? ' on' : ' warn'}` }, llm.available ? 'LLM 分析可用' : '规则兜底模式'),
          h('span', { className: `pd-badge${filterOn ? ' on' : ' warn'}` }, filterOn ? '过滤：仅日常闲聊' : '过滤已关闭'),
          h('span', { className: `pd-badge${ownerEnabled ? (ownerCard ? (owner.usable ? ' on' : '') : '') : ' warn'}` },
            !ownerEnabled ? '认知卡：已关闭' : ownerCard ? `认知卡 v${ownerCard.cardVersion}${owner.usable ? '' : ' · 待完善'}` : '认知卡：未建立'),
          h('span', { className: 'pd-badge' }, `档案 ${profiles.length} · 已应用 ${applied.length}`),
          h('button', { className: 'pd-btn', onClick: loadAll, disabled: busy === 'distill' || ownerBusy !== '' }, '刷新')
        )
      ),
      tabBar,
      message ? h('div', { className: `pd-msg ${message.kind}`, role: 'status' }, message.text) : null,
      tab === 'owner'
        ? h('div', { className: 'pd-grid' },
            h('div', { className: 'pd-left' }, sessionCard),
            h('div', { className: 'pd-right' }, ownerPanel, ownerSwitchCard)
          )
        : h('div', { className: 'pd-grid' },
            h('div', { className: 'pd-left' }, sessionCard),
            h('div', { className: 'pd-right' }, judgementCard, cardUseCard, personaCard, editCard, archiveCard)
          ),
      tab === 'owner' ? null : appliedCard,
      h('div', { className: 'pd-muted', style: { marginTop: '10px' } },
        '数据只保存在本机 ~/.dsh/storages/dsh-persona-distiller/（state.json、owner-card.json、sessions-cache.json、filter-cache.json）；蒸馏只采样保留的日常闲聊片段；认知卡只描述沟通偏好与相处线索，不做心理诊断、不推断敏感属性、不承担事实记忆；结果仅供表达风格参考。'
      )
    )
  }

  // 会话页签组件与共享样式在设置页组件之后定义，样式表由两个入口共同渲染。
  /* ------------------------------------------------------------------ */
  /* v0.4 会话页签「人格」：单会话工作台                                   */
  /* ------------------------------------------------------------------ */

  const wbDrafts = new Map()

  const cssWorkbench = `
.pdv-root, .pd-root {
  --pd-text: var(--dsw-alias-label-primary, var(--dsh-text, #1f2933));
  --pd-muted: var(--dsw-alias-label-secondary, var(--dsh-muted, #6b7280));
  --pd-bg: var(--dsw-alias-bg-module-platform, var(--dsh-surface, #ffffff));
  --pd-bg2: var(--dsw-alias-bg-layer-2, #f7f8fa);
  --pd-border: var(--dsw-alias-border-l1, var(--dsh-border, #e3e8ef));
  --pd-accent: var(--dsw-alias-state-business-primary, var(--dsh-accent, #0b7285));
  --pd-success: var(--dsw-alias-state-success-primary, #2e7d32);
  --pd-warn: var(--dsw-alias-state-warn-primary, #b26a00);
  --pd-danger: var(--dsw-alias-state-error-primary, #c0392b);
  --pd-hover: var(--dsw-alias-interactive-bg-hover, var(--dsh-hover, #eef3f9));
  --pd-shadow: 0 1px 2px rgba(16, 24, 40, 0.04);
  --pd-ease: 160ms ease-out;
}
.pdv-root { display: flex; flex-direction: column; box-sizing: border-box; min-height: 0; overflow: auto; padding: 18px 24px 32px; color: var(--pd-text); font-size: 13px; line-height: 1.65; background: transparent; }
.pdv-root *, .pdv-root *::before, .pdv-root *::after { box-sizing: border-box; }
.pdv-inner { width: 100%; max-width: 1040px; margin: 0 auto; flex: 1 0 auto; }
.pdv-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 4px; }
.pdv-head-main { display: flex; align-items: center; gap: 12px; min-width: 0; }
.pdv-logo { width: 40px; height: 40px; border-radius: 12px; display: flex; align-items: center; justify-content: center; flex: none; color: #fff; font-size: 17px; font-weight: 700; background: var(--pd-accent); }
.pdv-title { font-size: 20px; font-weight: 600; line-height: 1.3; letter-spacing: -0.01em; }
.pdv-sub { font-size: 12px; color: var(--pd-muted); }
.pdv-head-side { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pdv-badge { display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 9px; border-radius: 999px; font-size: 11px; line-height: 1; white-space: nowrap; color: var(--pd-muted); background: var(--pd-bg2); border: 0.5px solid var(--pd-border); }
.pdv-badge.on, .pdv-badge.biz { color: var(--pd-accent); background: rgba(11, 114, 133, 0.10); background: color-mix(in srgb, var(--pd-accent) 12%, transparent); border-color: transparent; }
.pdv-badge.ok { color: var(--pd-success); background: rgba(46, 125, 50, 0.10); background: color-mix(in srgb, var(--pd-success) 12%, transparent); border-color: transparent; }
.pdv-badge.warn { color: var(--pd-warn); background: rgba(178, 106, 0, 0.10); background: color-mix(in srgb, var(--pd-warn) 13%, transparent); border-color: transparent; }
.pdv-badge.danger { color: var(--pd-danger); background: rgba(192, 57, 43, 0.10); background: color-mix(in srgb, var(--pd-danger) 12%, transparent); border-color: transparent; }
.pdv-badge.ins { color: var(--pd-muted); background: var(--pd-bg2); border-color: transparent; }
.pdv-subtabs { display: flex; gap: 4px; margin: 8px 0 12px; border-bottom: 0.5px solid var(--pd-border); }
.pdv-subtab { appearance: none; border: none; background: transparent; font: inherit; font-size: 13px; color: var(--pd-muted); padding: 8px 12px 9px; cursor: pointer; border-bottom: 2px solid transparent; margin-bottom: -0.5px; transition: color var(--pd-ease), border-color var(--pd-ease); }
.pdv-subtab:hover { color: var(--pd-text); }
.pdv-subtab.on { color: var(--pd-accent); font-weight: 600; border-bottom-color: var(--pd-accent); }
.pdv-msg { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding: 8px 11px; border-radius: 10px; font-size: 12.5px; line-height: 1.55; margin-bottom: 10px; border: 0.5px solid var(--pd-border); background: var(--pd-bg2); }
.pdv-msg.ok { color: var(--pd-success); border-color: var(--pd-success); background: rgba(46, 125, 50, 0.08); }
.pdv-msg.err { color: var(--pd-danger); border-color: var(--pd-danger); background: rgba(192, 57, 43, 0.08); }
.pdv-msg.info { color: var(--pd-accent); border-color: var(--pd-accent); background: rgba(11, 114, 133, 0.08); }
.pdv-msg-close { appearance: none; border: none; background: transparent; color: inherit; font-size: 16px; line-height: 1; cursor: pointer; padding: 0 2px; flex: none; }
.pdv-card { background: var(--pd-bg); border: 0.5px solid var(--pd-border); border-radius: 14px; padding: 16px; box-shadow: var(--pd-shadow); }
.pdv-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.pdv-card-head h3 { margin: 0; font-size: 15px; font-weight: 600; }
.pdv-muted { color: var(--pd-muted); font-size: 12px; }
.pdv-hint { color: var(--pd-muted); font-size: 11.5px; line-height: 1.55; }
.pdv-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pdv-warn-line { color: var(--pd-warn); font-size: 12px; line-height: 1.55; }
.pdv-strip { display: flex; align-items: center; gap: 10px; padding: 12px 14px; background: var(--pd-bg); border: 0.5px solid var(--pd-border); border-radius: 14px; box-shadow: var(--pd-shadow); flex-wrap: wrap; }
.pdv-strip-main { min-width: 0; flex: 1; }
.pdv-strip-title { font-size: 14px; font-weight: 600; line-height: 1.4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pdv-strip-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 5px; }
.pdv-id { appearance: none; border: 0.5px solid var(--pd-border); background: var(--pd-bg2); color: var(--pd-muted); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; padding: 1px 6px; border-radius: 6px; cursor: pointer; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pdv-id:hover { color: var(--pd-accent); border-color: var(--pd-accent); }
.pdv-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 32px; padding: 0 12px; border-radius: 10px; border: 0.5px solid var(--pd-border); background: var(--pd-bg); color: var(--pd-text); font: inherit; font-size: 12.5px; cursor: pointer; white-space: nowrap; transition: background var(--pd-ease), border-color var(--pd-ease), color var(--pd-ease); }
.pdv-btn:hover:not(:disabled) { background: var(--pd-hover); }
.pdv-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.pdv-btn.primary { height: 36px; padding: 0 16px; font-size: 13px; background: var(--pd-accent); border-color: transparent; color: #fff; font-weight: 600; }
.pdv-btn.primary:hover:not(:disabled) { background: var(--pd-accent); filter: brightness(1.06); }
.pdv-btn.ghost { border-color: transparent; background: transparent; color: var(--pd-muted); }
.pdv-btn.ghost:hover:not(:disabled) { background: var(--pd-hover); color: var(--pd-text); }
.pdv-btn.danger { color: var(--pd-danger); }
.pdv-btn.danger:hover:not(:disabled) { background: rgba(192, 57, 43, 0.08); border-color: var(--pd-danger); }
.pdv-btn.small { height: 26px; padding: 0 9px; font-size: 11.5px; border-radius: 8px; }
.pdv-input, .pdv-select { height: 32px; width: 100%; font: inherit; font-size: 12.5px; color: var(--pd-text); background: var(--pd-bg2); border: 0.5px solid var(--pd-border); border-radius: 10px; padding: 0 10px; outline: none; }
.pdv-input:focus, .pdv-select:focus { border-color: var(--pd-accent); }
.pdv-btn:focus-visible, .pdv-subtab:focus-visible, .pdv-ta:focus-visible, .pdv-input:focus-visible, .pdv-select:focus-visible, .pdv-id:focus-visible { outline: 2px solid var(--pd-accent); outline-offset: 1px; }
.pdv-judge { margin-top: 12px; }
.pdv-judge-actions { margin: 8px 0 4px; }
.pdv-seg-list { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.pdv-seg { border: 0.5px solid var(--pd-border); border-radius: 10px; padding: 7px 10px; background: var(--pd-bg2); }
.pdv-seg summary { cursor: pointer; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; list-style: none; }
.pdv-seg summary::-webkit-details-marker { display: none; }
.pdv-seg-line { font-size: 12px; margin: 5px 0 0; word-break: break-word; line-height: 1.55; }
.pdv-seg-line b { font-weight: 600; }
.pdv-cols { display: flex; gap: 16px; align-items: flex-start; margin-top: 12px; }
.pdv-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 12px; }
.pdv-rail { flex: 0 0 300px; width: 300px; position: sticky; top: 8px; display: flex; flex-direction: column; gap: 12px; }
.pdv-ratio { display: flex; height: 6px; border-radius: 3px; overflow: hidden; background: var(--pd-bg2); margin: 4px 0 8px; }
.pdv-ratio-kept { height: 100%; background: var(--pd-success); transition: width var(--pd-ease); }
.pdv-ratio-ignored { height: 100%; background: var(--pd-border); transition: width var(--pd-ease); }
.pdv-warnbox { border: 0.5px solid var(--pd-warn); border-radius: 10px; padding: 9px 11px; background: rgba(178, 106, 0, 0.07); margin: 8px 0; }
.pdv-check { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 10px 0; margin-top: 8px; border-top: 0.5px solid var(--pd-border); flex-wrap: wrap; }
.pdv-check-main { display: flex; align-items: flex-start; gap: 8px; min-width: 0; flex: 1; cursor: pointer; }
.pdv-check-main input { margin-top: 3px; flex: none; accent-color: var(--pd-accent); }
.pdv-check.disabled .pdv-check-main { cursor: not-allowed; opacity: 0.7; }
.pdv-check-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.pdv-check-title { font-size: 12.5px; font-weight: 600; }
.pdv-steps { display: flex; gap: 6px; flex-wrap: wrap; margin: 8px 0 2px; }
.pdv-step { font-size: 11px; line-height: 1; padding: 4px 8px; border-radius: 999px; color: var(--pd-muted); background: var(--pd-bg2); transition: background var(--pd-ease), color var(--pd-ease); }
.pdv-step.on { color: var(--pd-accent); background: rgba(11, 114, 133, 0.12); font-weight: 600; }
.pdv-step.done { color: var(--pd-success); background: rgba(46, 125, 50, 0.10); }
.pdv-actions { margin-top: 10px; justify-content: flex-start; }
.pdv-fields { display: grid; grid-template-columns: repeat(3, minmax(180px, 1fr)); gap: 12px; }
.pdv-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.pdv-field-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.pdv-field-label { font-size: 12.5px; font-weight: 600; }
.pdv-count { font-size: 11px; color: var(--pd-muted); font-variant-numeric: tabular-nums; }
.pdv-count.over { color: var(--pd-danger); }
.pdv-ta { width: 100%; min-height: 150px; resize: vertical; border: 0.5px solid var(--pd-border); border-radius: 10px; background: var(--pd-bg2); color: var(--pd-text); font: inherit; font-size: 13px; line-height: 1.7; padding: 10px 11px; outline: none; transition: border-color var(--pd-ease), background var(--pd-ease); }
.pdv-ta:focus { border-color: var(--pd-accent); background: var(--pd-bg); }
.pdv-ta::placeholder { color: var(--pd-muted); opacity: 0.75; }
.pdv-field.over .pdv-ta { border-color: var(--pd-danger); }
.pdv-adapt { margin-top: 10px; padding-left: 9px; border-left: 2px solid var(--pd-accent); font-size: 12px; line-height: 1.6; color: var(--pd-text); }
.pdv-adapt.muted { border-left-color: var(--pd-border); color: var(--pd-muted); }
.pdv-details { margin-top: 8px; font-size: 12px; }
.pdv-details summary { cursor: pointer; color: var(--pd-muted); }
.pdv-details ul { margin: 6px 0 0; padding-left: 18px; }
.pdv-details li { margin-bottom: 3px; word-break: break-word; }
.pdv-sticky { position: sticky; bottom: -12px; z-index: 5; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 10px 14px; border-radius: 14px; border: 0.5px solid var(--pd-border); background: var(--pd-bg); background: color-mix(in srgb, var(--pd-bg) 92%, transparent); backdrop-filter: blur(8px); box-shadow: 0 4px 14px rgba(16, 24, 40, 0.08); }
.pdv-sticky-info { display: flex; align-items: center; gap: 6px; font-size: 12px; min-width: 0; }
.pdv-sticky-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pdv-dirty { display: inline-flex; align-items: center; gap: 6px; color: var(--pd-warn); font-size: 12px; }
.pdv-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; display: inline-block; flex: none; }
.pdv-rail-name { font-size: 13.5px; font-weight: 600; margin-bottom: 4px; word-break: break-word; }
.pdv-rail-line { display: flex; gap: 8px; margin: 4px 0; font-size: 12.5px; line-height: 1.55; }
.pdv-rail-key { flex: 0 0 30px; color: var(--pd-muted); }
.pdv-rail-val { flex: 1; min-width: 0; word-break: break-word; overflow-wrap: anywhere; }
.pdv-rail-line.clamp2 .pdv-rail-val, .pdv-rail-line.clamp2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.pdv-rail-meta { margin-top: 6px; }
.pdv-rail-actions { margin-top: 10px; }
.pdv-tips { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 6px; }
.pdv-tip { font-size: 11px; line-height: 1.4; padding: 2px 7px; border-radius: 6px; color: var(--pd-text); background: var(--pd-bg2); border: 0.5px solid var(--pd-border); }
.pdv-empty-state { text-align: center; padding: 36px 16px; color: var(--pd-muted); }
.pdv-empty-title { font-size: 14px; font-weight: 600; color: var(--pd-text); margin-bottom: 4px; }
.pdv-library-head { display: flex; gap: 8px; align-items: center; margin-bottom: 12px; flex-wrap: wrap; }
.pdv-library-head .pdv-input { flex: 1; min-width: 180px; width: auto; }
.pdv-profile-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; }
.pdv-profile-card { background: var(--pd-bg); border: 0.5px solid var(--pd-border); border-radius: 14px; padding: 14px; box-shadow: var(--pd-shadow); display: flex; flex-direction: column; }
.pdv-profile-card.current { border-color: var(--pd-accent); }
.pdv-skel { border-radius: 10px; background: var(--pd-bg2); animation: pdv-pulse 1.4s ease-in-out infinite; }
.pdv-skel-line { height: 14px; margin-bottom: 8px; }
@keyframes pdv-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
.pdv-footnote { margin-top: 14px; color: var(--pd-muted); font-size: 11.5px; line-height: 1.6; }
.pdv-overlay { position: fixed; inset: 0; z-index: 60; background: rgba(15, 23, 42, 0.32); display: flex; justify-content: flex-end; }
.pdv-drawer { width: min(860px, 92vw); height: 100%; background: var(--pd-bg); color: var(--pd-text); border-left: 0.5px solid var(--pd-border); border-radius: 18px 0 0 18px; display: flex; flex-direction: column; box-shadow: -8px 0 30px rgba(16, 24, 40, 0.16); animation: pdv-slide-in 180ms ease-out; }
@keyframes pdv-slide-in { from { transform: translateX(24px); opacity: 0.6; } to { transform: none; opacity: 1; } }
.pdv-drawer-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 18px 20px 12px; border-bottom: 0.5px solid var(--pd-border); flex: none; }
.pdv-drawer-title { font-size: 18px; font-weight: 600; }
.pdv-drawer-body { padding: 14px 20px 24px; overflow: auto; flex: 1; }
.pdv-drawer-actions { margin: 12px 0 4px; }
.pdv-summary-box { border: 0.5px solid var(--pd-border); border-radius: 12px; background: var(--pd-bg2); padding: 10px 12px; margin: 6px 0 10px; font-size: 13px; line-height: 1.65; }
.pdv-summary-box .pdv-card-head { margin-bottom: 4px; }
.pdv-dim-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px; margin-top: 12px; }
.pdv-dim { border: 0.5px solid var(--pd-border); border-radius: 12px; padding: 11px 12px; background: var(--pd-bg); display: flex; flex-direction: column; min-width: 0; }
.pdv-dim-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.pdv-dim-title { font-size: 12.5px; font-weight: 600; }
.pdv-dim-val { margin-top: 6px; font-size: 12.5px; line-height: 1.6; word-break: break-word; }
.pdv-dim-meta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 6px; font-size: 11.5px; color: var(--pd-muted); }
.pdv-dim-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
.pdv-confbar { height: 4px; border-radius: 2px; background: var(--pd-bg2); overflow: hidden; flex: 1; min-width: 50px; max-width: 110px; }
.pdv-confbar span { display: block; height: 100%; background: var(--pd-accent); }
.pdv-inline-input { margin-top: 6px; }
.pdv-divider { height: 0.5px; background: var(--pd-border); margin: 14px 0; }
.pdv-switch-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 0; flex-wrap: wrap; }
.pdv-switch-row + .pdv-switch-row { border-top: 0.5px solid var(--pd-border); }
@media (max-width: 1099px) {
  .pdv-cols { flex-direction: column; }
  .pdv-main { width: 100%; }
  .pdv-rail { position: static; width: 100%; flex: 1 1 auto; flex-direction: row; flex-wrap: wrap; }
  .pdv-rail > .pdv-card { flex: 1 1 280px; }
}
@media (max-width: 900px) {
  .pdv-fields { grid-template-columns: 1fr; }
}
@media (max-width: 759px) {
  .pdv-root { padding: 12px 12px 24px; }
  .pdv-drawer { width: 100vw; border-radius: 0; }
  .pdv-sticky-actions { width: 100%; }
  .pdv-sticky-actions .pdv-btn.primary { flex: 1; }
  .pdv-rail > .pdv-card { flex-basis: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .pdv-root *, .pdv-root *::before, .pdv-root *::after { animation: none !important; transition: none !important; }
}
`

  const STYLES = css + cssWorkbench

  function PersonaConversationTab(props) {
    const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
    const [booting, setBooting] = useState(true)
    const [loadError, setLoadError] = useState('')
    const [wb, setWb] = useState(null)
    const [owner, setOwner] = useState(null)
    const [state, setState] = useState(null)
    const [draft, setDraft] = useState(EMPTY_DRAFT)
    const [meta, setMeta] = useState(EMPTY_META)
    const [currentProfileId, setCurrentProfileId] = useState(null)
    const [dirty, setDirty] = useState(false)
    const [busy, setBusy] = useState('')
    const [stage, setStage] = useState(-1)
    const [message, setMessage] = useState(null)
    const [view, setView] = useState('session')
    const [useCard, setUseCard] = useState(true)
    const [judgement, setJudgement] = useState(null)
    const [showJudge, setShowJudge] = useState(false)
    const [judgeBusy, setJudgeBusy] = useState(false)
    const [drawer, setDrawer] = useState(false)
    const [ownerBusy, setOwnerBusy] = useState('')
    const [editingDim, setEditingDim] = useState(null)
    const [editValue, setEditValue] = useState('')
    const [query, setQuery] = useState('')
    const [pickProfileId, setPickProfileId] = useState('')

    const notify = (kind, text) => setMessage({ kind, text })
    const errText = (err) => (err instanceof Error ? err.message : String(err))

    useEffect(() => {
      if (!sessionId) {
        setBooting(false)
        setWb(null)
        setLoadError('')
        return undefined
      }
      let cancelled = false
      setBooting(true)
      setWb(null)
      setLoadError('')
      setMessage(null)
      setJudgement(null)
      setShowJudge(false)
      setDrawer(false)
      setQuery('')
      setPickProfileId('')
      const saved = wbDrafts.get(sessionId)
      if (saved) {
        setDraft(saved.draft)
        setMeta(saved.meta)
        setCurrentProfileId(saved.currentProfileId || null)
        setDirty(Boolean(saved.dirty))
      } else {
        setDraft(EMPTY_DRAFT)
        setMeta(EMPTY_META)
        setCurrentProfileId(null)
        setDirty(false)
      }
      ;(async () => {
        try {
          const [w, oc, st] = await Promise.all([
            request(`/sessions/${encodeURIComponent(sessionId)}/workbench`),
            request('/owner-card').catch(() => null),
            request('/state').catch(() => null),
          ])
          if (cancelled) return
          setWb(w)
          if (oc) setOwner(oc)
          if (st) setState(st)
          setBooting(false)
        } catch (err) {
          if (cancelled) return
          setLoadError(errText(err))
          setBooting(false)
        }
      })()
      return () => {
        cancelled = true
      }
    }, [sessionId])

    useEffect(() => {
      if (busy !== 'distill') return undefined
      setStage(0)
      const timers = [
        setTimeout(() => setStage(1), 600),
        setTimeout(() => setStage(2), 1300),
        setTimeout(() => setStage(3), 2100),
      ]
      return () => timers.forEach((t) => clearTimeout(t))
    }, [busy])

    const refreshWorkbench = async () => {
      if (!sessionId) return null
      const [w, oc, st] = await Promise.all([
        request(`/sessions/${encodeURIComponent(sessionId)}/workbench`),
        request('/owner-card').catch(() => null),
        request('/state').catch(() => null),
      ])
      setWb(w)
      if (oc) setOwner(oc)
      if (st) setState(st)
      return w
    }

    const session = (wb && wb.session) || null
    const settings = (wb && wb.settings) || (state && state.settings) || {}
    const llm = (wb && wb.llm) || (state && state.llm) || { available: false, model: '检测中', useLlm: true }
    const thresholds = (wb && wb.thresholds) || {
      minChatMessages: Number(settings.minChatMessages) || 12,
      minUserTurns: Number(settings.minUserTurns) || 4,
    }
    const filterOn = settings.filterEnabled !== false
    const ownerStatus = (wb && wb.ownerCard) || (state && state.ownerCard) || owner || {}
    const ownerCard = owner && owner.card ? owner.card : null
    const ownerEnabled = owner ? owner.enabled !== false : ownerStatus.enabled !== false
    const ownerInjection = owner ? owner.injectionEnabled !== false : ownerStatus.injectionEnabled !== false
    const ownerUsable = Boolean(ownerCard && (owner ? owner.usable : ownerStatus.usable))
    const ownerMinConfidence = Number(owner && owner.minConfidence) || Number(settings.ownerCardMinConfidence) || 0.55
    const ownerMaxChars = Number(owner && owner.maxChars) || Number(settings.ownerCardMaxChars) || 300
    const ownerMinMessages = Number(owner && owner.minOwnerMessages) || Number(settings.ownerCardMinOwnerMessages) || 10
    const ownerRefreshHint = owner && owner.refreshHint != null && Number.isFinite(Number(owner.refreshHint))
      ? Number(owner.refreshHint)
      : (Number(settings.ownerCardRefreshHint) || 30)
    const ownerNewCount = Number(owner && owner.newOwnerMessagesSinceBuild) || 0
    const profiles = (state && state.profiles) || []
    const bindings = (state && state.bindings) || {}
    const profilesById = new Map(profiles.map((p) => [p.id, p]))
    const rawBinding = (wb && wb.binding) || (sessionId && bindings[sessionId]) || null
    const binding = rawBinding && rawBinding.profileId
      ? { profileId: rawBinding.profileId, enabled: rawBinding.enabled !== false, appliedAt: Number(rawBinding.appliedAt) || 0 }
      : null
    const bindingEnabled = Boolean(binding && binding.enabled)
    const boundProfile = binding
      ? ((wb && wb.profile && wb.profile.id === binding.profileId) ? wb.profile : profilesById.get(binding.profileId) || null)
      : null
    const boundProfileFull = binding ? profilesById.get(binding.profileId) || boundProfile : null

    const label = (session && session.label) || 'insufficient'
    const readable = !session || session.readable !== false
    const kept = Number((session && session.keptMessageCount) || 0)
    const ignored = Number((session && session.ignoredMessageCount) || 0)
    const total = Number((session && session.totalMessageCount) || 0)
    const keptTurns = Number((session && session.keptUserTurns) || 0)
    const override = (session && session.override) || 'auto'
    const isTask = filterOn && label === 'task'
    const insufficient = filterOn && !isTask && (kept < thresholds.minChatMessages || keptTurns < thresholds.minUserTurns)
    const hasDraftText = Boolean(draft.personality.trim() || draft.persona.trim() || draft.tone.trim())
    const canDistill = !booting && !busy && Boolean(session) && readable && !isTask && (!filterOn || !insufficient)
    const willUseCard = useCard && ownerEnabled && ownerUsable
    const currentProfile = currentProfileId ? profilesById.get(currentProfileId) || null : null
    const wbTypeClass = label === 'chat' ? ' ok' : label === 'mixed' ? ' biz' : label === 'task' ? ' warn' : ' ins'
    const status = !sessionId
      ? { cls: 'ins', text: '未选择会话' }
      : booting && !wb
        ? { cls: 'ins', text: '加载中' }
        : !readable
          ? { cls: 'warn', text: '会话不可读' }
          : dirty
            ? { cls: 'warn', text: '草稿未保存' }
            : binding && bindingEnabled
              ? { cls: 'ok', text: '已应用到本会话' }
              : binding && !bindingEnabled
                ? { cls: 'warn', text: '已暂停' }
                : currentProfileId
                  ? { cls: 'biz', text: '已保存未应用' }
                  : { cls: 'ins', text: '未应用人设' }

    const header = h('div', { className: 'pdv-head' },
      h('div', { className: 'pdv-head-main' },
        h('div', { className: 'pdv-logo', 'aria-hidden': 'true' }, '人'),
        h('div', null,
          h('div', { className: 'pdv-title' }, '人格蒸馏'),
          h('div', { className: 'pdv-sub' }, '为当前会话蒸馏说话方式，并管理已应用的人设与全局认知卡')
        )
      ),
      h('div', { className: 'pdv-head-side' },
        h('span', { className: `pdv-badge ${status.cls}` }, h('span', { className: 'pdv-dot' }), status.text),
        h('button', {
          className: 'pdv-btn',
          disabled: !sessionId || booting || busy !== '' || ownerBusy !== '',
          onClick: () => {
            refreshWorkbench().then(() => notify('ok', '已刷新当前会话工作台。')).catch((err) => notify('err', errText(err)))
          },
        }, '刷新')
      )
    )

    if (!sessionId) {
      return h('div', { className: 'pdv-root' },
        h('style', null, STYLES),
        h('div', { className: 'pdv-inner' },
          header,
          h('div', { className: 'pdv-card pdv-empty-state' },
            h('div', { className: 'pdv-empty-title' }, '开始一段对话后，可在这里为它设置人格'),
            h('div', { className: 'pdv-muted' }, '打开任意会话，顶部「对话 / 二审 / 上下文 / 人格」页签栏会显示「人格」；所有操作只作用于当前会话，认知卡为全局共享。')
          )
        )
      )
    }

    if (booting && !wb && !loadError) {
      return h('div', { className: 'pdv-root' },
        h('style', null, STYLES),
        h('div', { className: 'pdv-inner' },
          header,
          h('div', { className: 'pdv-strip' },
            h('div', { className: 'pdv-skel pdv-skel-line', style: { width: '42%', height: '18px' } }),
            h('div', { className: 'pdv-skel pdv-skel-line', style: { width: '68%' } })
          ),
          h('div', { className: 'pdv-cols' },
            h('div', { className: 'pdv-main' },
              h('div', { className: 'pdv-card' },
                h('div', { className: 'pdv-skel pdv-skel-line', style: { width: '30%', height: '16px' } }),
                h('div', { className: 'pdv-skel', style: { height: '6px', margin: '12px 0' } }),
                h('div', { className: 'pdv-skel pdv-skel-line', style: { width: '78%' } }),
                h('div', { className: 'pdv-skel pdv-skel-line', style: { width: '52%' } })
              ),
              h('div', { className: 'pdv-card' },
                h('div', { className: 'pdv-skel pdv-skel-line', style: { width: '26%', height: '16px' } }),
                h('div', { className: 'pdv-skel', style: { height: '150px', marginTop: '10px' } })
              )
            ),
            h('div', { className: 'pdv-rail' },
              h('div', { className: 'pdv-card' }, h('div', { className: 'pdv-skel pdv-skel-line', style: { width: '46%', height: '16px' } }), h('div', { className: 'pdv-skel pdv-skel-line', style: { width: '84%' } }), h('div', { className: 'pdv-skel pdv-skel-line', style: { width: '62%' } })),
              h('div', { className: 'pdv-card' }, h('div', { className: 'pdv-skel pdv-skel-line', style: { width: '46%', height: '16px' } }), h('div', { className: 'pdv-skel pdv-skel-line', style: { width: '84%' } }))
            )
          )
        )
      )
    }

    if (loadError && !wb) {
      return h('div', { className: 'pdv-root' },
        h('style', null, STYLES),
        h('div', { className: 'pdv-inner' },
          header,
          h('div', { className: 'pdv-card pdv-empty-state' },
            h('div', { className: 'pdv-empty-title' }, '无法读取当前会话的工作台'),
            h('div', { className: 'pdv-muted', style: { marginBottom: '10px' } }, loadError),
            h('button', {
              className: 'pdv-btn primary',
              onClick: () => {
                setBooting(true)
                setLoadError('')
                refreshWorkbench()
                  .then(() => setBooting(false))
                  .catch((err) => {
                    setLoadError(errText(err))
                    setBooting(false)
                  })
              },
            }, '重试')
          )
        )
      )
    }

    /* ---------- 派发操作 ---------- */

    const updateField = (key, value) => {
      const nextDraft = { ...draft, [key]: value }
      setDraft(nextDraft)
      setDirty(true)
      if (sessionId) {
        wbDrafts.set(sessionId, { draft: nextDraft, meta, currentProfileId, dirty: true })
      }
    }

    const clearDraft = () => {
      if (sessionId) wbDrafts.delete(sessionId)
      setDraft(EMPTY_DRAFT)
      setMeta(EMPTY_META)
      setCurrentProfileId(null)
      setDirty(false)
      setMessage(null)
    }

    const copySessionId = () => {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(sessionId).then(() => notify('info', '已复制会话 ID。'), () => {})
          return
        }
      } catch {
        /* 继续降级提示 */
      }
      notify('info', `会话 ID：${sessionId}`)
    }

    const runDistill = async () => {
      if (busy || !session) return
      if (!readable) {
        notify('err', '会话文件不可读，无法蒸馏。')
        return
      }
      if (isTask) {
        notify('err', '当前会话被判定为任务型，不会进入人格采样；可在“查看判定”里选择“仍按日常聊天纳入”。')
        return
      }
      if (filterOn && insufficient) {
        notify('err', `可用日常闲聊不足：当前保留 ${kept} 条 / 机主 ${keptTurns} 轮（需 ≥${thresholds.minChatMessages} 条且 ≥${thresholds.minUserTurns} 轮）。可查看判定后人工纳入。`)
        return
      }
      if (dirty && hasDraftText && typeof window !== 'undefined' && typeof window.confirm === 'function') {
        const ok = window.confirm('编辑区有未保存的内容，重新蒸馏会覆盖当前草稿。继续吗？')
        if (!ok) return
      }
      setBusy('distill')
      setMessage({ kind: 'info', text: '正在读取当前会话并蒸馏（仅采样保留的日常闲聊片段），请稍候……' })
      try {
        const r = await request('/distill', {
          method: 'POST',
          body: { sessionIds: [sessionId], useLlm: llm.available ? true : false, useCard },
        })
        const nextDraft = { name: '', personality: r.personality || '', persona: r.persona || '', tone: r.tone || '' }
        const nextMeta = {
          evidence: Array.isArray(r.evidence) ? r.evidence : [],
          confidence: typeof r.confidence === 'number' ? r.confidence : null,
          channel: r.channel || 'rule',
          model: r.model || '',
          fallbackReason: r.fallbackReason || '',
          sampleStats: r.sampleStats || null,
          filterVersion: r.filterVersion || (wb && wb.filterVersion) || '',
          cardRef: r.cardRef || null,
          cardInfluence: r.cardInfluence || '',
          source: {
            sessionIds: [sessionId],
            sessionTitle: session.title || '',
            channel: r.channel || 'rule',
            model: r.model || '',
            cardRef: r.cardRef || null,
          },
        }
        setDraft(nextDraft)
        setMeta(nextMeta)
        setCurrentProfileId(null)
        setDirty(true)
        wbDrafts.set(sessionId, { draft: nextDraft, meta: nextMeta, currentProfileId: null, dirty: true })
        const channelText = r.channel === 'llm' ? 'LLM 分析' : '规则统计生成'
        const fallbackText = r.fallbackReason ? `（${r.fallbackReason}）` : ''
        const sampleText = r.sampleStats && r.sampleStats.filtered
          ? `已保留闲聊 ${r.sampleStats.keptMessages} 条，忽略任务内容 ${r.sampleStats.ignoredMessages} 条。`
          : ''
        const cardText = r.cardRef && r.cardRef.applied
          ? `已参考机主认知卡 v${r.cardRef.cardVersion}${r.cardInfluence ? `（${r.cardInfluence}）` : ''}。`
          : r.cardRef && r.cardRef.reason
            ? `未参考认知卡：${r.cardRef.reason}。`
            : ''
        notify('ok', `蒸馏完成（${channelText}${fallbackText}）：已填充性格 / 人设 / 语气三栏，${sampleText}${cardText}请确认或编辑后保存。`)
        refreshWorkbench().catch(() => {})
      } catch (err) {
        notify('err', `蒸馏失败：${errText(err)}`)
      } finally {
        setBusy('')
      }
    }

    const validateDraft = () => {
      if (!draft.personality.trim() && !draft.persona.trim() && !draft.tone.trim()) {
        return '性格、人设、语气不能全部为空：请先蒸馏或手动填写。'
      }
      return ''
    }

    const persistWorkbenchDraft = async () => {
      const invalid = validateDraft()
      if (invalid) {
        notify('err', invalid)
        return null
      }
      const body = {
        name: draft.name,
        personality: draft.personality,
        persona: draft.persona,
        tone: draft.tone,
        evidence: meta.evidence || [],
        confidence: meta.confidence == null ? 0.5 : meta.confidence,
        source: {
          sessionIds: [sessionId],
          sessionTitle: (session && session.title) || '',
          channel: meta.channel || 'rule',
          model: meta.model || '',
          sampleStats: meta.sampleStats || null,
          filterVersion: meta.filterVersion || (wb && wb.filterVersion) || '',
          ...(meta.cardRef ? { cardRef: meta.cardRef } : {}),
        },
      }
      const res = currentProfileId
        ? await request(`/profiles/${encodeURIComponent(currentProfileId)}`, { method: 'PATCH', body })
        : await request('/profiles', { method: 'POST', body })
      const profile = res.profile
      const nextDraft = { ...draft, name: profile.name }
      setCurrentProfileId(profile.id)
      setDraft(nextDraft)
      setDirty(false)
      wbDrafts.set(sessionId, { draft: nextDraft, meta, currentProfileId: profile.id, dirty: false })
      return profile
    }

    const onSaveOnly = async () => {
      if (busy) return
      setBusy('save')
      try {
        const profile = await persistWorkbenchDraft()
        if (!profile) return
        await refreshWorkbench().catch(() => {})
        notify('ok', `已保存人设档案「${profile.name}」；尚未应用到当前会话，可点“保存并应用”。`)
      } catch (err) {
        notify('err', `保存档案失败：${errText(err)}`)
      } finally {
        setBusy('')
      }
    }

    const onSaveAndApply = async () => {
      if (busy) return
      setBusy('save')
      try {
        const profile = await persistWorkbenchDraft()
        if (!profile) return
        try {
          await request('/bindings', { method: 'POST', body: { sessionId, profileId: profile.id, enabled: true } })
        } catch (err) {
          await refreshWorkbench().catch(() => {})
          notify('err', `档案「${profile.name}」已保存，但应用到本会话失败：${errText(err)}。可稍后重试。`)
          return
        }
        await refreshWorkbench().catch(() => {})
        notify('ok', `已保存「${profile.name}」并应用到当前会话；下一次发消息即按新人设生效。`)
      } catch (err) {
        notify('err', `保存并应用失败：${errText(err)}`)
      } finally {
        setBusy('')
      }
    }

    const toggleJudgement = async () => {
      if (showJudge) {
        setShowJudge(false)
        return
      }
      if (judgeBusy || !session) return
      setJudgeBusy(true)
      try {
        const r = await request(`/sessions/${encodeURIComponent(sessionId)}/segments`)
        setJudgement(r)
        setShowJudge(true)
      } catch (err) {
        notify('err', errText(err))
      } finally {
        setJudgeBusy(false)
      }
    }

    const patchOverride = async (nextOverride) => {
      if (busy) return
      setBusy('override')
      try {
        await request(`/sessions/${encodeURIComponent(sessionId)}/filter`, { method: 'PATCH', body: { override: nextOverride } })
        await refreshWorkbench()
        if (showJudge) {
          try {
            setJudgement(await request(`/sessions/${encodeURIComponent(sessionId)}/segments`))
          } catch {
            /* 判定预览刷新失败时保留旧的预览，不阻断覆盖操作 */
          }
        }
        if (nextOverride === 'chat') notify('ok', '已人工纳入本会话（强制整会话）：蒸馏将按全部消息取样，并在结果中标注“人工纳入”。')
        else if (nextOverride === 'task') notify('ok', '已人工忽略本会话：不再参与蒸馏。')
        else notify('ok', '已恢复自动判定。')
      } catch (err) {
        notify('err', `人工覆盖失败：${errText(err)}`)
      } finally {
        setBusy('')
      }
    }

    const toggleBinding = async () => {
      if (!binding || busy) return
      setBusy('bind')
      try {
        await request('/bindings', {
          method: 'POST',
          body: { sessionId, profileId: binding.profileId, enabled: !bindingEnabled },
        })
        await refreshWorkbench().catch(() => {})
        notify('ok', !bindingEnabled ? '已恢复当前会话的人设注入。' : '已暂停当前会话的人设注入（绑定保留）。')
      } catch (err) {
        notify('err', `操作失败：${errText(err)}`)
      } finally {
        setBusy('')
      }
    }

    const unbindCurrent = async () => {
      if (!binding || busy) return
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        const ok = window.confirm('解除当前会话的人设绑定？系统提示词将不再注入人设段与认知适配段。')
        if (!ok) return
      }
      setBusy('bind')
      try {
        await request(`/bindings/${encodeURIComponent(sessionId)}`, { method: 'DELETE' })
        await refreshWorkbench().catch(() => {})
        notify('ok', '已解除当前会话的人设绑定。')
      } catch (err) {
        notify('err', `解除绑定失败：${errText(err)}`)
      } finally {
        setBusy('')
      }
    }

    const applyExisting = async (profile) => {
      if (!profile || busy) return
      setBusy('apply')
      try {
        await request('/bindings', { method: 'POST', body: { sessionId, profileId: profile.id, enabled: true } })
        await refreshWorkbench().catch(() => {})
        notify('ok', `已将「${profile.name || '未命名人设'}」应用到当前会话；下一次发消息即生效。`)
      } catch (err) {
        notify('err', `应用档案失败：${errText(err)}`)
      } finally {
        setBusy('')
      }
    }

    const editProfileInEditor = (p) => {
      if (!p) return
      const nextDraft = {
        name: p.name || '',
        personality: p.personality || '',
        persona: p.persona || '',
        tone: p.tone || '',
      }
      const nextMeta = {
        evidence: Array.isArray(p.evidence) ? p.evidence : [],
        confidence: typeof p.confidence === 'number' ? p.confidence : null,
        channel: (p.source && p.source.channel) || 'rule',
        model: (p.source && p.source.model) || '',
        fallbackReason: '',
        source: p.source || null,
        sampleStats: (p.source && p.source.sampleStats) || null,
        filterVersion: (p.source && p.source.filterVersion) || '',
        cardRef: (p.source && p.source.cardRef) || null,
        cardInfluence: ((p.source && p.source.cardRef) || {}).influence || '',
      }
      setDraft(nextDraft)
      setMeta(nextMeta)
      setCurrentProfileId(p.id)
      setDirty(false)
      wbDrafts.set(sessionId, { draft: nextDraft, meta: nextMeta, currentProfileId: p.id, dirty: false })
      setView('session')
      notify('info', `已将档案「${p.name || '未命名人设'}」载入编辑区；修改后保存会更新该档案。`)
    }

    const deleteProfileById = async (p) => {
      if (!p || busy) return
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        const ok = window.confirm(`删除人设档案「${p.name || '未命名人设'}」？已绑定该档案的会话会一并解除绑定。`)
        if (!ok) return
      }
      setBusy('delete')
      try {
        await request(`/profiles/${encodeURIComponent(p.id)}`, { method: 'DELETE' })
        if (currentProfileId === p.id) {
          if (sessionId) wbDrafts.delete(sessionId)
          setDraft(EMPTY_DRAFT)
          setMeta(EMPTY_META)
          setCurrentProfileId(null)
          setDirty(false)
        }
        await refreshWorkbench().catch(() => {})
        notify('ok', `已删除档案「${p.name || '未命名人设'}」。`)
      } catch (err) {
        notify('err', `删除档案失败：${errText(err)}`)
      } finally {
        setBusy('')
      }
    }

    const exportAll = async () => {
      try {
        const data = await request('/export')
        const text = JSON.stringify(data, null, 2)
        const canDownload = typeof document !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        if (canDownload) {
          const blob = new Blob([text], { type: 'application/json' })
          const a = document.createElement('a')
          a.href = URL.createObjectURL(blob)
          a.download = `persona-distiller-export-${Date.now()}.json`
          document.body.appendChild(a)
          a.click()
          a.remove()
          setTimeout(() => URL.revokeObjectURL(a.href), 1000)
          notify('ok', '已导出档案库 JSON（默认不含原话证据）。')
        } else {
          notify('info', '当前环境不支持文件下载，已读取导出内容（默认不含原话证据）。')
        }
      } catch (err) {
        notify('err', `导出失败：${errText(err)}`)
      }
    }

    /* ---------- 认知卡抽屉操作 ---------- */

    const runOwnerBuild = async () => {
      if (ownerBusy) return
      setOwnerBusy('build')
      try {
        const r = await request('/owner-card/build', {
          method: 'POST',
          body: { useLLM: llm.available ? true : false },
        })
        await refreshWorkbench().catch(() => {})
        const activeDims = (r.card.dimensions || []).filter((d) => d.status === 'active' && d.value).length
        const channelText = r.card.channel === 'llm' ? 'LLM 分析' : '规则统计'
        const fallbackText = r.card.fallbackReason ? `（${r.card.fallbackReason}）` : ''
        const sensitiveText = r.skippedSensitive ? `，已跳过敏感句 ${r.skippedSensitive} 处` : ''
        notify('ok', `机主认知卡已${ownerCard ? '更新' : '生成'}：v${r.card.cardVersion}，${activeDims} 个维度有结论，${channelText}${fallbackText}${sensitiveText}。`)
      } catch (err) {
        notify('err', `生成认知卡失败：${errText(err)}`)
      } finally {
        setOwnerBusy('')
      }
    }

    const patchOwner = async (body, okText) => {
      if (ownerBusy) return
      setOwnerBusy('patch')
      try {
        await request('/owner-card', { method: 'PATCH', body })
        await refreshWorkbench().catch(() => {})
        if (okText) notify('ok', okText)
      } catch (err) {
        notify('err', errText(err))
      } finally {
        setOwnerBusy('')
      }
    }

    const startEditDim = (dim) => {
      setEditingDim(dim.id)
      setEditValue(dim.value || '')
    }

    const saveEditDim = async (dim) => {
      if (!editValue.trim()) {
        notify('err', '维度内容不能为空；如需停用该维度，请点“这不像我”驳回。')
        return
      }
      await patchOwner({ dimensions: [{ id: dim.id, value: editValue.trim() }] }, `已保存「${dim.name}」的修改，并锁定为你的表述。`)
      setEditingDim(null)
    }

    const toggleLockDim = async (dim) => {
      await patchOwner(
        { dimensions: [{ id: dim.id, locked: !dim.locked }] },
        dim.locked ? `已取消锁定「${dim.name}」。` : `已锁定「${dim.name}」：置信度按人工确认计 0.95，自动更新不会覆盖。`,
      )
    }

    const rejectDim = async (dim) => {
      await patchOwner(
        { dimensions: [{ id: dim.id, status: 'rejected' }] },
        `已驳回「${dim.name}」：该维度不再进入摘要、蒸馏条件与对话适配。`,
      )
    }

    const restoreDim = async (dim) => {
      await patchOwner(
        { dimensions: [{ id: dim.id, status: 'active' }] },
        dim.prevValue ? `已恢复「${dim.name}」为驳回前的结论。` : `已恢复「${dim.name}」为待判断：请编辑填写，或重新生成认知卡。`,
      )
    }

    const editOwnerSummary = async () => {
      if (!ownerCard || ownerBusy) return
      if (typeof window === 'undefined' || typeof window.prompt !== 'function') return
      const next = window.prompt('认知卡摘要（最多 80 字，仅作相处提示）', ownerCard.summary || '')
      if (next === null || next.trim() === (ownerCard.summary || '')) return
      await patchOwner({ summary: next.trim() }, '已更新认知卡摘要。')
    }

    const deleteOwnerCard = async () => {
      if (ownerBusy) return
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        const ok = window.confirm('删除机主认知卡？删除后，对话将不再参考你的聊天偏好与适配提示；已保存的人设档案不受影响。')
        if (!ok) return
      }
      setOwnerBusy('delete')
      try {
        await request('/owner-card', { method: 'DELETE' })
        await refreshWorkbench().catch(() => {})
        setEditingDim(null)
        notify('ok', '已删除机主认知卡，运行时适配提示已移除；已保存的人设档案保持不变。')
      } catch (err) {
        notify('err', errText(err))
      } finally {
        setOwnerBusy('')
      }
    }

    const restoreOwnerVersion = async (version) => {
      if (ownerBusy) return
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        const ok = window.confirm(`回滚到认知卡 v${version}？回滚会生成一个新版本，当前版本会保留在历史中。`)
        if (!ok) return
      }
      setOwnerBusy('restore')
      try {
        const r = await request('/owner-card/restore', { method: 'POST', body: { cardVersion: version } })
        await refreshWorkbench().catch(() => {})
        notify('ok', `已恢复认知卡 v${version} 的内容，当前版本 v${r.card.cardVersion}。`)
      } catch (err) {
        notify('err', errText(err))
      } finally {
        setOwnerBusy('')
      }
    }

    const changeOwnerSetting = async (key, value) => {
      if (ownerBusy) return
      setOwnerBusy('setting')
      try {
        await request('/owner-card/settings', { method: 'PATCH', body: { [key]: value } })
        await refreshWorkbench().catch(() => {})
        if (key === 'ownerCardEnabled') {
          notify('ok', value ? '已启用机主认知卡。' : '已关闭机主认知卡：入口隐藏，蒸馏与注入全部回退 v0.2 行为（数据保留）。')
        } else {
          notify('ok', value ? '已开启运行时认知适配注入段。' : '已关闭运行时认知适配注入段：系统提示词只保留人设段。')
        }
      } catch (err) {
        notify('err', errText(err))
      } finally {
        setOwnerBusy('')
      }
    }

    /* ---------- 渲染片段 ---------- */

    const sessionStrip = h('div', { className: 'pdv-strip' },
      h('div', { className: 'pdv-strip-main' },
        h('div', { className: 'pdv-strip-title' }, (session && session.title) || '未命名会话'),
        h('div', { className: 'pdv-strip-meta' },
          h('button', { className: 'pdv-id', title: '点击复制会话 ID', onClick: copySessionId }, sessionId),
          h('span', { className: `pdv-badge${wbTypeClass}` }, typeLabel(label)),
          h('span', { className: 'pdv-muted' }, `保留 ${kept} 条 · 忽略 ${ignored} 条 · 共 ${total} 条`),
          keptTurns ? h('span', { className: 'pdv-muted' }, `机主轮次 ${keptTurns}`) : null,
          binding && boundProfile
            ? h('span', { className: 'pdv-badge ok' }, `已绑定：${boundProfile.name || '未命名人设'}`)
            : h('span', { className: 'pdv-badge ins' }, '未绑定人设'),
          override !== 'auto'
            ? h('span', { className: 'pdv-badge biz' }, `人工覆盖：${override === 'chat' ? '按日常聊天纳入' : '按任务型忽略'}`)
            : null
        )
      ),
      h('button', { className: 'pdv-btn small', disabled: judgeBusy || !session, onClick: toggleJudgement }, judgeBusy ? '读取中…' : (showJudge ? '收起判定' : '查看判定'))
    )

    const judgePanel = showJudge && judgement
      ? h('div', { className: 'pdv-card pdv-judge' },
          h('div', { className: 'pdv-card-head' },
            h('h3', null, '判定与片段预览'),
            h('span', { className: `pdv-badge${(judgement.filter && judgement.filter.label === 'chat') ? ' ok' : (judgement.filter && judgement.filter.label === 'task') ? ' warn' : ' biz'}` }, typeLabel(judgement.filter && judgement.filter.label)),
            h('div', { className: 'pdv-row pdv-judge-actions' },
            h('button', { className: 'pdv-btn small', disabled: busy !== '' || override === 'chat', onClick: () => patchOverride('chat') }, '仍按日常聊天纳入'),
            h('button', { className: 'pdv-btn small', disabled: busy !== '' || override === 'task', onClick: () => patchOverride('task') }, '按任务型忽略'),
            h('button', { className: 'pdv-btn small', disabled: busy !== '' || override === 'auto', onClick: () => patchOverride('auto') }, '恢复自动判定')
            )
          ),
          h('div', { className: 'pdv-muted' }, ((judgement.filter && judgement.filter.reasons) || []).join('；') || '规则判定'),
          h('div', { className: 'pdv-seg-list' },
            (judgement.segments || []).length === 0
              ? h('div', { className: 'pdv-hint' }, '没有可展示的片段。')
              : (judgement.segments || []).map((seg) => h('details', { className: 'pdv-seg', key: seg.index },
                  h('summary', null,
                    h('span', { className: `pdv-badge${seg.label === 'chat' ? ' ok' : ' ins'}` }, segLabel(seg)),
                    h('span', { className: 'pdv-muted' }, `${seg.turnCount || 0} 轮 · ${seg.messageCount || 0} 条`),
                    h('span', { className: 'pdv-hint' }, (seg.reasons || []).slice(0, 2).join(' / '))
                  ),
                  (seg.preview || []).map((m, i) => h('div', { className: 'pdv-seg-line', key: i },
                    h('b', null, m.role === 'user' ? '机主：' : '助手：'), m.text
                  ))
                ))
          )
        )
      : null

    const keptPct = total > 0 ? Math.round((kept / total) * 100) : 0
    const ratioBar = total > 0
      ? h('div', { className: 'pdv-ratio', role: 'img', 'aria-label': `保留 ${kept} 条，忽略 ${ignored} 条` },
          h('div', { className: 'pdv-ratio-kept', style: { width: `${kept > 0 ? Math.max(2, keptPct) : 0}%` } }),
          h('div', { className: 'pdv-ratio-ignored', style: { width: `${ignored > 0 ? Math.max(2, 100 - keptPct) : 0}%` } })
        )
      : null

    let distillNotice = null
    if (!readable) {
      distillNotice = h('div', { className: 'pdv-warnbox' },
        h('div', { className: 'pdv-warn-line' }, h('b', null, '会话文件不可读：'), (session && session.readableError) || '原因未知'),
        h('div', { className: 'pdv-hint', style: { marginTop: '4px' } }, '可返回对话确认会话状态，或刷新重试；不可读会话不会参与蒸馏。')
      )
    } else if (isTask) {
      distillNotice = h('div', { className: 'pdv-warnbox' },
        h('div', { className: 'pdv-warn-line' }, h('b', null, '此会话被判定为任务型，不会进入人格采样。')),
        h('div', { className: 'pdv-hint', style: { marginTop: '4px' } }, ((session && session.reasons) || []).join('；') || '原因：任务型对话'),
        h('div', { className: 'pdv-row', style: { marginTop: '8px' } },
          h('button', { className: 'pdv-btn small', onClick: toggleJudgement }, '查看判定'),
          h('button', { className: 'pdv-btn small primary', disabled: busy !== '', onClick: () => patchOverride('chat') }, '仍按日常聊天纳入')
        )
      )
    } else if (insufficient) {
      distillNotice = h('div', { className: 'pdv-warnbox' },
        h('div', { className: 'pdv-warn-line' }, h('b', null, '可用日常闲聊不足：'), `当前保留 ${kept} 条 / 机主 ${keptTurns} 轮（需 ≥${thresholds.minChatMessages} 条且 ≥${thresholds.minUserTurns} 轮）。`),
        h('div', { className: 'pdv-hint', style: { marginTop: '4px' } }, '可以查看判定并人工纳入片段，或返回对话继续聊、积累更多日常内容。'),
        h('div', { className: 'pdv-row', style: { marginTop: '8px' } },
          h('button', { className: 'pdv-btn small', onClick: toggleJudgement }, '查看判定与片段'),
          h('button', { className: 'pdv-btn small', disabled: busy !== '', onClick: () => patchOverride('chat') }, '整体按日常聊天纳入')
        )
      )
    }

    const distillCard = h('div', { className: 'pdv-card' },
      h('div', { className: 'pdv-card-head' },
        h('h3', null, '蒸馏本会话'),
        h('span', { className: 'pdv-muted' }, filterOn ? '仅采样保留的日常闲聊' : '过滤已关闭：全量采样')
      ),
      ratioBar,
      total > 0
        ? h('div', { className: 'pdv-muted' }, `保留 ${kept} 条 / 忽略 ${ignored} 条 · 共 ${total} 条 · 门槛 ≥${thresholds.minChatMessages} 条且 ≥${thresholds.minUserTurns} 轮`)
        : h('div', { className: 'pdv-muted' }, '当前会话暂无可采样消息。'),
      !filterOn ? h('div', { className: 'pdv-hint', style: { marginTop: '4px' } }, '过滤总开关已关闭：按 v0.2 口径全量采样（可在设置页重新开启）。') : null,
      distillNotice,
      h('div', { className: `pdv-check${ownerEnabled ? '' : ' disabled'}` },
        h('label', { className: 'pdv-check-main' },
          h('input', {
            type: 'checkbox',
            checked: ownerEnabled && Boolean(ownerCard) ? useCard : false,
            disabled: !ownerEnabled || busy === 'distill' || !ownerCard,
            onChange: (e) => setUseCard(e.target.checked),
          }),
          h('span', { className: 'pdv-check-body' },
            h('span', { className: 'pdv-check-title' },
              !ownerEnabled
                ? '机主认知卡总开关已关闭'
                : ownerCard
                  ? `参考机主认知卡 v${ownerCard.cardVersion}${useCard && ownerUsable ? ' · 将生效' : useCard ? ' · 当前不可用' : ' · 本次不参考'}`
                  : '参考机主认知卡 · 尚未建立'
            ),
            h('span', { className: 'pdv-hint' },
              !ownerEnabled
                ? '开启后可参考机主认知卡调整关系与语气；可在右侧认知卡卡片中重新启用。'
                : !ownerCard
                  ? '认知卡只归纳你的日常聊天偏好，让蒸馏出的三栏更贴合关系；未建立时不会参考。'
                  : !ownerUsable
                    ? `高置信维度不足 2 个或已过期：本次不会参考。摘要：${clip(ownerCard.summary || '', 42)}`
                    : `摘要：${clip(ownerCard.summary || '', 46)}`
            )
          )
        ),
        h('button', { className: 'pdv-btn small', type: 'button', disabled: ownerBusy !== '', onClick: () => setDrawer(true) }, '查看 / 编辑')
      ),
      busy === 'distill'
        ? h('div', { className: 'pdv-steps' }, STEPS.map((step, i) => h('span', { className: `pdv-step${i < stage ? ' done' : i === stage ? ' on' : ''}`, key: step }, step)))
        : null,
      h('div', { className: 'pdv-row pdv-actions' },
        h('button', { className: 'pdv-btn primary', disabled: !canDistill, onClick: runDistill }, busy === 'distill' ? '正在蒸馏…' : (hasDraftText ? '重新蒸馏' : '开始蒸馏')),
        busy === 'distill' ? h('span', { className: 'pdv-hint' }, '正在读取会话、清洗采样并分析，请不要重复点击。') : null,
        !canDistill && !busy && session && readable && (isTask || insufficient)
          ? h('span', { className: 'pdv-hint' }, '需先处理上面的提示')
          : null
      )
    )

    const editorCard = h('div', { className: 'pdv-card' },
      h('div', { className: 'pdv-card-head' },
        h('h3', null, '性格 / 人设 / 语气'),
        h('span', { className: 'pdv-muted' },
          meta.channel === 'llm'
            ? `LLM 分析${meta.model ? ` · ${meta.model}` : ''}`
            : meta.channel === 'rule'
              ? '规则统计生成'
              : '等待蒸馏或手动填写'
        )
      ),
      meta.fallbackReason ? h('div', { className: 'pdv-warn-line', style: { marginBottom: '8px' } }, `模型降级：${meta.fallbackReason}`) : null,
      h('div', { className: 'pdv-fields' },
        [['personality', 300, '回答“交流中呈现怎样的内在倾向”'], ['persona', 300, '回答“对外是怎样的角色与关系姿态”'], ['tone', 200, '回答“具体怎么说：句长、口头禅、节奏”']].map(([key, max, hint]) => {
          const val = draft[key] || ''
          const over = charCount(val) > max
          return h('div', { className: `pdv-field${over ? ' over' : ''}`, key },
            h('div', { className: 'pdv-field-head' },
              h('label', { className: 'pdv-field-label', htmlFor: `pdv-${sessionId}-${key}` }, FIELD_LABEL[key]),
              h('span', { className: `pdv-count${over ? ' over' : ''}` }, `${charCount(val)} / ${max}`)
            ),
            h('textarea', {
              id: `pdv-${sessionId}-${key}`,
              className: 'pdv-ta',
              value: val,
              placeholder: hasDraftText ? '' : '点击“开始蒸馏”自动填充，也可以直接手动填写',
              onChange: (e) => updateField(key, e.target.value),
            }),
            h('div', { className: 'pdv-hint' }, hint)
          )
        })
      ),
      meta.cardRef && meta.cardRef.applied
        ? h('div', { className: 'pdv-adapt' },
            h('b', null, '关系适配：'),
            `已参考机主认知卡 v${meta.cardRef.cardVersion}${(meta.cardInfluence || meta.cardRef.influence) ? ` · ${meta.cardInfluence || meta.cardRef.influence}` : ''}${meta.cardRef.tips && meta.cardRef.tips.length ? `（适配提示 ${meta.cardRef.tips.length} 条）` : ''}`
          )
        : meta.cardRef && meta.cardRef.reason && meta.cardRef.reason !== '本次未参考认知卡'
          ? h('div', { className: 'pdv-adapt muted' }, `未参考认知卡：${meta.cardRef.reason}`)
          : null,
      meta.sampleStats && meta.sampleStats.filtered !== false
        ? h('div', { className: 'pdv-adapt muted' }, `分析样本：保留闲聊 ${meta.sampleStats.keptMessages || 0} 条（来自 ${meta.sampleStats.keptSessions || 0} 个会话），忽略任务内容 ${meta.sampleStats.ignoredMessages || 0} 条`)
        : null,
      meta.evidence && meta.evidence.length > 0
        ? h('details', { className: 'pdv-details' },
            h('summary', null, `证据摘录（${meta.evidence.length} 条）`),
            h('ul', null, meta.evidence.map((e, i) => h('li', { key: i }, `“${typeof e === 'string' ? e : (e && e.quote) || ''}”`)))
          )
        : null
    )

    const actionBar = h('div', { className: 'pdv-sticky' },
      h('div', { className: 'pdv-sticky-info' },
        dirty
          ? h('span', { className: 'pdv-dirty' }, h('span', { className: 'pdv-dot' }), '有未保存修改')
          : h('span', { className: 'pdv-muted' }, hasDraftText ? (currentProfile?.name ? `草稿对应档案「${currentProfile.name}」` : '草稿已保存') : '尚无草稿：先开始蒸馏或手动填写')
      ),
      h('div', { className: 'pdv-sticky-actions' },
        h('button', { className: 'pdv-btn ghost', disabled: busy !== '' || (!hasDraftText && !dirty), onClick: clearDraft }, '清空草稿'),
        h('button', { className: 'pdv-btn', disabled: busy !== '' || !hasDraftText, onClick: onSaveOnly }, '仅保存档案'),
        h('button', { className: 'pdv-btn primary', disabled: busy !== '' || !hasDraftText, onClick: onSaveAndApply }, '保存并应用')
      )
    )

    const railPersona = h('div', { className: 'pdv-card' },
      h('div', { className: 'pdv-card-head' },
        h('h3', null, '当前会话人设'),
        binding
          ? h('span', { className: `pdv-badge${bindingEnabled ? ' ok' : ' warn'}` }, bindingEnabled ? '生效中' : '已暂停')
          : h('span', { className: 'pdv-badge ins' }, '未绑定')
      ),
      binding && boundProfile
        ? h('div', null,
            h('div', { className: 'pdv-rail-name' }, boundProfile.name || '未命名人设'),
            ['personality', 'persona', 'tone'].map((key) => h('div', { className: 'pdv-rail-line', key },
              h('span', { className: 'pdv-rail-key' }, FIELD_LABEL[key]),
              h('span', { className: 'pdv-rail-val' }, clip(boundProfile[key] || '—', 52))
            )),
            h('div', { className: 'pdv-muted pdv-rail-meta' },
              `${binding.appliedAt ? `应用时间 ${fmtTime(binding.appliedAt)}` : '已应用'}${boundProfile.cardRef && boundProfile.cardRef.applied ? ` · 参考认知卡 v${boundProfile.cardRef.cardVersion}` : ''}`
            ),
            h('div', { className: 'pdv-row pdv-rail-actions' },
              h('button', { className: 'pdv-btn small', disabled: busy !== '', onClick: toggleBinding }, bindingEnabled ? '暂停注入' : '恢复注入'),
              h('button', { className: 'pdv-btn small', disabled: busy !== '' || !boundProfileFull, onClick: () => editProfileInEditor(boundProfileFull) }, '编辑'),
              h('button', { className: 'pdv-btn small danger', disabled: busy !== '', onClick: unbindCurrent }, '解除')
            )
          )
        : h('div', null,
            h('div', { className: 'pdv-muted', style: { marginBottom: '8px' } }, '当前会话还没有绑定人设。可先蒸馏并“保存并应用”，或直接选择已有档案：'),
            profiles.length > 0
              ? h('div', { className: 'pdv-row' },
                  h('select', {
                    className: 'pdv-select',
                    style: { flex: '1', minWidth: '120px', width: 'auto' },
                    value: pickProfileId,
                    onChange: (e) => setPickProfileId(e.target.value),
                  },
                    h('option', { value: '' }, '选择已有档案…'),
                    profiles.map((p) => h('option', { key: p.id, value: p.id }, p.name || '未命名人设'))
                  ),
                  h('button', {
                    className: 'pdv-btn small primary',
                    disabled: busy !== '' || !pickProfileId,
                    onClick: () => applyExisting(profilesById.get(pickProfileId)),
                  }, '应用到本会话')
                )
              : h('div', { className: 'pdv-hint' }, '档案库为空：先完成一次蒸馏并保存。')
          ),
      boundProfile && ownerCard && ownerUsable && boundProfile.cardRef && boundProfile.cardRef.applied && Number(boundProfile.cardRef.cardVersion) < Number(ownerCard.cardVersion)
        ? h('div', { className: 'pdv-hint', style: { marginTop: '8px' } },
            `档案参考的是认知卡 v${boundProfile.cardRef.cardVersion}，当前已是 v${ownerCard.cardVersion}，可重新蒸馏以带上新卡。`
          )
        : null
    )

    const railOwner = h('div', { className: 'pdv-card' },
      h('div', { className: 'pdv-card-head' },
        h('h3', null, '机主认知卡'),
        h('span', { className: 'pdv-badge ins' }, '全局生效')
      ),
      !ownerEnabled
        ? h('div', null,
            h('div', { className: 'pdv-muted', style: { marginBottom: '8px' } }, '认知卡总开关已关闭：蒸馏与运行时注入回退 v0.2 行为，数据保留。'),
            h('button', { className: 'pdv-btn', disabled: ownerBusy !== '', onClick: () => setDrawer(true) }, '打开认知卡设置')
          )
        : !ownerCard
          ? h('div', null,
              h('div', { className: 'pdv-muted', style: { marginBottom: '8px' } }, `尚未建立认知卡。将汇总日常闲聊里的机主消息（至少 ${ownerMinMessages} 条），归纳沟通偏好并影响蒸馏与语气。`),
              h('button', { className: 'pdv-btn primary', disabled: ownerBusy !== '' || busy === 'distill', onClick: runOwnerBuild }, ownerBusy === 'build' ? '正在生成…' : '生成认知卡')
            )
          : h('div', null,
              h('div', { className: 'pdv-rail-name' }, `全局认知卡 v${ownerCard.cardVersion}`),
              h('div', { className: 'pdv-rail-line clamp2' }, ownerCard.summary || '—'),
              (ownerCard.tips || []).length > 0
                ? h('div', { className: 'pdv-tips' }, (ownerCard.tips || []).slice(0, 3).map((t, i) => h('span', { className: 'pdv-tip', key: i }, t)))
                : null,
              h('div', { className: 'pdv-muted pdv-rail-meta' },
                `高置信维度 ${Number(ownerStatus.highConfDimCount) || 0} 个 · 更新于 ${fmtTime(ownerCard.updatedAt)}${ownerStatus.stale ? ' · 已超 30 天未更新' : ''}`
              ),
              !ownerUsable ? h('div', { className: 'pdv-warn-line', style: { marginTop: '4px' } }, '高置信维度不足 2 个或已过期：本次蒸馏不会参考，也暂不注入。') : null,
              ownerNewCount >= ownerRefreshHint && ownerRefreshHint > 0
                ? h('div', { className: 'pdv-warn-line', style: { marginTop: '4px' } }, `新增约 ${ownerNewCount} 条机主闲聊，可更新认知卡。`)
                : null,
              h('div', { className: 'pdv-row pdv-rail-actions' },
                h('button', { className: 'pdv-btn small', disabled: ownerBusy !== '' || busy === 'distill', onClick: () => setDrawer(true) }, '查看 / 纠正'),
                h('button', { className: 'pdv-btn small', disabled: ownerBusy !== '' || busy === 'distill', onClick: runOwnerBuild }, ownerBusy === 'build' ? '更新中…' : '更新认知卡')
              ),
              h('div', { className: 'pdv-hint', style: { marginTop: '6px' } }, '认知卡是全局的：修改会影响所有绑定会话的运行时适配。')
            )
    )

    const lowerQuery = query.trim().toLowerCase()
    const visibleProfiles = profiles.filter((p) => !lowerQuery || `${p.name || ''} ${p.personality || ''} ${p.persona || ''} ${p.tone || ''}`.toLowerCase().includes(lowerQuery))
    const profileCounts = new Map()
    for (const b of Object.values(bindings)) {
      if (b && b.profileId) profileCounts.set(b.profileId, (profileCounts.get(b.profileId) || 0) + 1)
    }

    const libraryView = h('div', { className: 'pdv-library' },
      h('div', { className: 'pdv-library-head' },
        h('input', {
          className: 'pdv-input',
          placeholder: '搜索档案名称或三栏内容…',
          value: query,
          'aria-label': '搜索人设档案',
          onChange: (e) => setQuery(e.target.value),
        }),
        h('button', { className: 'pdv-btn', onClick: exportAll }, '导出全部 JSON')
      ),
      profiles.length === 0
        ? h('div', { className: 'pdv-card pdv-empty-state' },
            h('div', { className: 'pdv-empty-title' }, '还没有人设档案'),
            h('div', { className: 'pdv-muted' }, '回到“本会话”，蒸馏后点击“保存并应用”即可生成第一份档案。')
          )
        : visibleProfiles.length === 0
          ? h('div', { className: 'pdv-card pdv-empty-state' }, h('div', { className: 'pdv-muted' }, '没有匹配的档案。'))
          : h('div', { className: 'pdv-profile-grid' },
              visibleProfiles.map((p) => {
                const src = p.source || {}
                const cardRef = src.cardRef
                const count = profileCounts.get(p.id) || 0
                const isBoundHere = Boolean(binding && binding.profileId === p.id)
                return h('div', { className: `pdv-profile-card${isBoundHere ? ' current' : ''}`, key: p.id },
                  h('div', { className: 'pdv-card-head' },
                    h('strong', null, p.name || '未命名人设'),
                    isBoundHere
                      ? h('span', { className: 'pdv-badge ok' }, '当前会话使用中')
                      : count > 0
                        ? h('span', { className: 'pdv-badge biz' }, `已绑定 ${count} 个会话`)
                        : h('span', { className: 'pdv-badge ins' }, '未绑定')
                  ),
                  ['personality', 'persona', 'tone'].map((key) => h('div', { className: 'pdv-rail-line', key },
                    h('span', { className: 'pdv-rail-key' }, FIELD_LABEL[key]),
                    h('span', { className: 'pdv-rail-val' }, clip(p[key] || '—', 64))
                  )),
                  h('div', { className: 'pdv-muted pdv-rail-meta' },
                    `来源：${src.sessionTitle || '—'} · ${src.channel === 'llm' ? 'LLM 分析' : '规则统计'}${cardRef && cardRef.applied ? ` · 参考认知卡 v${cardRef.cardVersion}` : ''} · 更新于 ${fmtTime(p.updatedAt)}`
                  ),
                  h('div', { className: 'pdv-row pdv-rail-actions' },
                    isBoundHere && bindingEnabled
                      ? h('button', { className: 'pdv-btn small', disabled: true }, '已应用到本会话')
                      : h('button', { className: 'pdv-btn small primary', disabled: busy !== '', onClick: () => applyExisting(p) }, '应用到本会话'),
                    h('button', { className: 'pdv-btn small', disabled: busy !== '', onClick: () => editProfileInEditor(p) }, '载入编辑'),
                    h('button', { className: 'pdv-btn small danger', disabled: busy !== '', onClick: () => deleteProfileById(p) }, '删除')
                  )
                )
              })
            )
    )

    const renderOwnerDim = (dim) => {
      const usableDim = dim.status === 'active' && Number(dim.confidence) >= ownerMinConfidence
      const statusText = dim.status === 'active'
        ? (usableDim ? '已生效' : '把握不大')
        : dim.status === 'rejected' ? '已驳回' : '证据不足'
      const badgeCls = dim.status === 'active' ? (usableDim ? ' ok' : ' warn') : dim.status === 'rejected' ? ' warn' : ' ins'
      const isEditing = editingDim === dim.id
      const confPct = Math.max(0, Math.min(100, Math.round(Number(dim.confidence || 0) * 100)))
      return h('div', { className: 'pdv-dim', key: dim.id },
        h('div', { className: 'pdv-dim-head' },
          h('span', { className: 'pdv-dim-title' }, `${dim.id} · ${dim.name}`),
          h('span', { className: `pdv-badge${badgeCls}` }, dim.locked ? `${statusText} · 已锁定` : statusText)
        ),
        isEditing
          ? h('div', null,
              h('input', {
                className: 'pdv-input pdv-inline-input',
                value: editValue,
                maxLength: 40,
                placeholder: '用行为与偏好描述，最多 40 字',
                onChange: (e) => setEditValue(e.target.value),
              }),
              h('div', { className: 'pdv-row', style: { marginTop: '6px' } },
                h('button', { className: 'pdv-btn small primary', disabled: ownerBusy !== '', onClick: () => saveEditDim(dim) }, '保存'),
                h('button', {
                  className: 'pdv-btn small',
                  disabled: ownerBusy !== '',
                  onClick: () => {
                    setEditingDim(null)
                    setEditValue('')
                  },
                }, '取消'),
                h('span', { className: 'pdv-hint' }, `${charCount(editValue)} / 40`)
              )
            )
          : h('div', { className: 'pdv-dim-val' },
              dim.value || (dim.status === 'rejected' ? `已驳回，不再影响蒸馏与对话${dim.rejectReason ? `（${dim.rejectReason}）` : ''}` : '证据不足，暂未判断')
            ),
        dim.status === 'active'
          ? h('div', { className: 'pdv-dim-meta' },
              h('span', null, `置信度 ${Number(dim.confidence || 0).toFixed(2)}`),
              h('span', { className: 'pdv-confbar', 'aria-hidden': 'true' }, h('span', { style: { width: `${confPct}%` } })),
              h('span', null, `证据 ${(dim.evidence || []).length} 条`),
              dim.editedBy === 'user' ? h('span', null, '已人工编辑') : null
            )
          : null,
        dim.evidence && dim.evidence.length > 0
          ? h('details', { className: 'pdv-details' },
              h('summary', null, `查看原话证据（${dim.evidence.length} 条）`),
              h('ul', null, dim.evidence.map((e, i) => h('li', { key: i }, `“${e.quote}”（${e.seq ? `#${e.seq}` : '—'}）`)))
            )
          : null,
        h('div', { className: 'pdv-dim-actions' },
          h('button', { className: 'pdv-btn small', disabled: ownerBusy !== '' || isEditing, onClick: () => startEditDim(dim) }, '编辑'),
          dim.status === 'rejected'
            ? h('button', { className: 'pdv-btn small', disabled: ownerBusy !== '', onClick: () => restoreDim(dim) }, dim.prevValue ? '恢复此维度' : '恢复待判断')
            : h('button', { className: 'pdv-btn small', disabled: ownerBusy !== '' || dim.status !== 'active', onClick: () => toggleLockDim(dim) }, dim.locked ? '取消锁定' : '锁定'),
          dim.status !== 'rejected'
            ? h('button', { className: 'pdv-btn small danger', disabled: ownerBusy !== '', onClick: () => rejectDim(dim) }, '这不像我')
            : null
        )
      )
    }

    const ownerDims = ownerCard ? ownerCard.dimensions || [] : []
    const drawerEl = drawer
      ? h('div', {
          className: 'pdv-overlay',
          onClick: (e) => {
            if (e.target === e.currentTarget) setDrawer(false)
          },
        },
          h('div', { className: 'pdv-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '机主认知卡' },
            h('div', { className: 'pdv-drawer-head' },
              h('div', null,
                h('div', { className: 'pdv-drawer-title' }, '机主认知卡'),
                h('div', { className: 'pdv-hint' }, '全局生效：修改会影响所有绑定会话的运行时适配；锁定与驳回项不会被自动更新覆盖。')
              ),
              h('button', { className: 'pdv-btn', 'aria-label': '关闭认知卡抽屉', onClick: () => setDrawer(false) }, '关闭')
            ),
            h('div', { className: 'pdv-drawer-body' },
              !ownerEnabled
                ? h('div', { className: 'pdv-card pdv-empty-state' },
                    h('div', { className: 'pdv-empty-title' }, '机主认知卡总开关已关闭'),
                    h('div', { className: 'pdv-muted', style: { marginBottom: '10px' } }, '入口隐藏，蒸馏与运行时注入全部按 v0.2 行为执行；已有卡片数据保留。'),
                    h('button', {
                      className: 'pdv-btn primary',
                      disabled: ownerBusy !== '',
                      onClick: () => changeOwnerSetting('ownerCardEnabled', true),
                    }, '重新启用认知卡')
                  )
                : !ownerCard
                  ? h('div', { className: 'pdv-card pdv-empty-state' },
                      h('div', { className: 'pdv-empty-title' }, '还没有机主认知卡'),
                      h('div', { className: 'pdv-muted', style: { marginBottom: '10px' } }, `将汇总可用日常会话里的机主闲聊（至少 ${ownerMinMessages} 条机主消息），归纳沟通偏好并影响蒸馏与语气。`),
                      h('button', {
                        className: 'pdv-btn primary',
                        disabled: ownerBusy !== '' || busy === 'distill',
                        onClick: runOwnerBuild,
                      }, ownerBusy === 'build' ? '正在生成认知卡…' : '从可用日常会话生成认知卡')
                    )
                  : h('div', null,
                      h('div', { className: 'pdv-summary-box' },
                        h('div', { className: 'pdv-card-head' },
                          h('span', { className: 'pdv-field-label' }, '认知摘要'),
                          h('button', { className: 'pdv-btn small', disabled: ownerBusy !== '', onClick: editOwnerSummary }, '编辑摘要')
                        ),
                        h('div', null, ownerCard.summary || '—')
                      ),
                      h('div', { className: 'pdv-muted' },
                        `来源：${(ownerCard.sources && ownerCard.sources.sessionIds || []).length} 个会话 · ${ownerCard.sources && ownerCard.sources.ownerMessages || 0} 条机主闲聊消息 · ${ownerCard.sources && ownerCard.sources.segments || 0} 个闲聊片段 · ${ownerCard.channel === 'llm' ? 'LLM 分析' : '规则统计'}${ownerCard.model ? `（${ownerCard.model}）` : ''} · 更新于 ${fmtTime(ownerCard.updatedAt)}`
                      ),
                      ownerCard.fallbackReason ? h('div', { className: 'pdv-warn-line', style: { marginTop: '4px' } }, `降级原因：${ownerCard.fallbackReason}`) : null,
                      ownerNewCount >= ownerRefreshHint && ownerRefreshHint > 0
                        ? h('div', { className: 'pdv-warn-line', style: { marginTop: '4px' } }, `自上次建卡以来，所选会话新增了约 ${ownerNewCount} 条机主闲聊消息，可点“更新认知卡”刷新。`)
                        : null,
                      ownerStatus.stale ? h('div', { className: 'pdv-warn-line', style: { marginTop: '4px' } }, '这张认知卡已超过 30 天未更新：置信度会自动降权，90 天后停止注入。') : null,
                      !ownerUsable ? h('div', { className: 'pdv-warn-line', style: { marginTop: '4px' } }, '当前可用高置信维度不足 2 个（或已过期）：蒸馏时不会参考此卡，也暂不注入对话；可编辑、锁定维度，或重新生成。') : null,
                      h('div', { className: 'pdv-row pdv-drawer-actions' },
                        h('button', { className: 'pdv-btn primary', disabled: ownerBusy !== '' || busy === 'distill', onClick: runOwnerBuild }, ownerBusy === 'build' ? '处理中…' : '从可用日常会话更新认知卡'),
                        h('button', { className: 'pdv-btn danger', disabled: ownerBusy !== '', onClick: deleteOwnerCard }, '删除认知卡')
                      ),
                      h('div', { className: 'pdv-dim-grid' }, ownerDims.map(renderOwnerDim)),
                      ownerCard.history && ownerCard.history.length > 0
                        ? h('details', { className: 'pdv-details' },
                            h('summary', null, `历史版本（${ownerCard.history.length} 个快照，保留最近 5 个）`),
                            h('ul', null, ownerCard.history.map((hst) => h('li', { key: `${hst.cardVersion}-${hst.savedAt}` },
                              `v${hst.cardVersion} · ${hst.reason === 'edit' ? '人工编辑' : '重新生成'} · ${fmtTime(hst.savedAt)} · ${hst.summary || '—'} `,
                              h('button', {
                                className: 'pdv-btn small',
                                disabled: ownerBusy !== '',
                                onClick: () => restoreOwnerVersion(hst.cardVersion),
                              }, '回滚到此版本')
                            )))
                          )
                        : null,
                      h('div', { className: 'pdv-divider' }),
                      h('div', { className: 'pdv-switch-row' },
                        h('div', null,
                          h('div', { className: 'pdv-field-label' }, '启用机主认知卡'),
                          h('div', { className: 'pdv-hint' }, '总开关：关闭后隐藏认知卡数据，蒸馏与注入全部回退 v0.2 行为（数据保留）。')
                        ),
                        h('button', {
                          className: `pdv-btn${ownerEnabled ? ' primary' : ''}`,
                          disabled: ownerBusy !== '',
                          onClick: () => changeOwnerSetting('ownerCardEnabled', !ownerEnabled),
                        }, ownerEnabled ? '已开启' : '已关闭')
                      ),
                      h('div', { className: 'pdv-switch-row' },
                        h('div', null,
                          h('div', { className: 'pdv-field-label' }, '运行时注入认知适配段'),
                          h('div', { className: 'pdv-hint' }, `作为独立段 persona-distiller:owner-card 拼在人设段之后；只取高置信维度，正文 ≤${ownerMaxChars} 字。`)
                        ),
                        h('button', {
                          className: `pdv-btn${ownerInjection ? ' primary' : ''}`,
                          disabled: ownerBusy !== '' || !ownerEnabled,
                          onClick: () => changeOwnerSetting('ownerCardInjection', !ownerInjection),
                        }, ownerInjection ? '已开启' : '已关闭')
                      ),
                      h('div', { className: 'pdv-hint', style: { marginTop: '6px' } },
                        `置信门槛 ${ownerMinConfidence} · 最多 ${ownerMaxChars} 字 · 30 天后降权 0.10 · 90 天后停止注入。`
                      )
                    )
            )
          )
        )
      : null

    const body = view === 'profiles'
      ? libraryView
      : h('div', null,
          sessionStrip,
          judgePanel,
          h('div', { className: 'pdv-cols' },
            h('div', { className: 'pdv-main' }, distillCard, editorCard, actionBar),
            h('div', { className: 'pdv-rail' }, railPersona, railOwner)
          )
        )

    const viewTabs = h('div', { className: 'pdv-subtabs', role: 'tablist', 'aria-label': '工作台视图' },
      h('button', {
        type: 'button',
        role: 'tab',
        'aria-selected': view === 'session',
        className: `pdv-subtab${view === 'session' ? ' on' : ''}`,
        onClick: () => setView('session'),
      }, '本会话'),
      h('button', {
        type: 'button',
        role: 'tab',
        'aria-selected': view === 'profiles',
        className: `pdv-subtab${view === 'profiles' ? ' on' : ''}`,
        onClick: () => setView('profiles'),
      }, `档案库${profiles.length ? `（${profiles.length}）` : ''}`)
    )

    return h('div', { className: 'pdv-root' },
      h('style', null, STYLES),
      h('div', { className: 'pdv-inner' },
        header,
        viewTabs,
        message
          ? h('div', { className: `pdv-msg ${message.kind}`, role: 'status' },
              h('span', null, message.text),
              h('button', { className: 'pdv-msg-close', 'aria-label': '关闭提示', onClick: () => setMessage(null) }, '×')
            )
          : null,
        body,
        h('div', { className: 'pdv-footnote' },
          '数据只保存在本机 ~/.dsh/storages/dsh-persona-distiller/；蒸馏只采样保留的日常闲聊片段；认知卡只描述沟通偏好与相处线索，不做心理诊断、不推断敏感属性、不承担事实记忆；结果仅供表达风格参考。'
        )
      ),
      drawerEl
    )
  }

  return {
    inject: ['slots'],
    apply(ctx) {
      ctx.slots.inject('settings.section', () =>
        ctx.slots.register({
          name: 'settings.section',
          id: 'persona-distiller',
          order: 61,
          label: () => t('人格蒸馏'),
          locale: 'persona-distiller',
        }, PersonaDistillerPage)
      )
      // 会话页顶部「对话 / 二审 / 上下文 / 人格」：紧跟在上下文（order 30）之后。
      // 旧版宿主或该槽位不可用时静默跳过，设置页入口仍然可用。
      try {
        if (ctx.slots && typeof ctx.slots.inject === 'function' && typeof ctx.slots.register === 'function') {
          ctx.slots.inject('conversation.view', () =>
            ctx.slots.register({
              name: 'conversation.view',
              id: 'conv-persona',
              order: 31,
              label: () => t('人格'),
              locale: 'persona-distiller',
            }, PersonaConversationTab)
          )
        }
      } catch (err) {
        // 页签是增益入口，不可用时不影响设置页
      }
    },
  }
}

// 宿主按包名请求 client 模块；同时保留短名别名，兼容旧版 profile 解析。
window.__ModuleLoader__.load({ id: '@local/dsh-persona-distiller', factory: personaDistillerFactory })
window.__ModuleLoader__.load({ id: 'dsh-persona-distiller', factory: personaDistillerFactory })
