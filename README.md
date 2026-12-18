# PersonaForge · 人格蒸馏插件（@local/dsh-persona-distiller）

DeepSeek Harness（DSH）本地插件：选择会话，把**日常聊天**蒸馏成「性格 / 人设 / 语气」三栏，自动填充、可编辑保存为人设档案，并按会话绑定注入系统提示词；任务型对话自动识别并忽略（v0.2）。v0.3 新增**机主认知卡（Owner Cognition Card）**：从日常闲聊中机主本人的发言归纳六维沟通偏好，作为“关系条件”同时影响蒸馏与运行时表达适配。v0.4 新增**会话页顶部「人格」页签**：在「对话 / 二审 / 上下文」之后接入 `conversation.view`，点开即当前会话的单会话工作台，无需再进设置。

## 功能

- **会话列表**：读取 `~/.dsh/sessions/<工作区>/<会话ID>/session.v4.jsonl.zstd`（只读、逐 zstd frame 解压），排除 `advisor-*` 与子代理会话。
- **会话筛选（v0.2，filterVersion `chat-v1`）**
  - 类型判定：`chat` 日常聊天 / `task` 任务型 / `mixed` 混合 / `insufficient` 可用闲聊不足。
  - 规则打分：任务强/中信号（工具调用、代码块、报错栈、任务型标题、请求动词、交付物名词、步骤列表）与闲聊信号（问候、情绪自述、玩笑、语气词、表情、短句往返）；任务信号优先。
  - 片段过滤：`mixed` 只保留相邻闲聊轮次片段（单段≤12轮）；含工具调用/代码/交付物请求的轮次整轮剔除。
  - 灰区仲裁：`|taskScore - chatScore| < grayMargin` 且 LLM 可用时，调用一次受限分类仲裁（只输出 `{label, confidence, reason}`，上限 `arbitrationMaxCalls`，缓存，超时/失败降级规则）。
  - 采样门槛：保留闲聊 ≥ `minChatMessages`（默认 12）条且 ≥ `minUserTurns`（默认 4）轮，否则 `/distill` 返回 `422 INSUFFICIENT_CHAT` 并带明细，不拿任务内容凑数。
  - 人工覆盖：`override = auto | chat | task`；只写本地 `filter-cache.json`，不修改会话日志。
- **蒸馏（带关系条件）**：LLM 结构化分析为主（仅允许依据保留的闲聊片段，禁止从任务表现推断人格）；规则统计兜底（chatOnly 不产出“工程搭档/讲解型”角色）；三栏自动填充，证据摘录只来自保留片段。若存在可用认知卡且本次未关闭 `useCard`，用户提示词前会加入【关系条件】（认知卡摘要 + 至多 4 条高置信维度 + 推导要求），产出仍为三栏结构，`source.cardRef` 记录所用卡版本、`tipsHash` 与关系调整说明。
- **机主认知卡（v0.3）**
  - 六个维度：D1 表达节奏 / D2 情绪与需求 / D3 在意与价值排序 / D4 互动角色期待 / D5 兴趣与话题偏好 / D6 沟通雷区与边界；每维含 `value`（≤40 字行为化描述）、`confidence`、`evidence`（≤3 条原话，必须逐字回溯到保留闲聊中机主本人的发言）。
  - 语料只取保留闲聊片段中的 `user` 消息；输入先做 PII 脱敏，含敏感内容的句子直接跳过；证据校验不通过则丢弃，单条证据置信上限 0.55、两条 0.70；命中诊断/人格标签/敏感表述/PII 的维度整条驳回。
  - 人工控制：编辑、锁定（置信按人工确认计 0.95）、驳回（“这不像我”，保留驳回前快照便于恢复）、恢复、摘要与适配提示编辑；重新生成时不覆盖锁定/人工编辑/驳回/人工摘要与提示；历史保留最近 5 个快照并可回滚。
  - 置信与有效期：31 天未更新置信度降 0.10，90 天后停止注入；可用门槛为至少 2 个高置信维度（默认 ≥0.55）且提示非空。
- **双层注入**
  - 蒸馏期：认知卡作为关系条件进入人设蒸馏提示词。
  - 运行期：独立提示词段 `persona-distiller:owner-card`（`order = promptOrder + 1`，默认 6），紧跟在 `persona-distiller:active` 之后；只含高置信维度的适配提示（正文 ≤300 字）与固定约束（不提及/不复述、不迎合、不制造依赖、不假装亲密、以事实与当下要求为准）。未绑定、未开启、低置信、过期或删除后不生成该段（不残留空段）。
