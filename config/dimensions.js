/**
 * 认知卡六维定义（可覆盖配置）。
 *
 * 六维 id/name 是认知卡的骨架顺序，参与存储归一化与提示词顺序。
 * 覆盖方式：环境变量 `PD_DIMENSIONS_JSON`，值为 `[{"id":"D1","name":"..."}, ...]` 数组。
 * 校验：仅接受 id 为 D1–D6、name 为 1–24 字字符串的项；不合法项回退默认，缺项回退默认。
 * 注意：维度 id 集合本身固定为 D1–D6（存储 schema 依赖），此处只允许改名称，不增删 id。
 */
const DEFAULT_DIMS = [
  { id: 'D1', name: '表达节奏' },
  { id: 'D2', name: '情绪与需求' },
  { id: 'D3', name: '在意与价值排序' },
  { id: 'D4', name: '互动角色期待' },
  { id: 'D5', name: '兴趣与话题偏好' },
  { id: 'D6', name: '沟通雷区与边界' },
]

function loadDimensions() {
  const out = DEFAULT_DIMS.map((d) => ({ ...d }))
  try {
    const raw = process.env?.PD_DIMENSIONS_JSON
    if (!raw) return out
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return out
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const id = String(item.id || '').toUpperCase()
      const target = out.find((d) => d.id === id)
      const name = String(item.name ?? '')
      if (target && name.length >= 1 && [...name].length <= 24) target.name = name
    }
  } catch {
    /* 覆盖解析失败时沿用默认 */
  }
  return out
}

export const OWNER_CARD_DIMS = loadDimensions()
export const OWNER_CARD_DIM_NAMES = Object.fromEntries(OWNER_CARD_DIMS.map((d) => [d.id, d.name]))

/** 适配提示的优先级（雷区 → 角色期待 → 情绪需求 → 节奏）。 */
export const DIM_ORDER_FOR_TIPS = ['D6', 'D4', 'D2', 'D1']
/** 关系条件的拼装顺序。 */
export const DIM_ORDER_FOR_CONDITION = ['D1', 'D2', 'D4', 'D6', 'D3', 'D5']
