/**
 * 人格蒸馏插件（Persona Distiller）类型声明。
 *
 * 覆盖 Host 端主入口 `@local/dsh-persona-distiller` 的导出与核心数据结构，
 * 供 TypeScript 使用者调用与二次开发时获得类型检查。运行时为 ESM + 零依赖。
 */

/* ============================ 基础 ============================ */

export interface LlmService {
  stream?(params: unknown): AsyncIterable<unknown>
  listProviders?(): unknown[] | undefined
  listModels?(provider: string): Promise<unknown[] | undefined>
}

export interface ModelRoute {
  provider: string
  model: string
  reasoningEffort?: unknown
}

/** 默认配置与常量（core/defaults.js）。 */
export interface PluginDefaults {
  useLlm: boolean
  maxInputChars: number
  maxProfiles: number
  promptOrder: number
  llmTimeoutMs: number
  [key: string]: unknown
}

/* ============================ 人设与绑定 ============================ */

export interface SampleStats {
  filtered: boolean
  keptSessions: number
  keptMessages: number
  keptUserTurns: number
  skippedSessions: number
  ignoredMessages: number
  segments: number
  minChatMessages?: number
  minUserTurns?: number
  sessions?: Array<Record<string, unknown>>
}

export interface CardRef {
  applied: boolean
  cardVersion: number
  tipsHash: string
  influence: string
  reason: string
  tips?: string[]
}

export interface ProfileSource {
  sessionIds: string[]
  sessionTitle: string
  channel: 'llm' | 'rule'
  model: string
  sampleStats?: SampleStats
  filterVersion?: string
  cardRef?: CardRef
}

export interface Profile {
  id: string
  name: string
  personality: string
  persona: string
  tone: string
  evidence: string[]
  confidence: number
  source: ProfileSource
  createdAt: number
  updatedAt: number
}

export interface Binding {
  profileId: string
  enabled: boolean
  appliedAt: number
}

/* ============================ 设置 ============================ */

export interface FilterSettings {
  filterEnabled: boolean
  taskThreshold: number
  chatThreshold: number
  grayMargin: number
  minChatMessages: number
  minUserTurns: number
  arbitrationMaxCalls: number
  recencyDays: number
  filterVersion: string
}

export interface OwnerCardSettings {
  ownerCardEnabled: boolean
  ownerCardInjection: boolean
  ownerCardMinConfidence: number
  ownerCardMaxChars: number
  ownerCardMinOwnerMessages: number
  ownerCardRefreshHint: number
  ownerCardLlmTimeoutMs: number
}

export interface Settings extends FilterSettings, OwnerCardSettings {
  maxInputChars: number
  useLlm: boolean
  maxProfiles: number
}

/* ============================ 机主认知卡 ============================ */

export type DimensionId = 'D1' | 'D2' | 'D3' | 'D4' | 'D5' | 'D6'
export type DimensionStatus = 'active' | 'rejected' | 'insufficient'

export interface DimensionEvidence {
  quote: string
  sessionId: string
  seq: number
  time: number
}

export interface OwnerCardDimension {
  id: DimensionId
  name: string
  value: string | null
  confidence: number
  status: DimensionStatus
  locked: boolean
  evidence: DimensionEvidence[]
  editedBy?: string
  rejectReason?: string
  prevValue?: string
  prevConfidence?: number
  prevEvidence?: DimensionEvidence[]
}

export interface OwnerCardSources {
  sessionIds: string[]
  ownerMessages: number
  ownerUserTurns: number
  segments: number
  filterVersion: string
}

export interface OwnerCard {
  version: number
  cardVersion: number
  summary: string
  channel: 'llm' | 'rule'
  model: string
  dimensions: OwnerCardDimension[]
  tips: string[]
  tipsEditedBy?: string
  summaryEditedBy?: string
  fallbackReason?: string
  restoredFrom?: number
  sources: OwnerCardSources
  builtAt: number
  updatedAt: number
  newOwnerMessagesSinceBuild: number
  history: Array<Record<string, unknown>>
}

export interface OwnerCardStatus {
  exists: boolean
  enabled: boolean
  injectionEnabled: boolean
  usable: boolean
  stale: boolean
  cardVersion: number
  summary: string
  channel: string
  model: string
  updatedAt: number
  builtAt: number
  newOwnerMessagesSinceBuild: number
  refreshHint: number
  minConfidence: number
  maxChars: number
  minOwnerMessages: number
  fallbackReason: string
  activeDimCount: number
  highConfDimCount: number
  tips: string[]
}

/* ============================ 会话筛选 ============================ */

