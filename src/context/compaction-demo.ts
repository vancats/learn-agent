import type { ModelMessage } from 'ai'
import { compactMessages } from './compressor.js'
import { applyDefense, type TokenTracker } from './defense.js'
import { textToolResultOutput } from './tool-result-output.js'

/** 注入模拟对话历史，用于演示上下文压缩效果 */
export function injectFakeHistory(messages: ModelMessage[]): void {
  const fakeHistory: ModelMessage[] = [
    { role: 'user', content: '帮我看看当前目录有什么文件' },
    { role: 'assistant', content: [{ type: 'tool-call' as const, toolCallId: 'fake-1', toolName: 'list_directory', input: { path: '.' } }] },
    { role: 'tool', content: [{ type: 'tool-result' as const, toolCallId: 'fake-1', toolName: 'list_directory', output: textToolResultOutput('[FILE] .env\n[DIR] node_modules\n[FILE] package.json\n[FILE] sample-data.txt\n[DIR] src\n[FILE] tsconfig.json') }] },
    { role: 'assistant', content: [{ type: 'text' as const, text: '当前目录有以下文件：.env, package.json, sample-data.txt, tsconfig.json，以及 src 和 node_modules 两个目录。' }] },
    { role: 'user', content: '读一下 package.json' },
    { role: 'assistant', content: [{ type: 'tool-call' as const, toolCallId: 'fake-2', toolName: 'read_file', input: { path: 'package.json' } }] },
    { role: 'tool', content: [{ type: 'tool-result' as const, toolCallId: 'fake-2', toolName: 'read_file', output: textToolResultOutput('{\n  "name": "super-agent-08-compaction",\n  "version": "0.8.0",\n  "type": "module",\n  "scripts": { "start": "tsx src/index.ts" },\n  "dependencies": { "ai": "5.0.98", "@ai-sdk/openai": "2.0.44" }\n}') }] },
    { role: 'assistant', content: [{ type: 'text' as const, text: 'package.json 的内容：项目名 super-agent-08-compaction，版本 0.8.0，依赖 ai 和 @ai-sdk/openai。' }] },
    { role: 'user', content: '读一下 sample-data.txt' },
    { role: 'assistant', content: [{ type: 'tool-call' as const, toolCallId: 'fake-3', toolName: 'read_file', input: { path: 'sample-data.txt' } }] },
    { role: 'tool', content: [{ type: 'tool-result' as const, toolCallId: 'fake-3', toolName: 'read_file', output: textToolResultOutput('Super Agent 工具系统设计文档\n=============================\n\n一、工具注册机制\n每个工具通过 ToolRegistry 统一注册，提供名称、描述、参数 Schema 和执行函数。\n\n二、结果截断策略\nHead/Tail 60/40 分割，保留文件头部和尾部的关键信息。\n\n三、并发控制\n读写锁模式：只读工具共享锁，读写工具独占锁。\n\n四、最佳实践\n1. 工具描述要写"什么时候不该用"比"能干什么"更有价值\n2. 参数描述要具体——"必须是绝对路径"能防一大类错误\n3. 错误信息要对模型友好——模型需要理解为什么失败才能换策略\n4. 结果格式要结构化——JSON 比自然语言更容易被模型准确解析') }] },
    { role: 'assistant', content: [{ type: 'text' as const, text: 'sample-data.txt 是一份工具系统设计文档，包含四个部分：工具注册机制、结果截断策略、并发控制和最佳实践。' }] },
    { role: 'user', content: '帮我搜索一下 src 目录里有哪些 export' },
    { role: 'assistant', content: [{ type: 'tool-call' as const, toolCallId: 'fake-4', toolName: 'grep', input: { pattern: 'export', path: 'src' } }] },
    { role: 'tool', content: [{ type: 'tool-result' as const, toolCallId: 'fake-4', toolName: 'grep', output: textToolResultOutput('src/tools.ts:1: export const weatherTool\nsrc/tools.ts:20: export const calculatorTool\nsrc/tools.ts:40: export const readFileTool\nsrc/tool-registry.ts:4: export interface ToolDefinition\nsrc/tool-registry.ts:18: export class ToolRegistry\nsrc/agent-loop.ts:7: export async function agentLoop\nsrc/session-store.ts:8: export class SessionStore\nsrc/prompt-builder.ts:12: export class PromptBuilder\nsrc/context-compressor.ts:30: export function microcompact\nsrc/context-compressor.ts:80: export async function summarize') }] },
    { role: 'assistant', content: [{ type: 'text' as const, text: 'src 目录里的主要导出：tools.ts 导出了各种工具定义，tool-registry.ts 导出了 ToolRegistry 类，agent-loop.ts 导出了 agentLoop 函数，还有 SessionStore、PromptBuilder、microcompact 和 summarize 等。' }] },
  ]
  messages.push(...fakeHistory)
}

