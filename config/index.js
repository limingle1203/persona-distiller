/**
 * 可覆盖配置面（config/）统一出口。
 *
 * 设计目标（开源计划书 O1/第三章四）：把「换词典 / 改提示词 / 加维度 / 调字数」从
 * 「改源码」降级为「改一个配置文件或设一个环境变量」。
 *
 * 覆盖入口（均为进程启动时读取一次，含同源校验，失败回退默认）：
 *   - PD_CAPS_JSON       → 字数上限          （config/limits.js）
 *   - PD_LEXICON_JSON    → 数组型词表        （config/lexicon.js）
 *   - PD_PROMPTS_JSON    → 三个提示词模板    （config/prompts.js）
 *   - PD_DIMENSIONS_JSON → 六维名称          （config/dimensions.js）
 *
 * 正则类词表不接受覆盖，避免注入非法表达式；维度 id 固定 D1–D6（存储 schema 依赖），仅名称可改。
 * core/ 与 runtime/ 通过 re-export 保持原导出名兼容，外部调用方无需改动。
 */
export { CAPS, DEFAULT_CAPS_EXPORT } from './limits.js'
export * from './lexicon.js'
export {
  DISTILL_SYSTEM_PROMPT,
  ARBITER_SYSTEM_PROMPT,
  OWNER_CARD_SYSTEM_PROMPT,
} from './prompts.js'
export {
  OWNER_CARD_DIMS,
  OWNER_CARD_DIM_NAMES,
  DIM_ORDER_FOR_TIPS,
  DIM_ORDER_FOR_CONDITION,
} from './dimensions.js'

/** 覆盖键清单，供文档与自检引用。 */
export const CONFIG_OVERRIDE_KEYS = [
  'PD_CAPS_JSON',
  'PD_LEXICON_JSON',
  'PD_PROMPTS_JSON',
  'PD_DIMENSIONS_JSON',
]
