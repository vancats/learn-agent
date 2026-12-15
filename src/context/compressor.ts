import { generateText, type ModelMessage } from 'ai'
import { textToolResultOutput, toolResultOutputToText } from './tool-result-output.js'

// 建议用便宜的模型做压缩，压缩的触发时间大约是上下文的 87%

/** Estimate token count: ~4 chars per token for mixed Chinese/English. */
export function estimateTokens(messages: ModelMessage[]): number {
  let chars = 0
  for (const msg of messages) {
    if (typeof msg.content === 'string') {
      chars += msg.content.length
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if ('text' in part && typeof part.text === 'string') {
          chars += part.text.length
        } else if ('output' in part) {
          chars += toolResultOutputToText(part.output).length
        }
      }
    }
  }
  return Math.ceil(chars / 4)
}

// ── Layer 1: Microcompact ────────────────────────────

const CLEARABLE_TOOLS = new Set([
  'read_file', 'bash', 'grep', 'glob', 'list_directory',
  'edit_file', 'write_file',
])
const KEEP_RECENT_TOOL_RESULTS = 3

export function microcompact(messages: ModelMessage[]): {
  messages: ModelMessage[]
  cleared: number
} {
  // 找到所有 tool result 消息的位置
  const toolResultIndices: number[] = []
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role === 'tool') toolResultIndices.push(i)
  }

  // 保留最近 N 个工具结果不动，只清理更早的
  const toClear = toolResultIndices.slice(
    0, Math.max(0, toolResultIndices.length - KEEP_RECENT_TOOL_RESULTS)
  )

  let cleared = 0
  const result = messages.map((msg, idx) => {
    if (!toClear.includes(idx)) return msg
    if (!CLEARABLE_TOOLS.has(msg.toolName)) return msg

    cleared++
    return {
      ...msg,
      content: msg.content.map((part: any) => ({
        ...part, output: textToolResultOutput('[tool result cleared]'),
      })),
    }
  })

  return { messages: result, cleared }
}


// ── Layer 2: LLM Summarization ───────────────────────

// 字数上限很重要；要贴合业务；ban > pick
const COMPRESS_PROMPT = `你是一个对话压缩系统。你的任务是把 Agent 和用户之间的对话历史压缩成一份结构化摘要，确保后续对话能够无缝继续。

请严格按照以下模板输出，每个字段都要填写。如果某个字段没有相关内容，写"无"：

## 用户意图
（用户在这次对话中想要完成什么）

## 已完成的操作
（Agent 执行了哪些工具调用、产生了什么结果）

## 关键发现
（读取的文件内容要点、搜索结果、命令输出中的关键信息）

## 当前状态
（对话进行到哪一步了、还有什么没做完）

## 需要保留的细节
（文件路径、变量名、配置值、错误信息等不能丢失的具体内容）

注意事项：
- 用对话中使用的语言（中文或英文）输出
- 文件路径、UUID、版本号等标识符必须原样保留，不要翻译或改写
- 不要写笼统的概述，只保留具体的、可操作的信息
- 总长度控制在 800 字以内`

const CONTEXT_TOKEN_THRESHOLD = 300
const KEEP_RECENT_MESSAGES = 6

export interface CompactionResult {
  messages: ModelMessage[]
  summary: string
  compressedCount: number
}

export async function summarize(
  model: any,
  messages: ModelMessage[],
  existingSummary?: string,
): Promise<CompactionResult> {
  const tokenEstimate = estimateTokens(messages)
  if (tokenEstimate < CONTEXT_TOKEN_THRESHOLD || messages.length <= KEEP_RECENT_MESSAGES) {
    return { messages, summary: existingSummary || '', compressedCount: 0 }
  }

  // 保留最近 N 条消息，对齐到 user 消息边界
  const splitIdx = Math.max(0, messages.length - KEEP_RECENT_MESSAGES)

  // 与用户消息边界对齐
  let alignedIdx = splitIdx
  while (alignedIdx > 0 && messages[alignedIdx].role !== 'user') {
    alignedIdx--
  }
  if (alignedIdx === 0) {
    return { messages, summary: existingSummary || '', compressedCount: 0 }
  }

  const toCompress = messages.slice(0, alignedIdx)
  const toKeep = messages.slice(alignedIdx)

  const conversationText = toCompress
    .map(msg => {
      const content = typeof msg.content === 'string'
        ? msg.content
        : Array.isArray(msg.content)
          ? msg.content.map(part => 'text' in part
            ? part.text
            : 'output' in part
              ? toolResultOutputToText(part.output)
              : '').join('')
          : ''
      return content ? `**${msg.role}**: ${content}` : ''
    })
    .filter(Boolean)
    .join('\n\n')

  if (!conversationText.trim()) {
    return { messages, summary: existingSummary || '', compressedCount: 0 }
  }

  // 如果有上一次的摘要，合并进去一起压缩
  const userPrompt = existingSummary
    ? `## 已有摘要（上一次压缩的结果）\n\n${existingSummary}\n\n## 需要压缩的新对话\n\n${conversationText}`
    : conversationText

  try {
    const { text: summary } = await generateText({
      model,
      system: COMPRESS_PROMPT,
      prompt: userPrompt,
    })

    // 摘要作为第一条消息，后面跟着保留的最近对话
    const summaryMessage: ModelMessage = {
      role: 'user',
      content: `[以下是之前对话的压缩摘要]\n\n${summary}\n\n[摘要结束，以下是最近的对话]`,
    }

    const newMessages: ModelMessage[] = [summaryMessage, ...toKeep]

    return {
      messages: newMessages,
      summary,
      compressedCount: toCompress.length,
    }
  } catch (err) {
    // 压缩失败不能影响Agent的正常工作
    console.error('[Compaction] LLM 摘要失败:', err)
    return { messages, summary: existingSummary || '', compressedCount: 0 }
  }
}

export interface CompactRunResult {
  messages: ModelMessage[]
  summary: string
  cleared: number
  compressedCount: number
  beforeTokens: number
  afterMCTokens: number
  afterTokens: number
}

/** 依次执行 Layer 1 (Microcompact) 与 Layer 2 (LLM Summarization) */
export async function compactMessages(
  model: any,
  messages: ModelMessage[],
  summary: string,
): Promise<CompactRunResult> {
  const beforeTokens = estimateTokens(messages)
  const mc = microcompact(messages)
  const afterMCTokens = estimateTokens(mc.messages)
  const comp = await summarize(model, mc.messages, summary)
  const afterTokens = estimateTokens(comp.messages)

  return {
    messages: comp.messages,
    summary: comp.summary,
    cleared: mc.cleared,
    compressedCount: comp.compressedCount,
    beforeTokens,
    afterMCTokens,
    afterTokens,
  }
}
