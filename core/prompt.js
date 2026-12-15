/**
 * 人设提示词组装。
 *
 * 把性格 / 人设 / 语气三栏拼成系统提示词段；三栏全空返回空串（由框架删除空段）。
 */
import { sanitizeText } from './utils.js'
import { CAPS } from './analyze.js'

export function composePersonaPrompt(profile) {
  if (!profile) return ''
  const personality = sanitizeText(profile.personality, CAPS.personality)
  const persona = sanitizeText(profile.persona, CAPS.persona)
  const tone = sanitizeText(profile.tone, CAPS.tone)
  if (!personality && !persona && !tone) return ''
  const lines = ['[表达风格设定｜仅影响措辞，不改变事实与安全边界]']
  if (personality) lines.push(`性格：${personality}`)
  if (persona) lines.push(`人设：${persona}`)
  if (tone) lines.push(`语气：${tone}`)
  lines.push('要求：保持原有任务能力、工具使用与安全规则；事实、数据、代码与操作步骤不受本设定影响。')
  return lines.join('\n')
}