- **档案 / 绑定**：`state.json` 存档案与绑定；绑定、暂停、解除、按会话隔离的行为与 v0.2 一致；`persona-distiller:active` 仍只对有绑定且未暂停的会话返回。
- **界面**：DSH 设置页「人格蒸馏与机主认知卡」（`settings.section`，id `persona-distiller`，order 61），顶部两个标签：
  - **人格蒸馏**：原会话列表/类型筛选/判定预览/人工覆盖；新增“参考机主认知卡”勾选与提示；蒸馏结果标注“已参考认知卡 vN / 本次关系调整 / 未参考原因”；当前人设卡显示“关系适配”行；档案库与已应用会话表显示所用认知卡版本。
  - **机主认知卡**：总览（摘要、版本、来源、渠道/降级、更新时间）、六维卡片（置信度、证据展开、编辑/锁定/驳回/恢复）、生成/更新/删除、新闲聊提示、历史版本回滚、总开关与运行时注入开关。
- **会话页签「人格」（v0.4）**：`conversation.view` 注册（id `conv-persona`，order 31，label「人格」），位于「上下文」之后；点开即进入当前会话的单会话工作台（旧版宿主或槽位不可用时静默跳过，设置页入口仍可用）。
  - 布局：顶部标题与状态徽标 + 「本会话 / 档案库」二级切换；会话条（标题、会话 ID 可复制、类型徽标、保留/忽略统计、绑定名）；左主区为“蒸馏操作卡 + 三栏编辑卡 + 底部粘性「保存并应用 / 仅保存档案 / 清空草稿」”；右栏为“当前会话人设（暂停/恢复/解除、选择已有档案应用）+ 机主认知卡（生成/更新/查看纠正）”。
  - 异常可解释：任务型/样本不足给出原因与「仍按日常聊天纳入 / 查看判定与片段」入口；不可读、模型降级、认知卡缺失/低置信/过期均在原位说明；未保存草稿按 `sessionId` 存在内存 Map，切换页签/会话不丢（不落盘）。
  - 认知卡抽屉：从右栏/蒸馏卡滑出，含摘要编辑、来源统计、六维卡片（置信条、证据、编辑/锁定/驳回/恢复）、更新/删除、历史回滚、总开关与注入开关。
  - 视觉：统一 `--dsw-alias-*` 语义色令牌 + 回退值，浅/深主题一致；软色状态徽标、骨架屏、`prefers-reduced-motion` 降级、760/900/1099px 三档响应式。

## 文件

