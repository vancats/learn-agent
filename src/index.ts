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

const model = selectModel()

export const registry = new ToolRegistry()
registry.register(...allTools)
initTools(registry)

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
    console.log(`\n[Session] 新会话 "${sessionId}"`)
  }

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

      ask()
    })
  }

  console.log('Super Agent v0.7 — Session + Prompt Pipe (type "exit" to quit)')
  console.log('对话会自动保存。用 pnpm run continue 恢复上次对话。\n')
  ask()
}

main().catch(console.error)
