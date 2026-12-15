/**
 * 人格蒸馏插件（Persona Distiller）Host 端入口。
 *
 * 职责：
 *  1. 只读解析本机会话日志（~/.dsh/sessions/<工作区>/<会话>/session.v4.jsonl.zstd）；
 *  2. 蒸馏分析：LLM 结构化分析为主，本地规则统计兜底，产出性格 / 人设 / 语气三栏；
 *  3. 档案与绑定存储（~/.dsh/storages/dsh-persona-distiller/state.json）；
 *  4. HTTP 接口（/plugins/dsh-persona-distiller/api/*）；
 *  5. 按会话把已绑定人设注入系统提示词段（systemPrompt.section，order 5）。
 *
 * 不写入会话日志，不依赖第三方 npm 包。
 *
 * 本文件仅承担 Cordis 入口装配；实现分散在 core/（纯函数）与 runtime/（存储、LLM、服务）。
 */
import { isObject, sanitizeText } from './core/utils.js'
import { CAPS } from './core/analyze.js'
import { FILTER_VERSION, normalizeFilterOptions } from './core/filter.js'
import {
  OWNER_CARD_DEFAULTS,
  OWNER_CARD_SECTION,
  OWNER_CARD_VERSION,
  normalizeOwnerCardOptions,
} from './core/owner-card.js'
import { decodeZstdFrames, extractText, parseSessionText } from './core/session.js'
import { sampleTranscript, computeRuleStats, ruleAnalyze } from './core/analyze.js'
import { buildMeta, discoverSessionFiles } from './runtime/session-catalog.js'
import { DEFAULTS, API_PREFIX, SECTION_NAME } from './core/defaults.js'
import { createService } from './runtime/service.js'
import { DISTILL_SYSTEM_PROMPT, buildDistillUserPrompt, resolveModelRoute, normalizeAnalysis } from './runtime/llm.js'
import { DSH_DEPENDENCIES, injectService, registerRoutes, registerPromptSections, resolveLogger } from './runtime/dsh.js'

export { decodeZstdFrames, extractText, parseSessionText, sampleTranscript, computeRuleStats, ruleAnalyze }
export { createService }
export { API_PREFIX, SECTION_NAME }

export const name = 'persona-distiller'
export const inject = []

export function apply(ctx, config = {}) {
  let llmService
  let defaultModelService
  const logger = resolveLogger(ctx)

  const service = createService({
    config: isObject(config) ? config : {},
    dshHome: isObject(config) && typeof config.dshHome === 'string' ? config.dshHome : undefined,
    logger,
    getLlm: () => llmService,
    getDefaultModel: () => {
      try {
        return defaultModelService?.currentSelection?.()
      } catch {
        return undefined
      }
    },
  })

  // 可选依赖：模型服务与默认模型选择；不可用时自动走规则通道。
  if (typeof ctx.inject === 'function') {
    injectService(ctx, 'llm', (v) => {
      llmService = v
    })
    injectService(ctx, 'agentDefaultModel', (v) => {
      defaultModelService = v
    })
  }

  // HTTP 接口：默认走宿主鉴权（浏览器同源请求自带会话凭据）。
  if (typeof ctx.inject === 'function') {
    registerRoutes(ctx, API_PREFIX, async (req, res) => {
      await service.handleRequest(req, res)
    })
    const orderRaw = Number(config?.promptOrder)
    const order = Number.isFinite(orderRaw) ? orderRaw : DEFAULTS.promptOrder
    registerPromptSections(ctx, [
      { name: SECTION_NAME, order, interpolate: false, text: (context) => service.promptForSession(context?.session?.id) },
      { name: OWNER_CARD_SECTION, order: order + 1, interpolate: false, text: (context) => service.ownerCardPromptForSession(context?.session?.id) },
    ])
  }

  logger?.info?.('[persona-distiller] loaded; storage at ' + service.paths.storageDir)
}

export const __internals = {
  DEFAULTS,
  CAPS,
  FILTER_VERSION,
  OWNER_CARD_VERSION,
  OWNER_CARD_SECTION,
  OWNER_CARD_DEFAULTS,
  normalizeFilterOptions,
  normalizeOwnerCardOptions,
  sanitizeText,
  buildMeta,
  discoverSessionFiles,
  resolveModelRoute,
  normalizeAnalysis,
  buildDistillUserPrompt,
  DISTILL_SYSTEM_PROMPT,
  DSH_DEPENDENCIES,
}