| 文件 | 作用 |
|--|--|
| `index.js` | Host 薄入口（cordis 插件：`name` / `inject` / `apply`；依赖注入 `llm` / `agentDefaultModel` / `webServer` / `systemPrompt`；`__internals` 调试导出） |
| `config/` | 可覆盖配置面：`limits.js`（字数上限）、`lexicon.js`（词表/正则）、`prompts.js`（三个 LLM 模板）、`dimensions.js`（认知卡六维）；core/runtime 原样 re-export 保持兼容 |
| `core/defaults.js` | 插件常量：`DEFAULTS`（合并筛选/认知卡默认值）、`MAX_DISTILL_SESSIONS`、`MAX_OWNER_CARD_SESSIONS`、`OVERRIDE_VALUES`、`API_PREFIX`、`SECTION_NAME` |
| `core/utils.js` | 通用纯函数：`isObject` / `clipChars` / `cleanOneLine` / `round2` / `clamp` / `sanitizeText` / `httpError` / `sanitizeSampleStats` / `sanitizeCardRef` |
| `core/session.js` | 会话日志解析（只读）：`decodeZstdFrames` / `extractText` / `parseSessionText` / `SESSION_FILE` / `SAFE_ID` |
| `core/analyze.js` | 采样与规则分析（纯函数）：`sampleTranscript` / `computeRuleStats` / `ruleAnalyze` + `CAPS` / 语气词 / 口头禅常量 |
| `core/filter.js` | 纯函数：轮次切分、信号打分、片段合并、规则判定、人工覆盖、仲裁合并、采样选择、仲裁提示词 |
| `core/owner-card.js` | 纯函数 + `OwnerCardStore`：机主消息抽取/脱敏、采样、规则统计、LLM 建卡与证据校验、置信/衰减、锁定/驳回合并、适配提示与关系条件组装、历史快照与原子存储 |
| `core/prompt.js` | 人设提示词组装：`composePersonaPrompt`（性格 / 人设 / 语气三栏拼段，全空返回空串） |
| `runtime/session-catalog.js` | 会话索引与缓存（Host 装配层）：`SessionCatalog` / `buildMeta` / `discoverSessionFiles` |
| `runtime/llm.js` | LLM 交互辅助：`DISTILL_SYSTEM_PROMPT` / `buildDistillUserPrompt` / `parseAnalysisJson` / `isFailureFinish` / `callLlmText` / `resolveModelRoute` / `normalizeAnalysis` |
| `runtime/stores.js` | 持久化存储：`StateStore`（档案状态，原子写 + .bak 恢复）、`FilterCache`（会话过滤判定缓存）、`normalizeState` |
| `runtime/service.js` | `createService`：蒸馏流水线 + 会话筛选判定 + 机主认知卡 + 档案/绑定 + HTTP 路由装配（`/plugins/dsh-persona-distiller/api/*`） |
| `runtime/dsh.js` | DSH 宿主适配层：集中声明依赖的 `ctx.*` 能力与最低版本，全部注入调用收口于此，隔离上游变化 |
| `client.js` | Client 半（`window.__ModuleLoader__.load`，React；`settings.section` 设置页 + `conversation.view`「人格」页签工作台；id 使用包名 `@local/dsh-persona-distiller`，附短名别名） |
| `selftest.mjs` | 自测（49 项）：v0.2 的 24 项 + v0.3 认知卡 22 项 + v0.4 工作台接口 3 项 |
| `clienttest.mjs` | Client 渲染冒烟：Node + 最小 React/fetch mock 渲染两个入口（设置页双标签 / 会话页签工作台的加载、判定、蒸馏、保存并应用、档案库、任务型、样本不足、无会话），提前捕获界面运行时错误 |
| `cordis.patch.yml` | bundle patch：插入 `id: persona-distiller` 行（配置默认值） |
| `package.json` / `icon.svg` / `locale/*.json` | 插件清单、图标、文案；`locale/en-ui.json` 为客户端英文 UI 字典（可校对贡献） |
| `types.d.ts` | 类型声明（供 TS 使用者调用与二次开发） |
| `docs/api.md` / `docs/openapi.yaml` / `docs/schema.md` | HTTP 接口契约、OpenAPI 规范、存储 Schema 与迁移 |

## 依赖 DSH 内部 API（最低版本 0.3.0-rc.2）

插件是 DSH 内的双半插件，通过 Cordis 注入以下内部服务。全部注入调用收口在 `runtime/dsh.js`；上游改了签名，只需改这一处。

| 服务 | 用途 | 不可用时 |
|---|---|---|
| `logger` | 日志 | 回退 `console` |
| `llm` | 流式蒸馏 / 建卡 / 仲裁 | 自动走规则通道 |
| `agentDefaultModel` | 解析默认模型路由 | 回退遍历 `llm.listProviders` |
| `webServer` | 注册 `/plugins/dsh-persona-distiller/api/*` | 无 HTTP 接口（核心能力缺失） |
| `systemPrompt` | 注入 `persona-distiller:active` 与 `persona-distiller:owner-card` 两个提示词段 | 仅不注入提示词 |

会话页「人格」页签挂在 `conversation.view` 槽位（order 31，紧随「上下文」之后）；该槽位不可用或 order 冲突时静默跳过，回退到设置页入口。

## 安装（desktop profile）

```powershell
# 先克隆到本地（路径随你）
git clone https://github.com/limingle1203/persona-distiller.git

# 官方 CLI（推荐；会自动写 dependencies、bundles 与 pnpm-lock）
# <...> 换成本机 clone 下来的 persona-distiller 目录绝对路径
dsh plugin --profile desktop add "link:<你的路径>/persona-distiller"
```

安装/更新后刷新或重启 DSH 使 Host 与客户端脚本生效。

## 配置（`state.json` 的 settings，缺省按默认补齐）

v0.2 配置保持不变；v0.3 新增：

| 键 | 默认 | 说明 |
|--|--|--|
| `ownerCardEnabled` | `true` | 认知卡总开关；关闭后隐藏入口、蒸馏不注入关系条件、运行期不注入，数据保留；接口返回 403 / GET 返回 `card:null` |
| `ownerCardInjection` | `true` | 是否注入 `persona-distiller:owner-card` 运行时段 |
| `ownerCardMinConfidence` | `0.55` | 进入摘要/条件/注入的最低维度置信度（可用需 ≥2 维且提示非空） |
| `ownerCardMaxChars` | `300` | 运行期适配提示正文字符上限（80–600，不含固定约束句） |
| `ownerCardMinOwnerMessages` | `10` | 建卡所需机主可用闲聊消息最少条数，不足返回 `422 OWNER_INSUFFICIENT` |
| `ownerCardRefreshHint` | `30` | 新闲聊消息达到该数量时界面提示可更新（不自动覆盖） |
| `ownerCardLlmTimeoutMs` | `20000` | 建卡模型调用超时，失败/超时自动降级规则卡并标注 `fallbackReason` |

