import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export interface ModelPricing {
  input: number       // $/1M tokens (cache miss)
  output: number      // $/1M tokens
  cacheWrite: number  // $/1M tokens written to cache
  cacheRead: number   // $/1M tokens read from cache (hit)
}

export const PRICE_TABLE: Record<string, ModelPricing> = {
  // Anthropic
  'claude-opus-4-7':   { input: 15.00, output: 75.00, cacheWrite: 18.75, cacheRead: 1.50 },
  'claude-sonnet-4-7': { input: 3.00,  output: 15.00, cacheWrite: 3.75,  cacheRead: 0.30 },
  'claude-haiku-4-5':  { input: 1.00,  output: 5.00,  cacheWrite: 1.25,  cacheRead: 0.10 },
  // OpenAI / Codex
  'gpt-6.2-astra':     { input: 5.00,  output: 20.00, cacheWrite: 5.00,  cacheRead: 0.50 },
  'gpt-5-5':           { input: 5.00,  output: 20.00, cacheWrite: 5.00,  cacheRead: 0.50 },
  'gpt-5':             { input: 5.00,  output: 15.00, cacheWrite: 5.00,  cacheRead: 1.25 },
  // Google
  'gemini-3-pro':      { input: 2.50,  output: 12.00, cacheWrite: 2.50,  cacheRead: 0.625 },
  'gemini-3-flash':    { input: 0.30,  output: 1.20,  cacheWrite: 0.30,  cacheRead: 0.075 },
  // DeepSeek / Qwen / Mock
  'deepseek-v3-2':     { input: 0.27,  output: 1.10,  cacheWrite: 0.27,  cacheRead: 0.027 },
  'qwen3-6-plus':      { input: 0.40,  output: 1.20,  cacheWrite: 0.40,  cacheRead: 0.04 },
  'qwen-plus-latest':  { input: 0.40,  output: 1.20,  cacheWrite: 0.40,  cacheRead: 0.04 },
  'mock-model':        { input: 1.00,  output: 5.00,  cacheWrite: 1.25,  cacheRead: 0.10 },
}

const DEFAULT_PRICING: ModelPricing = {
  input: 1.00,
  output: 5.00,
  cacheWrite: 1.25,
  cacheRead: 0.10,
}

export interface StepUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

export interface StepRecord extends StepUsage {
  ts: number
  model: string
  cost: number
}

export interface UsageContext {
  provider?: string
  providerMetadata?: any
}

export interface UsageTotals extends StepUsage {
  steps: number
  cost: number
  baselineCost: number
  savedCost: number
  hitRate: number
}

export function getPricing(model: string): ModelPricing {
  if (PRICE_TABLE[model]) return PRICE_TABLE[model]
  const matched = Object.keys(PRICE_TABLE).find(k => model.startsWith(k))
  return matched ? PRICE_TABLE[matched] : DEFAULT_PRICING
}

export function normalizeUsage(usage: any, context: UsageContext = {}): StepUsage {
  if (!usage) {
    return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
  }

  const rawInput =
    typeof usage.inputTokens === 'number'
      ? usage.inputTokens
      : (usage.inputTokens?.total ?? 0)

  const outputTokens =
    typeof usage.outputTokens === 'number'
      ? usage.outputTokens
      : (usage.outputTokens?.total ?? 0)

  const cacheRead =
    usage.cachedInputTokens
    ?? usage.inputTokenDetails?.cacheReadTokens
    ?? usage.inputTokens?.cacheRead
    ?? 0

  const cacheWrite =
    usage.cacheCreationInputTokens
    ?? usage.inputTokenDetails?.cacheWriteTokens
    ?? usage.inputTokens?.cacheWrite
    ?? context.providerMetadata?.anthropic?.cacheCreationInputTokens
    ?? 0

  // OpenAI 的 inputTokens 已包含 cached tokens，需扣除；Anthropic 则分开统计
  const inputTokens = context.provider?.startsWith('openai') || context.provider === 'foxcode'
    ? Math.max(0, rawInput - cacheRead)
    : rawInput

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
  }
}

export function computeCost(model: string, usage: StepUsage): number {
  const p = getPricing(model)
  return (
    (usage.inputTokens * p.input
      + usage.outputTokens * p.output
      + usage.cacheWriteTokens * p.cacheWrite
      + usage.cacheReadTokens * p.cacheRead) / 1_000_000
  )
}

export class UsageTracker {
  private steps: StepRecord[] = []

  constructor(private logPath?: string) {}

  record(model: string, usage: StepUsage): StepRecord {
    const cost = computeCost(model, usage)
    const entry: StepRecord = { ts: Date.now(), model, cost, ...usage }
    this.steps.push(entry)

    if (this.logPath) {
      mkdirSync(dirname(this.logPath), { recursive: true })
      appendFileSync(this.logPath, JSON.stringify(entry) + '\n', 'utf-8')
    }
    return entry
  }

  getSteps(): StepRecord[] {
    return [...this.steps]
  }

  totals(): UsageTotals {
    let inputTokens = 0
    let outputTokens = 0
    let cacheReadTokens = 0
    let cacheWriteTokens = 0
    let cost = 0
    let baselineCost = 0

    for (const s of this.steps) {
      inputTokens += s.inputTokens
      outputTokens += s.outputTokens
      cacheReadTokens += s.cacheReadTokens
      cacheWriteTokens += s.cacheWriteTokens
      cost += s.cost

      const p = getPricing(s.model)
      const allInput = s.inputTokens + s.cacheReadTokens + s.cacheWriteTokens
      baselineCost += (allInput * p.input + s.outputTokens * p.output) / 1_000_000
    }

    const totalInput = inputTokens + cacheReadTokens + cacheWriteTokens
    const hitRate = totalInput > 0 ? cacheReadTokens / totalInput : 0

    return {
      steps: this.steps.length,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      cost,
      baselineCost,
      savedCost: Math.max(0, baselineCost - cost),
      hitRate,
    }
  }
}