export type SessionLabel = 'chat' | 'mixed' | 'task' | 'insufficient'
export type Override = 'auto' | 'chat' | 'task'

export interface Segment {
  index: number
  fromSeq: number
  toSeq: number
  label: string
  kept: boolean
  turnCount: number
  messageCount: number
  chatScore: number
  taskScore: number
  reasons: string[]
}

export interface FilterRecord {
  label: SessionLabel
  baseLabel: SessionLabel
  sufficient: boolean
  chatScore: number
  taskScore: number
  totalMessageCount: number
  keptMessageCount: number
  ignoredMessageCount: number
  keptUserTurns: number
  override: Override
  decidedBy: 'rule' | 'arbiter'
  needsArbitration: boolean
  segments: Segment[]
  reasons: string[]
  filterVersion: string
}

export interface SessionSummary {
  sessionId: string
  workspaceDir: string
  workspaceName: string
  workspacePath: string
  title: string
  preview: string
  updatedAt: number
  messageCount: number
  readable: boolean
  label: SessionLabel
  baseLabel?: SessionLabel
  sufficient?: boolean
  keptMessageCount?: number
  ignoredMessageCount?: number
  keptUserTurns?: number
  totalMessageCount?: number
  override?: Override
  decidedBy?: 'rule' | 'arbiter'
  needsArbitration?: boolean
  reasons: string[]
  filterReason: string
}

export interface DistillResult {
  ok: boolean
  personality: string
  persona: string
  tone: string
  evidence: string[]
  confidence: number
  channel: 'llm' | 'rule'
  model: string
  fallbackReason: string
  sessions: Array<Record<string, unknown>>
  filterMode: 'chat-only' | 'off'
  filterVersion: string
  sampleStats: SampleStats | { filtered: false }
  cardRef: CardRef
  cardInfluence: string
  stats: Record<string, unknown>
}

/* ============================ 服务 ============================ */

export interface ServicePaths {
  dshHome: string
  sessionsRoot: string
  storageDir: string
}

export interface DistillService {
  paths: ServicePaths
  config: PluginDefaults
  statePayload(): Record<string, unknown>
  ownerCardStatus(opts?: { computeDelta?: boolean }): OwnerCardStatus
  ownerCardPayload(): Record<string, unknown>
  listSessions(opts?: Record<string, unknown>): { sessions: SessionSummary[]; workspaces: unknown[] }
  promptForSession(sessionId: string): string
  ownerCardPromptForSession(sessionId: string): string
  composedPromptForSession(sessionId: string): string
  workbenchPayload(sessionId: string): Record<string, unknown>
  distill(opts: { sessionIds: string[]; useLlm?: boolean; filterMode?: string; useCard?: boolean; signal?: unknown }): Promise<DistillResult>
  buildOwnerCard(opts: Record<string, unknown>): Promise<Record<string, unknown>>
  patchOwnerCard(patch?: Record<string, unknown>): OwnerCard
  createProfile(input?: Record<string, unknown>): Profile
  updateProfile(id: string, patch?: Record<string, unknown>): Profile
  deleteProfile(id: string): { ok: boolean; id: string; removedBindings: string[] }
  bindSession(opts: { sessionId: string; profileId: string; enabled?: boolean }): Record<string, unknown>
  unbindSession(sessionId: string): Record<string, unknown>
  exportPayload(opts?: { includeEvidence?: boolean }): Record<string, unknown>
  handleRequest(req: unknown, res: unknown): Promise<void>
}

export interface ServiceOptions {
  dshHome?: string
  sessionsRoot?: string
  storageDir?: string
  config?: Record<string, unknown>
  logger?: { info?: (...a: unknown[]) => void; warn?: (...a: unknown[]) => void }
  getLlm?: () => LlmService | undefined
  getDefaultModel?: () => ModelRoute | undefined
}

/* ============================ 入口导出 ============================ */

export const name: 'persona-distiller'
export const inject: string[]
export const API_PREFIX: '/plugins/dsh-persona-distiller/api'
export const SECTION_NAME: 'persona-distiller:active'

export function createService(options?: ServiceOptions): DistillService

export function apply(ctx: unknown, config?: Record<string, unknown>): void

export function decodeZstdFrames(buf: Buffer | Uint8Array): Array<Record<string, unknown>>
export function extractText(frames: Array<Record<string, unknown>>): string
export function parseSessionText(raw: string): { messages: unknown[]; title?: string }
export function sampleTranscript(messages: unknown[], budget?: number): string
export function computeRuleStats(messages: unknown[]): Record<string, unknown>
export function ruleAnalyze(messages: unknown[], stats?: Record<string, unknown>, opts?: Record<string, unknown>): Record<string, unknown>