原有配置：`filterEnabled`、`filterVersion`、`taskThreshold/chatThreshold`、`grayMargin`、`minChatMessages/minUserTurns`、`arbitrationMaxCalls`、`useLlm`、`maxInputChars`、`maxProfiles`、`promptOrder`（认知卡段自动取 `promptOrder + 1`）。

## 可覆盖配置与国际化

「换词典 / 改提示词 / 改维度名称 / 调字数」不必改源码：以下环境变量在进程启动时读取一次，含同源校验，非法值回退默认（`config/` 层，core/runtime 原样 re-export）。

| 环境变量 | 覆盖内容 | 值格式 |
|--|--|--|
| `PD_CAPS_JSON` | 字数上限 | `{"personality":400,"tone":260}`（正整数） |
| `PD_LEXICON_JSON` | 数组型词表（`FILLERS`/`CHAT_STRONG_WORDS`/`TOPIC_LEXICON`） | `{"FILLERS":["口头禅",...]}` |
| `PD_PROMPTS_JSON` | 三个 LLM 模板（`DISTILL_*`/`ARBITER_*`/`OWNER_CARD_*`） | `{"DISTILL_SYSTEM_PROMPT":"…"}`，支持 `{{personality}}` 等占位符 |
| `PD_DIMENSIONS_JSON` | 六维名称（id 固定 D1–D6） | `[{"id":"D1","name":"说话节奏"}]` |

正则类词表不接受覆盖（避免注入非法表达式）；维度 id 集合固定（存储 schema 依赖），仅名称可改。分发的配置文件见 `config/`，社区 fork 后可直接改源码级默认值。

**客户端 i18n**：以中文原文为 key 的零依赖字典，默认中文（`t()` 原样返回，行为零漂移）。语言来源优先级 `window.__PD_LOCALE__`（如 `'en'`）> `<html lang>` > 中文。英文映射表内联在 `client.js` 的 `PD_EN`，可校对源见 `locale/en-ui.json`；新增语言只需在 `HOST_LOCALES` 注册一张同构表。

## HTTP 接口（前缀 `/plugins/dsh-persona-distiller/api`）

v0.2 接口保留。`/distill` 新增请求字段 `useCard`（默认 true）与响应字段 `cardRef`（`applied/cardVersion/tipsHash/influence/tips/reason`）、`cardInfluence`。新增：

- `GET /owner-card`：`card`、`enabled`、`injectionEnabled`、`usable`、`stale`、`cardVersion`、来源与置信统计、`newOwnerMessagesSinceBuild`、上限参数；总开关关闭时 `card:null`。
- `POST /owner-card/build`：`{sessionIds?（最多 10 个；省略则用全部可用日常会话）, useLLM?}`；返回 `card/sessions/skippedSensitive/piiRedacted/status`。机主可用消息不足返回 `422 OWNER_INSUFFICIENT`（带 `ownerMessages/requiredMessages/sessions`）；总开关关闭返回 `403 OWNER_CARD_DISABLED`。
- `PATCH /owner-card`：`{summary?, dimensions?: [{id, value?, status?: 'active'|'rejected', locked?}], tips?}`；人工编辑/锁定/驳回/恢复/摘要/提示；命中禁用表述返回 `400 CARD_VALUE_BLOCKED`；每次保存递增 `cardVersion` 并写入历史快照。
- `PATCH /owner-card/settings`：`{ownerCardEnabled?, ownerCardInjection?, ownerCardMinConfidence?, ownerCardMaxChars?, ownerCardMinOwnerMessages?, ownerCardRefreshHint?, ownerCardLlmTimeoutMs?}`。
- `DELETE /owner-card`：删除当前卡、历史快照与 `.bak`；运行期提示段立即消失（档案文本不变）。
- `POST /owner-card/restore`：`{cardVersion}`，从历史快照恢复，生成新版本并记录 `restoredFrom`。
- `GET /prompt?sessionId=`：`{persona, ownerCard, composed}`，用于核对两段提示词的真实组装结果。
- `GET /sessions/:id/workbench`（v0.4，只读）：一次性返回页签首屏数据——`session`（标题/类型/保留与忽略条数/机主轮次/判定原因/可读性）、`thresholds`、`binding`、`profile`（摘要）、`settings`、`llm`、`ownerCard`（状态）。只判定当前会话一次；未知会话 `404 SESSION_NOT_FOUND`，非法 ID `400 BAD_SESSION_ID`。
- `GET /export`：新增 `ownerCard`、`ownerCardVersion`、`ownerCardSettings`；默认不含证据原话与历史快照正文，`?evidence=1` 才包含。

