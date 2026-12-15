/**
 * Client 渲染冒烟的 node:test 包装。
 *
 * clienttest.mjs 是一个带顶层 await 与 process.exit 的独立冒烟脚本（React/fetch mock
 * 渲染两个入口的全部交互）。这里用子进程执行它并把退出码转成 node:test 用例，
 * 从而让 CI 用统一的 TAP/覆盖率入口消费，clienttest.mjs 自身保持零改动。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('client 渲染冒烟：设置页 + 会话页签工作台全部交互', () => {
  const r = spawnSync(process.execPath, ['clienttest.mjs'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60_000,
  })
  const out = `${r.stdout || ''}${r.stderr || ''}`
  assert.equal(
    r.status,
    0,
    `clienttest.mjs 应以 0 退出，实际 ${r.status}（signal=${r.signal}）\n${out}`,
  )
  assert.match(out, /CLIENT RENDER CHECK PASSED/)
})