/** 运行启动时的两层压缩演示 */
export async function runCompactionDemo(
  model: any,
  messages: ModelMessage[],
  summary: string,
): Promise<{ messages: ModelMessage[]; summary: string }> {
  const beforeCount = messages.length
  const res = await compactMessages(model, messages, summary)

  console.log(`\n[压缩前] ${beforeCount} 条消息, ~${res.beforeTokens} tokens`)
  console.log(`[Layer 1: Microcompact] 清理了 ${res.cleared} 个工具结果, ~${res.afterMCTokens} tokens`)

  if (res.compressedCount > 0) {
    console.log(`[Layer 2: Summarization] 压缩了 ${res.compressedCount} 条消息, ~${res.afterTokens} tokens`)
    console.log(`[摘要预览] ${res.summary.slice(0, 150)}...`)
  } else {
    console.log('[Layer 2: Summarization] 未触发（消息量不够）')
  }

  console.log(`[压缩后] ${res.messages.length} 条消息, ~${res.afterTokens} tokens (节省 ${res.beforeTokens - res.afterTokens} tokens)\n`)

  return { messages: res.messages, summary: res.summary }
}

/** 为消息赋予跨越 12 分钟的模拟时间戳，用于演示 TTL 软修剪与硬清除 */
export function assignSpreadTimestamps(
  timestamps: Map<number, number>,
  messages: ModelMessage[],
  fromIndex = 0,
): void {
  const now = Date.now()
  const count = messages.length - fromIndex
  if (count <= 0) return

  for (let i = fromIndex; i < messages.length; i++) {
    const ratio = count === 1 ? 0 : 1 - (i - fromIndex) / (count - 1)
    const ageMs = Math.round(ratio * 12 * 60_000)
    timestamps.set(i, now - ageMs)
  }
}

/** 注入 ~11,000 tokens 的大体积工具结果历史，供 sim + defend 演示 */
export function injectLargeDefenseSim(
  messages: ModelMessage[],
  timestamps: Map<number, number>,
  tracker: TokenTracker,
): void {
  const startIdx = messages.length
  const bigLog = Array.from({ length: 120 }, (_, i) =>
    `[2026-12-15 21:${String(i % 60).padStart(2, '0')}:00] INFO  worker-${i % 4} processed batch=${i} status=200 duration=${12 + (i % 40)}ms`
  ).join('\n')

  const simBatch: ModelMessage[] = []
  for (let round = 1; round <= 5; round++) {
    const id = `sim-${Date.now()}-${round}`
    const toolName = round % 2 === 0 ? 'bash' : 'read_file'
    simBatch.push(
      { role: 'user', content: `请检查第 ${round} 批任务日志并总结状态` },
      { role: 'assistant', content: [{ type: 'tool-call' as const, toolCallId: id, toolName, input: { target: `batch-${round}` } }] },
      { role: 'tool', content: [{ type: 'tool-result' as const, toolCallId: id, toolName, output: textToolResultOutput(bigLog) }] },
      { role: 'assistant', content: [{ type: 'text' as const, text: `第 ${round} 批日志已分析完成，共 120 条记录，全部 200 OK。` }] },
    )
  }

  messages.push(...simBatch)
  tracker.addMessages(simBatch)
  assignSpreadTimestamps(timestamps, messages, startIdx)
}

/** 打印并执行三层即时防线演示（用于启动演示与 defend 命令） */
export function runDefenseDemo(
  messages: ModelMessage[],
  timestamps: Map<number, number>,
  tracker: TokenTracker,
): ModelMessage[] {
  const beforeTokens = tracker.status.tokens
  const before = messages
  const defense = applyDefense(messages, timestamps)
  tracker.replaceMessages(before, defense.messages)
  const afterTokens = tracker.status.tokens

  console.log('\n=== 三层即时防线 ===')
  console.log(`[防线前] ${before.length} 条消息, ~${beforeTokens} tokens`)
  console.log(`[Layer 2: 截断] ${defense.truncated} 个超长结果被截断, ${defense.compacted} 个预算清理`)
  console.log(`[Layer 3: TTL] ${defense.softPruned} 个软修剪, ${defense.hardPruned} 个硬清除`)
  console.log(`[防线后] ${defense.messages.length} 条消息, ~${afterTokens} tokens (节省 ${beforeTokens - afterTokens})\n====================\n`)

  return defense.messages
}
