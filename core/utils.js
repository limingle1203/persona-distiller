/**
 * core/utils.js — 通用纯函数工具。
 * 无 IO、无第三方依赖；供 core / runtime / config 复用，可用 node:test 直接单测。
 */

export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

export const clipChars = (text, max) => {
  const chars = [...String(text ?? '')]
  return chars.length > max ? `${chars.slice(0, Math.max(0, max - 1)).join('')}…` : chars.join('')
}

export const cleanOneLine = (text) => String(text ?? '').replace(/\s+/g, ' ').trim()

export const round2 = (n) => Math.round(n * 100) / 100

export const clamp = (n, min, max) => Math.min(max, Math.max(min, n))

export function sanitizeText(value, max = 300) {
  let s = String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  // 避免被系统提示词模板当作 {{变量}} 插值；本插件虽用 interpolate:false，仍在入口清洗。
  s = s.replaceAll('{{', '{').replaceAll('}}', '}')
  s = s.replace(/^```(?:json|markdown|md|text)?\s*/i, '').replace(/\s*```$/i, '').trim()
  return [...s].slice(0, max).join('')
}

export function httpError(status, code, message) {
  const err = new Error(message)
  err.status = status
  err.code = code
  err.expose = true
  return err
}

export function sanitizeSampleStats(raw) {
  const src = isObject(raw) ? raw : {}
  const int = (key) => (Number.isFinite(Number(src[key])) ? clamp(Math.round(Number(src[key])), 0, 1000000) : 0)
  return {
    filtered: src.filtered !== false,
    keptSessions: int('keptSessions'),
    keptMessages: int('keptMessages'),
    keptUserTurns: int('keptUserTurns'),
    skippedSessions: int('skippedSessions'),
    ignoredMessages: int('ignoredMessages'),
    segments: int('segments'),
  }
}

export function sanitizeCardRef(raw) {
  if (!isObject(raw)) return null
  const out = { applied: raw.applied === true }
  if (Number.isFinite(Number(raw.cardVersion))) out.cardVersion = Math.max(1, Math.round(Number(raw.cardVersion)))
  if (typeof raw.tipsHash === 'string' && raw.tipsHash) out.tipsHash = sanitizeText(raw.tipsHash, 24)
  if (typeof raw.influence === 'string' && raw.influence) out.influence = sanitizeText(raw.influence, 120)
  if (typeof raw.reason === 'string' && raw.reason) out.reason = sanitizeText(raw.reason, 60)
  return out
}
