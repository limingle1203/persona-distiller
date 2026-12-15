/**
 * core/analyze.js — 采样与规则分析（纯函数）。
 * 无 IO、无第三方依赖；供 Host 蒸馏兜底使用，可独立测试。
 */
import { clipChars, cleanOneLine, round2, clamp } from './utils.js'
import { EMOJI_RE, PARTICLE_RE, FILLERS, CAPS } from '../config/index.js'

// 从可覆盖配置面导入并原样 re-export，外部调用方无需改动。
export { EMOJI_RE, PARTICLE_RE, FILLERS, CAPS }

function clipMessageText(text, max) {
  return clipChars(cleanOneLine(text), max)
}

/** 从对话里取一份受字数预算约束的样本：最近消息优先，较早消息等距抽样。 */
export function sampleTranscript(messages, budgetChars) {
  const lineOf = (m, cap) => `${m.role === 'user' ? '用户' : '助手'}：${clipMessageText(m.text, cap)}`
  const full = messages.map((m) => lineOf(m, 4000)).join('\n')
  if ([...full].length <= budgetChars) return full
  const recentTarget = Math.floor(budgetChars * 0.7)
  const recent = []
  let used = 0
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const line = lineOf(messages[i], 1200)
    const len = [...line].length + 1
    if (recent.length > 0 && used + len > recentTarget) break
    recent.unshift(line)
    used += len
  }
  const earlierCount = messages.length - recent.length
  const remaining = Math.max(0, budgetChars - used)
  const head = []
  if (earlierCount > 0 && remaining > 100) {
    const pick = Math.min(earlierCount, 12)
    const per = clamp(Math.floor(remaining / pick) - 2, 60, 300)
    let acc = 0
    for (let k = 0; k < pick; k += 1) {
      const idx = Math.floor((k * earlierCount) / pick)
      const line = lineOf(messages[idx], per)
      const len = [...line].length + 1
      if (acc + len > remaining) break
      head.push(line)
      acc += len
    }
  }
  return [...head, ...recent].join('\n')
}

export function computeRuleStats(messages) {
  const all = Array.isArray(messages) ? messages : []
  const assistant = all.filter((m) => m.role === 'assistant')
  const target = assistant.length >= 3 ? assistant : all
  const targetCount = target.length || 1
  let chars = 0
  let exclam = 0
  let question = 0
  let emoji = 0
  let tilde = 0
  let shortCount = 0
  const particles = {}
  const fillers = {}
  for (const m of target) {
    const t = m.text || ''
    chars += [...t].length
    exclam += (t.match(/[！!]/g) || []).length
    question += (t.match(/[？?]/g) || []).length
    emoji += (t.match(EMOJI_RE) || []).length
    tilde += (t.match(/[～~]/g) || []).length
    if ([...t].length <= 20) shortCount += 1
    for (const p of t.match(PARTICLE_RE) || []) particles[p] = (particles[p] || 0) + 1
    for (const f of FILLERS) {
      const count = t.split(f).length - 1
      if (count > 0) fillers[f] = (fillers[f] || 0) + count
    }
  }
  const top = (obj, n) => Object.entries(obj).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n)
  const userCorpus = all.filter((m) => m.role === 'user').map((m) => m.text).join('\n')
  const corpus = all.map((m) => m.text).join('\n')
  const particleTotal = Object.values(particles).reduce((a, b) => a + b, 0)
  return {
    analyzedMessages: target.length,
    messageCount: all.length,
    assistantCount: assistant.length,
    avgChars: round2(chars / targetCount),
    shortRatio: round2(shortCount / targetCount),
    exclamPerMsg: round2(exclam / targetCount),
    questionPerMsg: round2(question / targetCount),
    emoji,
    tilde,
    particles: top(particles, 3),
    particlePerMsg: round2(particleTotal / targetCount),
    fillers: top(fillers, 3),
    hasCodeTalk: /(代码|报错|函数|接口|bug|debug|脚本|命令|部署|测试|重构)/i.test(userCorpus + '\n' + corpus),
    hasTeaching: /(教我|讲解|讲一下|讲题|知识点|步骤|怎么理解|原理|举例|解题|公式|推导)/.test(userCorpus + '\n' + corpus),
    hasEmotional: /(难过|开心|焦虑|烦|崩溃|委屈|喜欢你|谢谢|陪我)/.test(userCorpus + '\n' + corpus),
  }
}

