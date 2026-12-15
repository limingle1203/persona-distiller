# 参与贡献（Contributing）

感谢你有兴趣为 PersonaForge（人格蒸馏插件）贡献。下面是本地开发与提交流程。

## 环境要求

- Node.js **≥ 22**（`zlib` 的 zstd 解压依赖 Node 22+）
- 一台装有 [DeepSeek Harness](https://www.deepseek.com/)（DSH）桌面的机器（可选，仅实机验证需要）

## 本地开发

```bash
# 1) 克隆仓库
git clone <repo-url> && cd <repo>

# 2) 运行全部测试（无需依赖安装，纯 Node 内置 node:test）
npm test              # 服务端 50 项 + client 渲染冒烟 1 项（TAP 输出）
npm run test:coverage # 覆盖率
node test/lint.mjs    # 语法门禁
```

## 目录约定

- `core/`：纯函数（会话解析、筛选、认知卡、提示词组装），无 IO，可独立测试。
- `runtime/`：Host 装配（存储、HTTP 路由、注入、LLM 适配、DSH 适配层）。
- `config/`：可覆盖配置（字数上限、词表、提示词模板、认知卡六维）。
- `client.js`：单文件客户端（宿主 `__ModuleLoader__` 零构建加载；含入口、工作台、i18n `t()`）。
- `locale/en-ui.json`：客户端英文 UI 字典（校对贡献源；同步到 client.js 的 `PD_EN`）。
- `docs/`：API 契约、OpenAPI 规范、存储 schema。
- `test/`：node:test 包装与语法门禁。

## 提交规范

- 一次 PR 只做一件事；标题用祈使句（如 `Add owner-card config override`）。
- 改动核心逻辑必须同步更新 `selftest.mjs`，确保 `npm test` 全绿。
- 文案改动同步中英双语（client.js 的 `PD_EN` 与 `locale/en-ui.json`）。

## Pull Request 流程

1. Fork 本仓库，在功能分支上开发。
2. 本地跑通 `npm test` 与 `npm run test:coverage`。
3. 提交 PR，说明改动动机与影响面；CI 通过后进入 review。

> 隐私提醒：本插件默认只在本机处理会话数据，不要把真实对话语料、机主原话或密钥提交进仓库。
