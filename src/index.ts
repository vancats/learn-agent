import { config } from 'dotenv'
import { type ModelMessage } from 'ai'
import { createInterface } from 'node:readline'
import { selectModel } from './fns'
import { weatherTool, calculatorTool } from './tools.js'
import { agentLoop, type BudgetState } from './agent-loop'

config({ path: ['.env.local', '.env'] })

const model = selectModel()

const tools = { get_weather: weatherTool, calculator: calculatorTool }
const messages: ModelMessage[] = []
const rl = createInterface({ input: process.stdin, output: process.stdout })
const SYSTEM = '你是 Learn Agent，一个专注于软件开发的 AI 助手。你说话简洁直接，喜欢用代码示例来解释问题。如果用户的问题不够清晰，你会反问而不是瞎猜。'

// 预算由调用方持有，跨轮持续累计——agentLoop 只负责消费它
const budget: BudgetState = { used: 0, limit: 15000 }

function ask() {
  rl.question('\nYou: ', async (input) => {
    const trimmed = input.trim()
    if (!trimmed || trimmed === 'exit') {
      console.log('Bye!')
      rl.close()
      return
    }

    messages.push({ role: 'user', content: trimmed })

    await agentLoop(model, tools, messages, SYSTEM, budget)

    ask()
  })
}

console.log('Super Agent v0.2 — Agent Loop (type "exit" to quit)\n')
console.log('试试输入："测试死循环"、"测试重试"、"测试预算" 看三层防护效果\n')
ask()
