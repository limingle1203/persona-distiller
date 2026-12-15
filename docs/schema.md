# 存储 Schema 与迁移

人格蒸馏插件所有持久化数据都在本机目录，默认：

```
~/.dsh/storages/dsh-persona-distiller/
```

不写会话日志，不联网上传。目录内四个文件：

| 文件 | 内容 | 写策略 |
|---|---|---|
| `state.json` | 人设档案 + 绑定 + 设置 | 原子写 + `.bak` |
| `owner-card.json` | 机主认知卡 + 历史快照 | 原子写 + `.bak` |
| `filter-cache.json` | 会话筛选判定缓存 | 原子写（脏标记） |
| `sessions-cache.json` | 会话目录索引缓存 | 原子写 |

**原子写机制**：先写 `<file>.tmp-<pid>`，再 `rename` 覆盖；`state.json` / `owner-card.json` 在覆盖前会把旧文件复制为 `.bak`。读取失败时把损坏文件改名为 `<file>.corrupt-<ts>` 并从 `.bak` 兜底恢复。

## state.json

```jsonc
{
  "version": 1,
  "profiles": [
    {
      "id": "p-20261215-a1f188",          // p-<yyyyMMdd>-<6位随机>
      "name": "…",
      "personality": "…",                  // 性格
      "persona": "…",                      // 人设
      "tone": "…",                         // 语气
      "evidence": ["…"],                   // ≤5 条原话
      "confidence": 0.88,                  // 0–1
      "source": {
        "sessionIds": ["…"],               // ≤5
        "sessionTitle": "…",
        "channel": "llm" | "rule",
        "model": "…",
        "sampleStats": { "filtered": true, "keptSessions": 1, "keptMessages": 165, "keptUserTurns": 82, "skippedSessions": 0, "ignoredMessages": 1931, "segments": 61 },
        "filterVersion": "chat-v1",
        "cardRef": { "applied": true, "cardVersion": 9, "tipsHash": "…", "influence": "…" }
      },
      "createdAt": 1797336457248,
      "updatedAt": 1797336858645
    }
  ],
  "bindings": {
    "<sessionId>": { "profileId": "…", "enabled": true, "appliedAt": 1797336827465 }
  },
  "settings": {
    "maxInputChars": 12000, "useLlm": true, "maxProfiles": 50,
    // 筛选（normalizeFilterOptions 归一化后）
    "filterEnabled": true, "taskThreshold": 0.65, "chatThreshold": 0.65, "grayMargin": 0.15,
    "minChatMessages": 12, "minUserTurns": 4, "arbitrationMaxCalls": 8, "recencyDays": 90,
    "filterVersion": "chat-v1",
    // 认知卡（normalizeOwnerCardOptions 归一化后）
    "ownerCardEnabled": true, "ownerCardInjection": true, "ownerCardMinConfidence": 0.55,
    "ownerCardMaxChars": 300, "ownerCardMinOwnerMessages": 10, "ownerCardRefreshHint": 30,
    "ownerCardLlmTimeoutMs": 20000
  },
  "updatedAt": 1797336858645
}
```

## owner-card.json

```jsonc
{
  "version": 1,                    // OWNER_CARD_VERSION
  "cardVersion": 9,                // 每次编辑/重建/回滚 +1
  "summary": "…",                  // ≤80 字
  "channel": "llm" | "rule",
  "model": "…",
  "dimensions": [
    {
      "id": "D1", "name": "表达节奏",
      "value": "…",                // ≤40 字；null 表示无
      "confidence": 0.7,
      "status": "active" | "rejected" | "insufficient",
      "locked": false,             // 锁定时置信 0.95，重建不覆盖
      "evidence": [{ "quote": "…", "sessionId": "…", "seq": 3, "time": 1797336457248 }],
      "editedBy": "user"?,
      "rejectReason": "机主驳回"?,
      "prevValue": "…"?, "prevConfidence": 0.6?, "prevEvidence": [ ]?
    }
  ],
  "tips": ["…"],                  // ≤6 条，每条 ≤30 字
  "tipsEditedBy": "user"?,
  "summaryEditedBy": "user"?,
  "fallbackReason": "…"?,
  "restoredFrom": 3?,             // 由历史版本回滚而来
  "sources": {
    "sessionIds": ["…"],          // ≤10
    "ownerMessages": 12, "ownerUserTurns": 12, "segments": 1, "filterVersion": "chat-v1"
  },
  "builtAt": 1797335956905,
  "updatedAt": 1797336273635,
  "newOwnerMessagesSinceBuild": 0,
  "history": [                    // ≤5 个快照，含完整 card 深拷贝
    { "cardVersion": 8, "summary": "…", "savedAt": 1797336273635, "reason": "build" | "edit" | "restore", "card": { … } }
  ]
}
```

