import './fns/env.js'
import { type ModelMessage } from 'ai'
import { createInterface } from 'node:readline'
import { selectModel } from './fns/selectModel.js'
import { allTools } from './tools/index.js'
import { agentLoop } from './agent/loop.js'
import { ToolDefinition, ToolRegistry } from './tools/registry.js'
import { MCPClient, MockMCPClient } from './tools/mcp-client.js'
import { SessionStore } from './session/store.js'
import { coreRules, deferredTools, PromptBuilder, PromptContext, sessionContext, toolGuide } from './context/prompt-builder.js'
import { connectMCP, initTools, registerSimulatedTools } from './tools/initTools.js'
import { estimateTokens, microcompact, summarize } from './context/compressor.js'
import { textToolResultOutput } from './context/tool-result-output.js'

const model = selectModel()

export const registry = new ToolRegistry()
registry.register(...allTools)
initTools(registry)

function injectFakeHistory(messages: ModelMessage[]) {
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

async function main() {
  await connectMCP(registry)

  // Session 持久化
  const isContinue = process.argv.includes('--continue')
  const sessionId = 'default'
  const store = new SessionStore(sessionId)

  let messages: ModelMessage[] = []
  if (isContinue && store.exists()) {
    messages = store.load()
    console.log(`\n[Session] 恢复会话 "${sessionId}"，${messages.length} 条历史消息`)
  } else {
    // 注入模拟历史，演示压缩效果
    injectFakeHistory(messages)
    console.log(`[Session] 新会话（已注入 ${messages.length} 条模拟历史）`)
  }

  let summary = ''

  // ── 压缩演示 ──
  const beforeTokens = estimateTokens(messages)
  console.log(`\n[压缩前] ${messages.length} 条消息, ~${beforeTokens} tokens`)

  // Layer 1: Microcompact
  const mc = microcompact(messages)
  messages = mc.messages
  const afterMCTokens = estimateTokens(messages)
  console.log(`[Layer 1: Microcompact] 清理了 ${mc.cleared} 个工具结果, ~${afterMCTokens} tokens`)

  // Layer 2: LLM Summarization
  const compResult = await summarize(model, messages, summary)
  messages = compResult.messages
  summary = compResult.summary
  const afterSumTokens = estimateTokens(messages)
  if (compResult.compressedCount > 0) {
    console.log(`[Layer 2: Summarization] 压缩了 ${compResult.compressedCount} 条消息, ~${afterSumTokens} tokens`)
    console.log(`[摘要预览] ${summary.slice(0, 150)}...`)
  } else {
    console.log(`[Layer 2: Summarization] 未触发（消息量不够）`)
  }

  console.log(`[压缩后] ${messages.length} 条消息, ~${afterSumTokens} tokens (节省 ${beforeTokens - afterSumTokens} tokens)\n`)


  // Prompt Pipe 组装 system prompt
  const builder = new PromptBuilder()
    .pipe('coreRules', coreRules())
    .pipe('toolGuide', toolGuide())
    .pipe('deferredTools', deferredTools())
    .pipe('sessionContext', sessionContext())

  const promptCtx: PromptContext = {
    toolCount: registry.getActiveTools().length,
    deferredToolSummary: registry.getDeferredToolSummary(),
    sessionMessageCount: messages.length,
    sessionId,
  }

  const SYSTEM = builder.build(promptCtx)

  // Debug: 显示 Prompt Pipe 各模块状态
  builder.debug(promptCtx)

  const activeTools = registry.getActiveTools()
  console.log(`活跃工具: ${activeTools.length} 个`)

  const rl = createInterface({ input: process.stdin, output: process.stdout })

  function ask() {
    rl.question('\nYou: ', async (input) => {
      const trimmed = input.trim()
      if (!trimmed || trimmed === 'exit') {
        console.log('Bye!')
        await registry.closeAllMCP()
        rl.close()
        return
      }

      const userMsg: ModelMessage = { role: 'user', content: trimmed }
      messages.push(userMsg)
      store.append(userMsg)

      const beforeLen = messages.length
      await agentLoop(model, registry, messages, SYSTEM)

      // 持久化本轮新增的消息（agent loop 会往 messages 里 push assistant/tool 消息）
      const newMessages = messages.slice(beforeLen)
      store.appendAll(newMessages)


      // 每次转完后检查是否需要压缩
      const currentTokens = estimateTokens(messages)
      if (currentTokens > 4000) {
        console.log(`\n  [压缩检查] ~${currentTokens} tokens, 触发压缩...`)
        const mc2 = microcompact(messages)
        messages = mc2.messages
        if (mc2.cleared > 0) console.log(`  [Microcompact] 清理了 ${mc2.cleared} 个工具结果`)

        const comp2 = await summarize(model, messages, summary)
        if (comp2.compressedCount > 0) {
          messages = comp2.messages
          summary = comp2.summary
          console.log(`  [Summarization] 压缩了 ${comp2.compressedCount} 条消息, ~${estimateTokens(messages)} tokens`)
        }
      }


      ask()
    })
  }

  console.log('Super Agent v0.7 — Session + Prompt Pipe (type "exit" to quit)')
  console.log('对话会自动保存。用 pnpm run continue 恢复上次对话。\n')
  ask()
}

main().catch(console.error)
