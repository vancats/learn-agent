/**
 * /context 与 /usage 终端可视化面板
 *
 * 把 context 占用按类别切片画成 16×16 方块矩阵，每格 ≈ window 的 1/256。
 */
import type { ModelMessage } from 'ai'
import type { UsageTracker } from '../usage/tracker.js'
import { estimateMessageTokens } from './defense.js'

export interface ContextSlice {
  name: string
  tokens: number
  color: number     // ANSI 256 color code
  icon: string
}

export interface ContextSnapshot {
  modelName: string
  modelId: string
  windowTokens: number
  usedTokens: number
  slices: ContextSlice[]
  autocompactBufferTokens: number
}

const COLORS = {
  system:   63,   // 紫
  tools:    99,   // 紫粉
  messages: 111,  // 蓝
  free:     240,  // 灰（空格子）
  buffer:   244,  // 灰（autocompact buffer）
  text:     255,  // 白
  dim:      244,  // 暗灰
}

const fg = (code: number, s: string) => `\x1b[38;5;${code}m${s}\x1b[0m`

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}

export function buildContextSnapshot(params: {
  modelName: string
  modelId: string
  systemPrompt: string
  toolsTokens: number
  messages: ModelMessage[]
  windowTokens?: number
  autocompactBufferTokens?: number
}): ContextSnapshot {
  const windowTokens = params.windowTokens ?? 200_000
  const autocompactBufferTokens = params.autocompactBufferTokens ?? Math.round(windowTokens * 0.05)
  const systemTokens = Math.ceil((params.systemPrompt.length / 4) * 1.2)
  const messageTokens = estimateMessageTokens(params.messages)

  const slices: ContextSlice[] = [
    { name: 'System prompt', tokens: systemTokens, color: COLORS.system, icon: '●' },
    { name: 'System tools',  tokens: params.toolsTokens, color: COLORS.tools, icon: '●' },
    { name: 'Messages',      tokens: messageTokens, color: COLORS.messages, icon: '●' },
  ]
  const usedTokens = slices.reduce((sum, s) => sum + s.tokens, 0)

  return {
    modelName: params.modelName,
    modelId: params.modelId,
    windowTokens,
    usedTokens,
    slices,
    autocompactBufferTokens,
  }
}

export function renderContextView(snapshot: ContextSnapshot): string {
  const TOTAL_CELLS = 256 // 16 x 16
  const cellTokens = snapshot.windowTokens / TOTAL_CELLS
  const cells: string[] = []

  for (const slice of snapshot.slices) {
    const count = slice.tokens > 0 ? Math.max(1, Math.round(slice.tokens / cellTokens)) : 0
    for (let i = 0; i < count && cells.length < TOTAL_CELLS; i++) {
      cells.push(fg(slice.color, slice.icon))
    }
  }

  const bufferCells = Math.min(
    TOTAL_CELLS - cells.length,
    Math.round(snapshot.autocompactBufferTokens / cellTokens),
  )
  const freeCells = Math.max(0, TOTAL_CELLS - cells.length - bufferCells)
  for (let i = 0; i < freeCells; i++) cells.push(fg(COLORS.free, '○'))
  for (let i = 0; i < bufferCells; i++) cells.push(fg(COLORS.buffer, '▢'))

  const freeTokens = Math.max(0, snapshot.windowTokens - snapshot.usedTokens - snapshot.autocompactBufferTokens)
  const usedPct = ((snapshot.usedTokens / snapshot.windowTokens) * 100).toFixed(1)

  const legend: string[] = [
    fg(COLORS.text, `${snapshot.modelName} (${snapshot.modelId})`),
    `${fmtTokens(snapshot.usedTokens)}/${fmtTokens(snapshot.windowTokens)} tokens (${usedPct}%)`,
    '',
    ...snapshot.slices.map(s => {
      const pct = ((s.tokens / snapshot.windowTokens) * 100).toFixed(1)
      return `${fg(s.color, s.icon)} ${s.name.padEnd(14)} ${fmtTokens(s.tokens).padStart(6)} (${pct}%)`
    }),
    `${fg(COLORS.free, '○')} ${'Free space'.padEnd(14)} ${fmtTokens(freeTokens).padStart(6)} (${((freeTokens / snapshot.windowTokens) * 100).toFixed(1)}%)`,
    `${fg(COLORS.buffer, '▢')} ${'Buffer'.padEnd(14)} ${fmtTokens(snapshot.autocompactBufferTokens).padStart(6)} (${((snapshot.autocompactBufferTokens / snapshot.windowTokens) * 100).toFixed(1)}%)`,
  ]

  const rows: string[] = []
  for (let r = 0; r < 16; r++) {
    const gridRow = cells.slice(r * 16, (r + 1) * 16).join(' ')
    const right = legend[r] ?? ''
    rows.push(`  ${gridRow}${right ? '    ' + right : ''}`)
  }
  return '\n' + rows.join('\n') + '\n'
}

export function renderUsageView(tracker: UsageTracker): string {
  const t = tracker.totals()
  const hitPct = (t.hitRate * 100).toFixed(1)
  const barLen = 30
  const filled = Math.round(t.hitRate * barLen)
  const bar = '█'.repeat(filled) + '░'.repeat(barLen - filled)
  const savedPct = t.baselineCost > 0 ? ((t.savedCost / t.baselineCost) * 100).toFixed(1) : '0.0'

  return [
    '',
    '  Usage Summary',
    `  ${t.steps} 步累计`,
    '',
    `  ◎ Input          ${fmtTokens(t.inputTokens).padStart(8)} tokens`,
    `  ◈ Cache write    ${fmtTokens(t.cacheWriteTokens).padStart(8)} tokens`,
    `  ◉ Cache read     ${fmtTokens(t.cacheReadTokens).padStart(8)} tokens   (${hitPct}% hit)`,
    `  ◇ Output         ${fmtTokens(t.outputTokens).padStart(8)} tokens`,
    '',
    `  Cache hit rate  ${bar}  ${hitPct}%`,
    '',
    `  Cost            $${t.cost.toFixed(4)}`,
    `  Without cache   $${t.baselineCost.toFixed(4)}`,
    `  Saved           $${t.savedCost.toFixed(4)} (${savedPct}% off)`,
    '',
  ].join('\n')
}
