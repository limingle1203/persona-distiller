# Changelog

本文件遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本 SemVer](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### 已落地（v0.5 开源发布 · W1–W5）
- 补 `LICENSE`（MIT）、`.gitignore`、`CHANGELOG`、`CONTRIBUTING`、`SECURITY`、`PRIVACY`、`CODE_OF_CONDUCT` 与 `.github`（Issue/PR 模板 + 三平台 CI）。
- 拆分 Host 端巨石文件为四层：`core/`（纯函数：utils / session / analyze / filter / owner-card / defaults / prompt）、`runtime/`（装配：session-catalog / llm / stores / service）；`index.js` 由约 1911 行瘦身为 135 行薄入口。
- `client.js` 保持单文件（宿主经 `window.__ModuleLoader__.load` 单文件加载，拆分文件无法本地验证线上解析，风险大于收益）。
- W3 类型与契约：`types.d.ts` 类型声明；`docs/api.md` + `docs/openapi.yaml` HTTP 接口契约；`docs/schema.md` 存储 Schema 与迁移矩阵；`runtime/dsh.js` DSH 宿主适配层（收口全部 `ctx.*` 注入、声明依赖清单与最低版本 `0.3.0-rc.2`）。
- W4 配置化与 i18n：`config/`（limits / lexicon / prompts / dimensions）集中可覆盖配置，core/runtime 原样 re-export 兼容；四类环境变量覆盖 `PD_CAPS_JSON`/`PD_LEXICON_JSON`/`PD_PROMPTS_JSON`/`PD_DIMENSIONS_JSON`（含校验回退）；客户端零依赖 `t()` 字典 i18n（默认中文零漂移，`window.__PD_LOCALE__='en'` 英文化），可校对字典 `locale/en-ui.json`。
- W5 测试与工程化：`selftest.mjs` 迁移到内置 `node:test`（TAP 输出），新增 prompt 注入对抗用例；`test/clienttest.test.mjs` 以子进程包装客户端冒烟；`npm test` 统一入口 51 项全过；覆盖率入口 `--test-coverage-include`（整体约 93.8% 行 / 71.4% 分支，core 层 ≥94%）；零依赖语法门禁 `test/lint.mjs`；CI 三平台改用 `npm test` + 覆盖率 + 语法门禁。

### 计划（v0.5 开源发布 · 后续）
- 发布 GitHub Release 与 DSH 官方插件市场（需账号授权，W6）。

## [0.4.0] - 2026-12-15

### 新增
- 会话页顶部「人格」页签（`conversation.view`，id `conv-persona`，order 31），点开即当前会话的单会话工作台。
- 只读接口 `GET /sessions/:id/workbench`，一次返回页签首屏数据。
- 单会话工作台：会话条、蒸馏操作卡、三栏编辑、粘性保存条、右栏当前人设与机主认知卡、认知卡抽屉、档案库子视图。
- 浅/深主题语义色令牌（`--dsw-alias-*`）与三档响应式布局。

## [0.3.0] - 2026-12-15

### 新增
- 机主认知卡（六维：表达节奏 / 情绪与需求 / 在意与价值排序 / 互动角色期待 / 兴趣与话题偏好 / 沟通雷区与边界）。
- 证据回溯校验、PII 脱敏、敏感句跳过、置信封顶与时间衰减。
- 锁定 / 驳回 / 恢复 / 历史快照与回滚；带卡蒸馏关系条件与运行时注入段 `persona-distiller:owner-card`。
- 接口：`/owner-card`、`/owner-card/build`、`/owner-card/settings`、`/owner-card/restore`、`/prompt`。

## [0.2.0] - 2026-12-15

### 新增
- 会话筛选：聚焦日常聊天，自动识别并忽略任务型对话（规则打分 + 灰区 LLM 仲裁 + 人工覆盖）。
- 采样门槛（闲聊 ≥12 条且用户轮次 ≥4）与 `422 INSUFFICIENT_CHAT` 明细。

## [0.1.0] - 2026-12-15

### 新增
- 会话只读解析（zstd JSONL 逐帧解压）。
- LLM + 规则双通道蒸馏「性格 / 人设 / 语气」三栏。
- 档案 / 绑定 / 按会话注入系统提示词。
