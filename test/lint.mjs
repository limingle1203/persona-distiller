/**
 * 零依赖语法门禁：对插件所有 JS/MJS 文件做 `node --check`。
 * 作为 CI 的 lint 步骤（不引入 prettier/eslint 等外部依赖，保持零构建约束）。
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const skipDirs = new Set(['node_modules', '.git', '.github'])

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(js|mjs)$/.test(entry.name)) out.push(full)
  }
  return out
}

const files = walk(root)
let failed = 0
for (const file of files) {
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' })
  if (r.status !== 0) {
    failed += 1
    console.error(`语法错误: ${path.relative(root, file)}\n${r.stderr || ''}`)
  }
}
if (failed > 0) {
  console.error(`语法门禁失败：${failed} 个文件`)
  process.exit(1)
}
console.log(`语法门禁通过：${files.length} 个 JS/MJS 文件`)
