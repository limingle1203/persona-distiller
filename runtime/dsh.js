/**
 * DSH 宿主适配层：集中声明插件依赖的 DSH 内部服务，隔离上游 API 变化。
 *
 * 插件的全部 `ctx.*` 调用都收口到这里；上游改了签名，只改本文件。依赖能力清单见
 * `DSH_DEPENDENCIES`，与 README「依赖 DSH 内部 API」一节保持一致。
 */

/** 依赖的最低 DSH 版本（含内部 API 契约）。 */
export const DSH_MIN_VERSION = '0.3.0-rc.2'

/**
 * 插件依赖的 DSH 内部服务清单。
 * - `optional`：不可用时插件自动降级（如模型走规则通道、页签静默跳过）。
 * - `uses`：本插件实际用到的能力面。
 */
export const DSH_DEPENDENCIES = [
  { name: 'logger', optional: true, uses: ['info', 'warn'] },
  { name: 'llm', optional: true, uses: ['stream', 'listProviders', 'listModels'] },
  { name: 'agentDefaultModel', optional: true, uses: ['currentSelection'] },
  { name: 'webServer', optional: false, uses: ['register'] },
  { name: 'systemPrompt', optional: true, uses: ['section'] },
]

/**
 * 从注入容器取值：兼容 Cordis 的 `container.get(name)` 与直接属性两种形态。
 * @param {unknown} container 注入回调收到的容器
 * @param {string} name 服务名
 * @returns {unknown}
 */
export function fromInjection(container, name) {
  if (!container || typeof container !== 'object') return undefined
  if (typeof container.get === 'function') return container.get(name)
  return container[name]
}

/**
 * 注入一个可选依赖，并把服务实例交给 `onResolve`。
 * 依赖不可用或宿主不支持 `inject` 时静默跳过（返回 undefined）。
 * @param {unknown} ctx 插件上下文
 * @param {string} name 服务名
 * @param {(service: unknown) => void} onResolve 解析成功回调
 * @returns {(() => void) | undefined} dispose 函数
 */
export function injectService(ctx, name, onResolve) {
  if (!ctx || typeof ctx.inject !== 'function') return undefined
  return ctx.inject([name], (container) => {
    onResolve(fromInjection(container, name))
    return () => onResolve(undefined)
  })
}

/**
 * 在宿主 webServer 上注册一个前缀路由（自动继承宿主鉴权）。
 * @param {unknown} ctx 插件上下文
 * @param {string} prefix 路由前缀
 * @param {(req: unknown, res: unknown) => Promise<void>} handler 处理函数
 * @returns {(() => void) | undefined} dispose 函数
 */
export function registerRoutes(ctx, prefix, handler) {
  if (!ctx || typeof ctx.inject !== 'function') return undefined
  return ctx.inject(['webServer'], (container) => {
    const web = fromInjection(container, 'webServer')
    const server = web?.webServer ?? web
    if (typeof server?.register !== 'function') return undefined
    return server.register({ kind: 'prefix', path: prefix, handler })
  })
}

/**
 * 注册 systemPrompt 段；`systemPrompt` 服务不可用时静默跳过。
 * @param {unknown} ctx 插件上下文
 * @param {Array<{name: string, order: number, interpolate: boolean, text: (context: unknown) => string}>} sections 段落定义
 * @returns {(() => void) | undefined} dispose 函数
 */
export function registerPromptSections(ctx, sections) {
  if (!ctx || typeof ctx.inject !== 'function') return undefined
  return ctx.inject(['systemPrompt'], (container) => {
    const sp = fromInjection(container, 'systemPrompt')
    if (typeof sp?.section !== 'function') return undefined
    const disposes = []
    for (const section of sections) {
      const dispose = sp.section(section)
      if (typeof dispose === 'function') disposes.push(dispose)
    }
    return () => {
      for (const dispose of disposes) dispose()
    }
  })
}

/**
 * 解析宿主日志器；缺失时回退到 console。
 * @param {unknown} ctx 插件上下文
 * @returns {{info?: (...a: unknown[]) => void, warn?: (...a: unknown[]) => void}}
 */
export function resolveLogger(ctx) {
  const logger = ctx?.logger
  if (logger) return logger
  const base = typeof console !== 'undefined' ? console : {}
  return { info: base.log?.bind(base), warn: base.warn?.bind(base) }
}
