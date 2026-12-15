import './fns/env.js'
import { type ModelMessage } from 'ai'
import { createInterface } from 'node:readline'
import { selectModel } from './fns/selectModel.js'
import { allTools } from './tools/index.js'
import { agentLoop } from './agent/loop.js'
import { ToolRegistry } from './tools/registry.js'
import { SessionStore } from './session/store.js'
import { buildDefaultSystemPrompt } from './context/prompt-builder.js'
import { connectMCP, initTools } from './tools/initTools.js'
import { compactMessages, estimateTokens } from './context/compressor.js'
import {
  assignSpreadTimestamps,
  injectFakeHistory,
  injectLargeDefenseSim,
  runCompactionDemo,
  runDefenseDemo,
} from './context/compaction-demo.js'
import { applyDefense, TokenTracker } from './context/defense.js'
import { UsageTracker } from './usage/tracker.js'
import { buildContextSnapshot, renderContextView, renderUsageView } from './context/view.js'

const COMPACT_TRIGGER_TOKENS = 4000

const model = selectModel()
export const registry = new ToolRegistry()
registry.register(...allTools)
initTools(registry)

function recordTimestamps(
  timestamps: Map<number, number>,
  messages: ModelMessage[],
  fromIndex = 0,
): void {
  const now = Date.now()
  for (let i = fromIndex; i < messages.length; i++) {
    if (!timestamps.has(i)) timestamps.set(i, now)
  }
}

function loadInitialMessages(
  store: SessionStore,
  sessionId: string,
): { messages: ModelMessage[]; isNewSession: boolean } {
  const isContinue = process.argv.includes('--continue')
  if (isContinue && store.exists()) {
    const messages = store.load()
    console.log(`\n[Session] 恢复会话 "${sessionId}"，${messages.length} 条历史消息`)
    return { messages, isNewSession: false }
  }

  const messages: ModelMessage[] = []
  injectFakeHistory(messages)
  console.log(`[Session] 新会话（已注入 ${messages.length} 条模拟历史）`)
  return { messages, isNewSession: true }
}

function runInstantDefense(
  messages: ModelMessage[],
  timestamps: Map<number, number>,
  tracker: TokenTracker,
): ModelMessage[] {
  const before = messages
  const defense = applyDefense(messages, timestamps)
  tracker.replaceMessages(before, defense.messages)

  if (defense.truncated > 0 || defense.compacted > 0) {
    console.log(`  [Layer 2: 截断] ${defense.truncated} 个超长结果被截断, ${defense.compacted} 个预算清理`)
  }
  if (defense.softPruned > 0 || defense.hardPruned > 0) {
    console.log(`  [Layer 3: TTL] ${defense.softPruned} 个软修剪, ${defense.hardPruned} 个硬清除`)
  }
  const { tokens, percent } = tracker.status
  console.log(`  [Defense Token] ~${tokens} tokens (${percent}%)`)

  return defense.messages
}

async function compactIfNeeded(
  messages: ModelMessage[],
  summary: string,
  timestamps: Map<number, number>,
  tracker: TokenTracker,
): Promise<{ messages: ModelMessage[]; summary: string }> {
  const currentTokens = estimateTokens(messages)
  if (!tracker.status.needsAction && currentTokens <= COMPACT_TRIGGER_TOKENS) {
    return { messages, summary }
  }

  console.log(`\n  [压缩检查] ~${currentTokens} tokens, 触发压缩...`)
  const before = messages
  const res = await compactMessages(model, messages, summary)
  tracker.replaceMessages(before, res.messages)
  if (res.compressedCount > 0) {
    timestamps.clear()
    recordTimestamps(timestamps, res.messages)
    console.log(`  [Summarization] 压缩了 ${res.compressedCount} 条消息, ~${res.afterTokens} tokens`)
  }
  if (res.cleared > 0) console.log(`  [Microcompact] 清理了 ${res.cleared} 个工具结果`)

  return { messages: res.messages, summary: res.summary }
}

