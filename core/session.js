/**
 * core/session.js — 会话日志解析（只读）。
 * 把 session.v4.jsonl.zstd 解析为标题与干净的 user / assistant 消息；纯函数，无 IO。
 */
import zlib from 'node:zlib'
import { cleanOneLine, isObject } from './utils.js'

export const SESSION_FILE = 'session.v4.jsonl.zstd'
export const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/**
 * 会话文件由连续的 zstd frame 追加而成，一句一行 JSON。
 * 逐 frame 解压并拼接；遇到误判的魔数时向后合并重试。
 */
export function decodeZstdFrames(raw) {
  const starts = []
  let index = 0
  while ((index = raw.indexOf(ZSTD_MAGIC, index)) !== -1) {
    starts.push(index)
    index += 4
  }
  if (starts.length === 0) return ''
  const outputs = []
  let i = 0
  while (i < starts.length) {
    let j = i + 1
    let decoded
    while (j <= starts.length && j - i <= 16) {
      const end = j < starts.length ? starts[j] : raw.length
      try {
        decoded = zlib.zstdDecompressSync(raw.subarray(starts[i], end))
        break
      } catch {
        j += 1
      }
    }
    if (decoded) {
      outputs.push(decoded.toString('utf8'))
      i = j
    } else {
      i += 1
    }
  }
  return outputs.join('')
}

export function extractText(content) {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim()
}

/** 把一个会话的 JSONL 文本解析为标题与干净的 user / assistant 对话。 */
export function parseSessionText(text) {
  const messages = []
  const toolSeqs = []
  let title = ''
  let header = {}
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue
    let ev
    try {
      ev = JSON.parse(line)
    } catch {
      continue
    }
    if (!isObject(ev)) continue
    if (ev.type === 'session' && !header.id) {
      header = {
        id: ev.id,
        createdAt: ev.createdAt,
        cwd: ev.cwd,
        origin: ev.origin,
        delegationDepth: ev.delegationDepth,
        agentPreset: ev.agentPreset,
      }
      continue
    }
    if (ev.type === 'session/title' && typeof ev.data?.title === 'string' && ev.data.title.trim()) {
      title = cleanOneLine(ev.data.title)
      continue
    }
    if (ev.type === 'user/message') {
      const data = ev.data || {}
      const kind = data.source?.kind
      if (kind !== undefined && kind !== 'user') continue
      const body = extractText(data.content)
      if (!body) continue
      if (/^Current runtime context\./.test(body)) continue
      messages.push({ role: 'user', text: body, seq: ev.seq, time: ev.time })
      continue
    }
    if (ev.type === 'assistant/message') {
      const msg = ev.data?.message
      if (!msg || msg.role !== 'assistant') continue
      const body = extractText(msg.content)
      if (!body) continue
      messages.push({ role: 'assistant', text: body, seq: ev.seq, time: ev.time })
      continue
    }
    if (ev.type === 'tool/call' && typeof ev.seq === 'number') toolSeqs.push(ev.seq)
  }
  return { header, title, messages, toolSeqs }
}
