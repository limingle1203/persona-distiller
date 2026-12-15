/**
 * 字数上限与数值边界（可覆盖配置）。
 *
 * 覆盖方式：设置环境变量 `PD_CAPS_JSON`（JSON 对象，只写要改的键），
 * 例如 `{"personality":400,"tone":260}`。未提供的键沿用默认值。
 * 覆盖值做同源校验：只接受有限正整数，越界回退默认。
 */
const DEFAULT_CAPS = { personality: 300, persona: 300, tone: 200, name: 40, evidence: 80 }

function clampPositive(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.max(1, Math.round(n)) : fallback
}

function loadCaps() {
  const out = { ...DEFAULT_CAPS }
  try {
    const raw = process.env?.PD_CAPS_JSON
    if (!raw) return out
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out
    for (const key of Object.keys(DEFAULT_CAPS)) {
      if (parsed[key] !== undefined) out[key] = clampPositive(parsed[key], DEFAULT_CAPS[key])
    }
  } catch {
    /* 覆盖解析失败时沿用默认 */
  }
  return out
}

/** 三栏字数上限（ personality / persona / tone / name / evidence ）。 */
export const CAPS = loadCaps()

/** 字数上限默认值（未覆盖），供文档与测试引用。 */
export const DEFAULT_CAPS_EXPORT = DEFAULT_CAPS
