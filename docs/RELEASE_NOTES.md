# PersonaForge v0.5.0 — 首个开源版本

> 人格蒸馏插件（Persona Distiller）：从日常闲聊中蒸馏「性格 / 人设 / 语气」三栏并按会话注入，机主认知卡作为关系条件影响蒸馏与运行时适配。面向 DeepSeek Harness（DSH）0.3.0-rc.2+。

## 亮点

- **人格蒸馏**：LLM + 规则双通道，产出 personality / persona / tone 三栏 + 证据 + 置信度，按会话绑定注入系统提示词。
- **会话筛选**：自动识别并忽略任务型对话（规则打分 + 灰区 LLM 仲裁 + 人工覆盖），只聚焦日常聊天；样本不足返回 `422` 明细。
- **机主认知卡**：六维（表达节奏 / 情绪与需求 / 在意与价值排序 / 互动角色期待 / 兴趣与话题偏好 / 沟通雷区与边界），证据逐字回溯校验、PII 脱敏、置信封顶与时间衰减、锁定/驳回/历史快照。
- **会话页「人格」页签**：单会话工作台，会话条 + 蒸馏卡 + 三栏编辑 + 保存条 + 右栏人设与认知卡抽屉。
- **零依赖、零构建**：Host 端 Node ESM，Client 端经宿主 `__ModuleLoader__` 单文件加载；纯 Node 内置模块即可跑测试。

## 本次开源工程化（v0.5）

- **分层重构**：`core/`（纯函数）+ `runtime/`（装配）+ `config/`（可覆盖配置）；`index.js` 从 ~1911 行瘦身为 135 行薄入口。
- **类型与契约**：`types.d.ts`；`docs/api.md`、OpenAPI 3.0 规范、存储 schema 与迁移矩阵；`runtime/dsh.js` 收口全部宿主 API 并声明依赖清单。
- **可覆盖配置**：词表 / 阈值 / 提示词 / 六维定义集中到 `config/`，支持四类环境变量覆盖（含非法值安全回退）。
- **中英双语**：客户端零依赖 `t()` 字典 i18n，默认中文零漂移，`window.__PD_LOCALE__='en'` 切换英文。
- **测试与 CI**：`npm test` 统一入口（51 项 `node:test`），覆盖率约 93.8% 行 / 71.4% 分支；新增 prompt 注入对抗用例；GitHub Actions 三平台（Linux / macOS / Windows）CI。

## 许可

MIT — 详见 [LICENSE](./LICENSE)。插件仅做会话只读解析与本地存储，不上传任何对话语料；隐私说明见 [PRIVACY.md](./PRIVACY.md)。

## 安装与配置

详见 [README.md](./README.md)。依赖 DSH 内部 API：`llm` / `agentDefaultModel` / `webServer` / `systemPrompt`（最低版本 `0.3.0-rc.2`）。
