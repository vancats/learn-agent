import { config } from 'dotenv'
import { streamText, type ModelMessage } from 'ai'
import { createOpenAI } from '@ai-sdk/openai'
import { createVertex } from '@ai-sdk/google-vertex'
import { createMockModel } from './mock-model'
import { createInterface } from 'node:readline'
import path from 'node:path'

config({ path: ['.env.local', '.env'] })

function selectModel() {
  const {
    GOOGLE_CLOUD_PROJECT: vertexProject,
    GOOGLE_CLOUD_LOCATION: vertexLocation = 'global',
    GOOGLE_APPLICATION_CREDENTIALS: vertexCredentials,
    VERTEX_MODEL: vertexModel = 'gemini-3-flash-preview',
    FOXCODE_API_KEY: apiKey,
    FOXCODE_BASE_URL: baseURL,
    FOXCODE_MODEL: modelId,
    DASHSCOPE_API_KEY: dashscopeApiKey,
  } = process.env

  if (apiKey && baseURL && modelId) {
    const foxcode = createOpenAI({ name: 'foxcode', apiKey, baseURL })
    return foxcode.chat(modelId)
  }

  if (vertexProject) {
    if (vertexCredentials && !path.isAbsolute(vertexCredentials)) {
      process.env.GOOGLE_APPLICATION_CREDENTIALS = path.resolve(vertexCredentials)
    }
    const vertex = createVertex({
      project: vertexProject,
      location: vertexLocation,
    })
    return vertex(vertexModel)
  }

  if (dashscopeApiKey) {
    const qwen = createOpenAI({
      baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      apiKey: dashscopeApiKey,
    })
    return qwen.chat('qwen-plus-latest')
  }

  return createMockModel()
}

const model = selectModel()

const rl = createInterface({
  input: process.stdin,
  output: process.stdout,
})

const messages: ModelMessage[] = []

function ask() {
  rl.question('\nYou: ', async (input) => {
    const trimmed = input.trim()
    if (!trimmed || trimmed === 'exit') {
      console.log('Bye!')
      rl.close()
      return
    }

    messages.push({ role: 'user', content: trimmed })

    const result = streamText({
      model,
      system: `你是 Learn Agent，一个专注于软件开发的 AI 助手。
        你说话简洁直接，喜欢用代码示例来解释问题。
        如果用户的问题不够清晰，你会反问而不是瞎猜。`,
      messages,
    })

    process.stdout.write('Assistant: ')
    let fullResponse = ''
    for await (const chunk of result.textStream) {
      process.stdout.write(chunk)
      fullResponse += chunk
    }
    console.log() // 换行

    messages.push({ role: 'assistant', content: fullResponse })

    ask()
  })
}

console.log('Learn Agent v0.1 (type "exit" to quit)\n')
ask()