function handleShortcutCommand(
  cmd: string,
  state: {
    messages: ModelMessage[]
    timestamps: Map<number, number>
    tracker: TokenTracker
    usageTracker: UsageTracker
    systemPrompt: string
  },
): boolean {
  if (cmd === 'sim') {
    const before = state.messages.length
    injectLargeDefenseSim(state.messages, state.timestamps, state.tracker)
    console.log(`  [Sim] 已注入 ${state.messages.length - before} 条模拟历史（跨度 12 分钟），当前 ~${state.tracker.status.tokens} tokens`)
    return true
  }
  if (cmd === 'status') {
    const { tokens, percent, needsAction } = state.tracker.status
    console.log(`  [Status] ${state.messages.length} 条消息, ~${tokens} tokens (${percent}%), needsAction=${needsAction}`)
    return true
  }
  if (cmd === 'defend') {
    state.messages = runDefenseDemo(state.messages, state.timestamps, state.tracker)
    return true
  }
  if (cmd === '/context') {
    const snapshot = buildContextSnapshot({
      modelName: (model as any)?.provider ?? 'unknown',
      modelId: (model as any)?.modelId ?? 'unknown',
      systemPrompt: state.systemPrompt,
      toolsTokens: registry.countTokenEstimate().active,
      messages: state.messages,
    })
    console.log(renderContextView(snapshot))
    return true
  }
  if (cmd === '/usage') {
    console.log(renderUsageView(state.usageTracker))
    return true
  }
  return false
}

async function main() {
  await connectMCP(registry)

  const sessionId = 'default'
  const store = new SessionStore(sessionId)
  const loaded = loadInitialMessages(store, sessionId)
  let messages = loaded.messages
  let summary = ''

  const tracker = new TokenTracker()
  const usageTracker = new UsageTracker('.usage/today.jsonl')
  const timestamps = new Map<number, number>()
  tracker.addMessages(messages)
  if (loaded.isNewSession) {
    assignSpreadTimestamps(timestamps, messages)
    messages = runDefenseDemo(messages, timestamps, tracker)
  } else {
    recordTimestamps(timestamps, messages)
  }

  // 启动压缩演示
  const beforeCompact = messages
  ;({ messages, summary } = await runCompactionDemo(model, messages, summary))
  tracker.replaceMessages(beforeCompact, messages)
  timestamps.clear()
  recordTimestamps(timestamps, messages)

  const SYSTEM = buildDefaultSystemPrompt({
    toolCount: registry.getActiveTools().length,
    deferredToolSummary: registry.getDeferredToolSummary(),
    sessionMessageCount: messages.length,
    sessionId,
  })

  console.log(`活跃工具: ${registry.getActiveTools().length} 个`)
  console.log('Super Agent v0.10 — Cache + Cost Tracking (type "exit" to quit)')
  console.log('快捷命令: sim | status | defend | /context | /usage\n')

  const rl = createInterface({ input: process.stdin, output: process.stdout })
  let isClosed = false
  rl.on('close', () => { isClosed = true })

  function ask() {
    if (isClosed) return
    rl.question('\nYou: ', async (input) => {
      const trimmed = input.trim()
      if (!trimmed || trimmed === 'exit') {
        console.log('Bye!')
        await registry.closeAllMCP()
        rl.close()
        return
      }

      const shortcutState = { messages, timestamps, tracker, usageTracker, systemPrompt: SYSTEM }
      if (handleShortcutCommand(trimmed, shortcutState)) {
        messages = shortcutState.messages
        ask()
        return
      }

      const userMsg: ModelMessage = { role: 'user', content: trimmed }
      messages.push(userMsg)
      store.append(userMsg)
      tracker.addMessage(userMsg)
      recordTimestamps(timestamps, messages, messages.length - 1)

      // 发送前执行三层即时防线
      messages = runInstantDefense(messages, timestamps, tracker)

      const beforeLen = messages.length
      await agentLoop(model, registry, messages, SYSTEM, usageTracker, tracker)
      store.appendAll(messages.slice(beforeLen))
      recordTimestamps(timestamps, messages, beforeLen)

      // 仅在即时防线不够用时触发 LLM 压缩
      ;({ messages, summary } = await compactIfNeeded(messages, summary, timestamps, tracker))
      ask()
    })
  }

  ask()
}

main().catch(console.error)