function pickEvidence(messages, limit = 4) {
  const candidates = (messages || [])
    .filter((m) => m.role === 'assistant')
    .map((m) => cleanOneLine(m.text))
    .filter((t) => [...t].length >= 8 && [...t].length <= 200 && !t.startsWith('```'))
  if (candidates.length === 0) return []
  const n = Math.min(limit, candidates.length)
  const picked = []
  for (let i = 0; i < n; i += 1) {
    const idx = Math.floor(((i + 0.5) * candidates.length) / n)
    const item = candidates[Math.min(candidates.length - 1, idx)]
    if (!picked.includes(item)) picked.push(item)
  }
  return picked.map((t) => clipChars(t, CAPS.evidence))
}

/** 本地规则统计兜底：不依赖网络与额度，结果来源标记为 rule。chatOnly 时不从任务表现推断角色。 */
export function ruleAnalyze(messages, precomputedStats, options = {}) {
  const stats = precomputedStats || computeRuleStats(messages)
  const traits = []
  if (stats.avgChars <= 20) traits.push('表达偏简洁，习惯短句直接给结论')
  else if (stats.avgChars >= 55) traits.push('表达较舒展，愿意交代背景与推理过程')
  else traits.push('表达详略适中，句子长度自然')
  if (stats.questionPerMsg >= 0.35) traits.push('常用提问或反问推进对话，把选择权交回给对方')
  else if (stats.exclamPerMsg >= 0.4) traits.push('语气有感染力，情绪表达较外放')
  else traits.push('语气总体平稳克制')
  if (stats.particlePerMsg >= 0.5 && stats.particles.length > 0) {
    traits.push(`口语化明显，常带“${stats.particles.map((p) => p[0]).join('、')}”等语气词`)
  } else {
    traits.push('书面感偏强，少用语气词')
  }
  if (stats.emoji > 0 || stats.tilde / Math.max(1, stats.analyzedMessages) >= 0.2) {
    traits.push('会用表情、波浪号等缓和语气')
  }
  if (stats.shortRatio >= 0.5) traits.push('偏好短句、要点式表达')
  const personality = clipChars(`${traits.slice(0, 5).join('；')}。`, CAPS.personality)

  let personaCore
  if (options && options.chatOnly) {
    personaCore = stats.hasEmotional
      ? '偏倾听陪伴型聊天对象：先接住情绪，再顺着话题聊下去'
      : '平等对话型聊天对象：先回应对方的话，再自然补充自己的想法'
  } else if (stats.hasCodeTalk) personaCore = '偏工程搭档型助手：先定位问题，再给出可执行的步骤与取舍'
  else if (stats.hasTeaching) personaCore = '偏讲解型助手：习惯由浅入深、分步骤说明'
  else if (stats.hasEmotional) personaCore = '偏倾听陪伴型助手：先接住情绪，再给建议'
  else personaCore = '平等对话型助手：先回答问题，再补充必要细节'
  const persona = clipChars(`${personaCore}；交流平视，不讨好、不居高临下，不确定时会明说。`, CAPS.persona)

  const toneParts = [
    stats.avgChars <= 20 ? '以短句为主' : stats.avgChars >= 55 ? '以完整的解释性句子为主' : '长短句搭配自然',
  ]
  const fillerTop = stats.fillers[0]?.[0]
  if (fillerTop) toneParts.push(`常用“${fillerTop}”等过渡语`)
  toneParts.push(stats.exclamPerMsg >= 0.4 ? '感叹号较多、情绪外露' : '感叹号很少、语气平稳')
  if (stats.emoji > 0) toneParts.push('会适度使用表情')
  if (stats.tilde > 0) toneParts.push('偶尔用波浪号缓和语气')
  toneParts.push('少堆术语与客套')
  const tone = clipChars(`${toneParts.join('，')}。`, CAPS.tone)

  const evidence = pickEvidence(messages)
  const base = 0.4 + Math.min(0.18, (stats.analyzedMessages / 200) * 0.18)
  const confidence = round2(clamp(base - (evidence.length < 3 ? 0.04 : 0), 0.35, 0.6))
  return { personality, persona, tone, evidence, confidence }
}