六个维度固定顺序：`D1` 表达节奏 / `D2` 情绪与需求 / `D3` 在意与价值排序 / `D4` 互动角色期待 / `D5` 兴趣与话题偏好 / `D6` 沟通雷区与边界。加载时按 id 归位、缺失补默认，未知 id 丢弃。

## filter-cache.json

```jsonc
{
  "version": 1,
  "filterVersion": "chat-v1",
  "entries": {
    "<sessionId>": {
      "mtimeMs": 1797337740813,   // 会话文件指纹（命中判定用）
      "sizeBytes": 426,
      "record": {                 // 规则判定基础记录（FilterRecord）
        "label": "chat" | "mixed" | "task" | "insufficient",
        "baseLabel": "…", "sufficient": true,
        "chatScore": 0.8, "taskScore": 0.1,
        "totalMessageCount": 24, "keptMessageCount": 24, "ignoredMessageCount": 0,
        "keptUserTurns": 6, "override": "auto", "decidedBy": "rule" | "arbiter",
        "needsArbitration": false,
        "segments": [{ "index": 0, "fromSeq": 1, "toSeq": 4, "label": "chat", "kept": true, "turnCount": 2, "messageCount": 4, "chatScore": 0.8, "taskScore": 0.1, "reasons": ["…"] }],
        "reasons": ["…"], "filterVersion": "chat-v1"
      }
    }
  },
  "overrides": {
    "<sessionId>": "chat" | "task"    // 人工覆盖（auto 不落盘）
  }
}
```

缓存按 `mtimeMs` + `sizeBytes` 双指纹失效：会话文件变化即重判；`filterVersion` 不一致同样失效。此文件可随时删除，代价只是下次访问重新解析。

## sessions-cache.json

```jsonc
{
  "version": 2,                  // SESSION_CACHE_VERSION
  "entries": {
    "<sessionId>": { "workspaceDir": "…", "workspaceName": "…", "workspacePath": "…", "title": "…", "preview": "…", "updatedAt": 1797337740813, "sizeBytes": 426, "messageCount": 2104, "userCount": 0, "assistantCount": 0, "toolCallCount": 0, "readable": true, "isSubagent": false, "error": "…"? }
  }
}
```

同样可随时删除，重建只需重新扫描 `~/.dsh/sessions/`。

## 迁移矩阵

| 版本 | 起始 | 迁移动作 | 回滚 |
|---|---|---|---|
| v1（当前全部） | — | 无（首版） | — |

升级约定：任何结构变更必须**递增对应文件的 `version` 字段**，并在加载端做「读到旧版本 → 原位迁移 → 写回新版本」的兼容处理；迁移失败时保留原文件为 `.corrupt-<ts>`，从 `.bak` 回滚，绝不清空用户数据。新增可空字段默认缺省、新增必填字段给保守默认值，保证老用户升级不丢数据。

历史版本兼容性：`state.json` 的 `filterVersion`（`chat-v1`）与筛选规则绑定；若未来调整筛选口径，需递增 `FILTER_VERSION`，`filter-cache.json` 会因此整体失效并自动重建，避免旧判定混入新口径。
