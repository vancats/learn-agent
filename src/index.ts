import { config } from 'dotenv'
import { type ModelMessage } from 'ai'
import { createInterface } from 'node:readline'
import { selectModel } from './fns'
import { weatherTool, calculatorTool } from './tools.js'
import { agentLoop } from './agent-loop'

config({ path: ['.env.local', '.env'] })

const model = selectModel()

const tools = { get_weather: weatherTool, calculator: calculatorTool }
const messages: ModelMessage[] = []
const rl = createInterface({ input: process.stdin, output: process.stdout })
const SYSTEM = '你是 Learn Agent，一个专注于软件开发的 AI 助手。你说话简洁直接，喜欢用代码示例来解释问题。如果用户的问题不够清晰，你会反问而不是瞎猜。'

function ask() {
  rl.question('\nYou: ', async (input) => {
    const trimmed = input.trim()
    if (!trimmed || trimmed === 'exit') {
      console.log('Bye!')
      rl.close()
      return
    }

    messages.push({ role: 'user', content: trimmed })

    await agentLoop(model, tools, messages, SYSTEM)

    ask()
  })
}

console.log('Super Agent v0.2 — Agent Loop (type "exit" to quit)\n')
ask()
