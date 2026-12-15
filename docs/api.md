# HTTP API 契约

人格蒸馏插件对外暴露的 HTTP 接口。所有路由挂在统一前缀下，鉴权继承 DSH 宿主的 `webServer`（浏览器同源请求自带会话凭据，无需在请求体或 Header 里带 token）。

- **前缀**：`/plugins/dsh-persona-distiller/api`
- **请求体**：JSON（除 GET 外）
- **响应体**：`application/json; charset=utf-8`，且 `cache-control: no-store`
- **成功约定**：绝大多数返回 `{ "ok": true, ...业务字段 }`
- **错误约定**：`{ "error": "人类可读信息", "code": "机器错误码", "details?": {...} }`，`details` 仅在 `status < 500` 且存在时返回

## 目录

- [档案 / 绑定](#档案--绑定)
- [蒸馏](#蒸馏)
- [会话筛选](#会话筛选)
- [机主认知卡](#机主认知卡)
- [导出与状态](#导出与状态)

## 档案 / 绑定

### `POST /profiles`

创建人设档案。

请求体：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `personality` | string | — | 性格（与 `persona`/`tone` 三者至少一个非空） |
| `persona` | string | — | 人设 |
| `tone` | string | — | 语气 |
| `name` | string | — | 名称，缺省从三栏截取 |
| `confidence` | number | — | 置信度 0–1 |
| `evidence` | string[] | — | 证据原话，最多 5 条 |
| `source` | object | — | 来源元数据（见 [Profile](#profile)） |

响应 `200`：`{ ok: true, profile: Profile }`

错误：`EMPTY_PROFILE`(400)、`TOO_MANY_PROFILES`(409)、`BAD_JSON`(400)、`BODY_TOO_LARGE`(413)

### `PATCH /profiles/:id`

更新人设档案。请求体为 `Profile` 的可写子集（`name` / `personality` / `persona` / `tone` / `confidence` / `evidence` / `source`）。

响应 `200`：`{ ok: true, profile: Profile }`

错误：`PROFILE_NOT_FOUND`(404)、`EMPTY_PROFILE`(400)

### `DELETE /profiles/:id`

删除人设档案，并解除其全部会话绑定。

响应 `200`：`{ ok: true, id, removedBindings: string[] }`

错误：`PROFILE_NOT_FOUND`(404)

### `POST /bindings`

把档案绑定到会话（绑定后该会话注入对应提示词段）。

请求体：`{ sessionId: string, profileId: string, enabled?: boolean }`

响应 `200`：`{ ok: true, sessionId, binding: Binding, sessionTitle }`

错误：`BAD_SESSION_ID`(400)、`PROFILE_NOT_FOUND`(404)

### `DELETE /bindings/:sessionId`

解除会话绑定。

响应 `200`：`{ ok: true, sessionId }`

错误：`BAD_SESSION_ID`(400)、`BINDING_NOT_FOUND`(404)

## 蒸馏

### `POST /distill`

从所选会话蒸馏「性格 / 人设 / 语气」三栏。

请求体：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `sessionIds` | string[] | 是 | 会话 ID，最多 5 个 |
| `useLlm` | boolean | — | 是否启用 LLM，缺省跟随设置 |
| `filterMode` | `"auto"` \| `"off"` | — | 关闭筛选则全量采样 |
| `useCard` | boolean | — | 是否参考机主认知卡 |

响应 `200`：`DistillResult`

错误：`NO_SESSION`(400)、`BAD_SESSION_ID`(400)、`TOO_MANY_SESSIONS`(400)、`BUSY`(409)、`INSUFFICIENT_CHAT`(422)、`NO_DIALOGUE`(422)

## 会话筛选

### `GET /sessions`

列出会话及其判定。

查询参数：`workspace`（工作区 id 或 `all`）、`query`（关键词）、`filter`（`all` / `usable` / `chat` / `mixed` / `task` / `insufficient`）

响应 `200`：`{ ok: true, sessions: SessionSummary[], workspaces: Workspace[] }`

### `POST /sessions/reanalyze`

清缓存并重判会话。

请求体：`{ sessionIds: string[], useLlm?: boolean }`

响应 `200`：`{ ok: true, filterVersion, sessions: SessionSummary[] }`

错误：`NO_SESSION`(400)、`BAD_SESSION_ID`(400)、`TOO_MANY_SESSIONS`(400)

### `GET /sessions/:id/workbench`

单会话工作台首屏数据（判定 + 门槛 + 绑定 + 认知卡 + LLM 一次返回）。

响应 `200`：`WorkbenchPayload`

错误：`SESSION_NOT_FOUND`(404)、`SESSION_UNREADABLE`(422)、`BAD_SESSION_ID`(400)

### `GET /sessions/:id/segments`

会话的判定片段预览。

响应 `200`：`SegmentsPayload`

错误：`SESSION_NOT_FOUND`(404)、`SESSION_UNREADABLE`(422)

### `PATCH /sessions/:id/filter`

人工覆盖会话判定。

请求体：`{ override: "auto" | "chat" | "task" }`

响应 `200`：`{ ok: true, sessionId, override, filter: FilterSummary, filterReason }`

错误：`BAD_OVERRIDE`(400)、`SESSION_NOT_FOUND`(404)

### `GET /sessions/:id/messages`

会话最近消息（只读预览）。

查询参数：`limit`（默认 40，范围 1–200）

响应 `200`：`{ ok: true, sessionId, title, total, messages: Message[] }`

## 机主认知卡

### `GET /owner-card`

获取认知卡状态与数据。

响应 `200`：`{ ok: true, ...OwnerCardStatus, card: PublicOwnerCard }`

### `POST /owner-card/build`

从日常会话建卡。

请求体：`{ sessionIds?: string[], useLLM?: boolean }`（`sessionIds` 缺省自动选最多 10 个可用会话）

响应 `200`：`{ ok: true, card: OwnerCard, sessions: [...], skippedSensitive, piiRedacted, status: OwnerCardStatus }`

错误：`OWNER_CARD_DISABLED`(403)、`NO_SESSION`(400)、`TOO_MANY_SESSIONS`(400)、`OWNER_INSUFFICIENT`(422)

### `PATCH /owner-card`

编辑认知卡（维度值 / 锁定 / 驳回 / 摘要 / 提示）。

请求体：`{ summary?, dimensions?, tips? }`

响应 `200`：`{ ok: true, card: OwnerCard, status: OwnerCardStatus }`

错误：`OWNER_CARD_DISABLED`(403)、`OWNER_CARD_NOT_FOUND`(404)、`CARD_VALUE_BLOCKED`(400)、`INTERNAL`(500)

### `PATCH /owner-card/settings`

更新认知卡设置。

请求体：`OwnerCardSettings` 的子集

响应 `200`：`{ ok: true, status: OwnerCardStatus, settings }`

### `DELETE /owner-card`

删除认知卡（含历史快照）。

响应 `200`：`{ ok: true, deleted: boolean }`

### `POST /owner-card/restore`

回滚到历史版本。

请求体：`{ cardVersion: number }`

响应 `200`：`{ ok: true, card: OwnerCard, status: OwnerCardStatus }`

错误：`OWNER_CARD_DISABLED`(403)、`OWNER_CARD_NOT_FOUND`(404)、`SNAPSHOT_NOT_FOUND`(404)

## 导出与状态

### `GET /export`

导出全部数据。

查询参数：`evidence`（`"1"` 时含证据原话）

响应 `200`：`ExportPayload`

### `GET /state`

完整状态（档案 + 绑定 + 设置 + LLM + 认知卡状态）。

响应 `200`：`StatePayload`

### `GET /prompt`

按会话查看将注入的提示词。

查询参数：`sessionId`

响应 `200`：`{ ok: true, sessionId, persona, ownerCard, composed }`

错误：`BAD_SESSION_ID`(400)

## 数据结构

### Profile

```json
{
  "id": "p-20261215-a1f188",
  "name": "长期协作的对话伙伴",
  "personality": "松弛有梗……",
  "persona": "长期协作的对话伙伴和项目搭子……",
  "tone": "短句为主……",
  "evidence": ["……"],
  "confidence": 0.88,
  "source": {
    "sessionIds": ["session-…"],
    "sessionTitle": "鱼老大",
    "channel": "llm",
    "model": "deepseek-account/deepseek-flash",
    "sampleStats": { "filtered": true, "keptSessions": 1, "keptMessages": 165, "keptUserTurns": 82, "skippedSessions": 0, "ignoredMessages": 1931, "segments": 61 },
    "filterVersion": "chat-v1",
    "cardRef": { "applied": true, "cardVersion": 9, "tipsHash": "f9957c04", "influence": "……" }
  },
  "createdAt": 1797336457248,
  "updatedAt": 1797336858645
}
```

### Binding

```json
{ "profileId": "p-…", "enabled": true, "appliedAt": 1797336827465 }
```

### OwnerCard（`publicOwnerCard` 视图）

六维 `dimensions`：`D1` 表达节奏 / `D2` 情绪与需求 / `D3` 在意与价值排序 / `D4` 互动角色期待 / `D5` 兴趣与话题偏好 / `D6` 沟通雷区与边界。每个维度：`{ id, name, value, confidence, status("active"|"rejected"|"insufficient"), locked, evidence, rejectReason? }`。

## 错误码

| HTTP | 错误码 | 含义 |
|---|---|---|
| 400 | `BAD_INPUT` | 请求体不是对象 / 字段类型错误 |
| 400 | `BAD_SESSION_ID` | 会话 ID 不合法 |
| 400 | `BAD_OVERRIDE` | override 取值非法 |
| 400 | `BAD_JSON` | 请求体不是合法 JSON 对象 |
| 400 | `CARD_VALUE_BLOCKED` | 认知卡字段含禁用表述或敏感信息 |
| 400 | `EMPTY_PROFILE` | 三栏全空 |
| 400 | `NO_SESSION` | 未提供会话 |
| 400 | `TOO_MANY_SESSIONS` | 单次会话数超限 |
| 403 | `OWNER_CARD_DISABLED` | 认知卡总开关关闭 |
| 404 | `PROFILE_NOT_FOUND` | 档案不存在 |
| 404 | `BINDING_NOT_FOUND` | 绑定不存在 |
| 404 | `OWNER_CARD_NOT_FOUND` | 认知卡不存在 |
| 404 | `SNAPSHOT_NOT_FOUND` | 历史版本不存在 |
| 404 | `SESSION_NOT_FOUND` | 会话不存在或不可读取 |
| 404 | `NOT_FOUND` | 接口不存在 |
| 409 | `TOO_MANY_PROFILES` | 档案数量达上限 |
| 409 | `BUSY` | 会话已有蒸馏任务进行中 |
| 413 | `BODY_TOO_LARGE` | 请求体超 1 MiB |
| 422 | `INSUFFICIENT_CHAT` | 可用闲聊不足（含 `details`） |
| 422 | `OWNER_INSUFFICIENT` | 机主可用消息不足（含 `details`） |
| 422 | `NO_DIALOGUE` | 无可用对话文本 |
| 422 | `SESSION_UNREADABLE` | 会话文件读取/解析失败 |
| 500 | `INTERNAL` | 服务器内部错误 |