## 存储

`~/.dsh/storages/dsh-persona-distiller/`：`state.json`（档案/绑定/配置，原子写 + `.bak`）、`sessions-cache.json`（v2）、`filter-cache.json`（v1）、`owner-card.json`（v0.3：当前认知卡 + 最近 5 个历史快照；原子写 + `.bak`，损坏时隔离为 `.corrupt-时间戳` 并尝试用备份恢复）。

## 自测

基于 Node 内置 `node:test`（零依赖，TAP 输出，可被 CI 直接消费）：

```bash
npm test              # 统一入口：服务端 50 项 + client 渲染冒烟 1 项（共 51）全过
npm run test:server   # 仅服务端 50 项
npm run test:client   # 仅客户端渲染冒烟
npm run test:coverage # 覆盖率（核心纯函数层 ≥85% 行 / 整体 ≥70% 行）
npm run test:legacy   # 旧入口（node selftest.mjs && node clienttest.mjs），兼容保留
node test/lint.mjs    # 语法门禁：全 JS/MJS 文件 node --check
```

CI（`.github/workflows/ci.yml`）在 ubuntu / macos / windows 三平台跑上述门禁。当前覆盖率：整体约 93.8% 行 / 71.4% 分支；`core/` 纯函数层均 ≥94% 行（utils 100%、analyze 98%、filter 98%、owner-card 96%）。

v0.3/v0.4 覆盖：选项钳制；机主消息抽取与 PII 脱敏/敏感句跳过；采样预算/去重/近期优先；规则统计与规则卡/LLM 失败降级；LLM 六维建卡与证据回溯/单条封顶/禁用表述驳回；锁定、编辑、驳回、摘要与提示的人工保护；时间衰减与 90 天过期；注入字数上限与开关；历史 5 快照与回滚；`OwnerCardStore` 原子写/损坏恢复/清空；接口建卡（任务型/不足 422、混合会话排除任务段与证据）；编辑/锁定/驳回/恢复/违规拦截；重新生成版本递增；带卡蒸馏与 `useCard=false`；`cardRef` 入档案；`/prompt` 两段组装；导出默认脱敏；开关与总开关；重载持久化；删除后清理；模型异常降级；Cordis 入口注册两个提示词段；v0.4 工作台接口（判定/门槛/绑定/认知卡/LLM 一次返回、任务型、404、非法 ID、绑定后 profile 摘要、解除回落）。

## 已知限制

- 认知卡是“沟通偏好备忘”，不做心理/医学诊断、不推断敏感属性、不承担事实记忆；规则通道只覆盖表达节奏、明确求助/反感表达、高频话题，价值观与角色期待依赖 LLM，无模型时会留空并保持可用门槛保守（通常不注入）。
- 敏感句过滤基于词典；可能漏掉含蓄表述或误伤含敏感词的闲聊句，可在界面编辑补充或重新生成。
- 建卡默认手动触发；新增闲聊提示依赖会话更新时间与建卡时间比较，跨设备/手动改写会话文件可能不计数。
- 本机真实 26 个主会话在纯规则通道下可提取约 237 条机主闲聊消息，但规则卡仅 1 个高置信维度，默认不注入，属预期保守行为；开启模型通道后可形成完整六维卡。


## 开源与许可

- **许可证**：MIT（见 `LICENSE`）。允许任何人使用、修改、再发布（含商用、闭源），只需保留版权声明与许可文本。
- **品牌命名**：通用开源名 **PersonaForge**；包名仍为 `@local/dsh-persona-distiller`（DSH 加载所需，不随品牌名变更）。
- **协作**：见 `CONTRIBUTING.md`；本地跑通 `npm test` 后提交 PR。
- **隐私与安全**：见 `PRIVACY.md` / `SECURITY.md`。请勿把真实对话语料、机主原话或密钥提交进仓库。
- **变更记录**：见 `CHANGELOG.md`。
