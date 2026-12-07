import path from 'node:path'
import { createOpenAI } from '@ai-sdk/openai'
import { createMockModel } from './mock-model'
import { createVertex } from '@ai-sdk/google-vertex'

export function selectModel() {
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
