/**
 * 插件级常量与默认配置。
 *
 * DEFAULTS 合并了会话筛选（FILTER_DEFAULTS）与机主认知卡（OWNER_CARD_DEFAULTS）
 * 两套默认值，供 stores / service / 入口共用，保证口径一致。
 */
import { FILTER_DEFAULTS } from './filter.js'
import { OWNER_CARD_DEFAULTS } from './owner-card.js'

export const DEFAULTS = {
  useLlm: true,
  maxInputChars: 12000,
  maxProfiles: 50,
  promptOrder: 5,
  llmTimeoutMs: 30000,
  ...FILTER_DEFAULTS,
  ...OWNER_CARD_DEFAULTS,
}

/** 单次蒸馏最多选择的会话数。 */
export const MAX_DISTILL_SESSIONS = 5
/** 单次建卡最多选择的会话数。 */
export const MAX_OWNER_CARD_SESSIONS = 10
/** 会话判定人工覆盖的合法取值。 */
export const OVERRIDE_VALUES = ['auto', 'chat', 'task']

/** HTTP 接口前缀（宿主 webServer 注册用）。 */
export const API_PREFIX = '/plugins/dsh-persona-distiller/api'
/** 人格注入系统提示词段名（systemPrompt.section）。 */
export const SECTION_NAME = 'persona-distiller:active'
