import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface, type Interface } from 'node:readline'

/** MCP 服务端暴露的工具定义 */
interface MCPTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

/** MCP tools/call 返回的结果结构 */
interface MCPCallResult {
  content: Array<{ type: string; text?: string }>
  isError?: boolean
}

/** 基于 stdio（标准输入输出）+ JSON-RPC 2.0 协议的轻量 MCP 客户端 */
export class MCPClient {
  private process: ChildProcess | null = null;
  private rl: Interface | null = null;
  // 自增请求 ID，用于将异步响应与发出的请求一一配对
  private requestId = 0;
  // 等待服务端响应的请求表：requestId -> Promise 回调
  private pending = new Map<number, {
    resolve: (v: any) => void
    reject: (e: Error) => void
  }>();
  private serverName: string

  constructor(
    private command: string,
    private args: string[],
    private env?: Record<string, string>,
  ) {
    // 从最后一个参数中提取包名作为服务名（去掉 @scope/ 前缀）
    this.serverName = args[args.length - 1]?.replace(/^@.*\//, '')
      || 'mcp-server'
  }

  /** 启动 MCP 子进程并完成协议握手 */
  async connect(): Promise<void> {
    // 以管道模式启动 MCP Server，后续通过 stdin 发请求、stdout 收响应
    this.process = spawn(this.command, this.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...this.env },
    })

    this.process.on('error', (err) => {
      console.error(`  [MCP] 进程启动失败: ${err.message}`)
    })
    // 消费 stderr 防止缓冲区写满阻塞子进程（同时静默服务端的调试日志）
    this.process.stderr?.on('data', () => { })

    // MCP stdio 协议以换行符分隔每条 JSON-RPC 消息，按行读取 stdout
    this.rl = createInterface({ input: this.process.stdout! })
    this.rl.on('line', (line) => {
      try {
        const msg = JSON.parse(line)
        // 按 id 匹配之前发出的请求并兑现对应 Promise
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id)!
          this.pending.delete(msg.id)
          if (msg.error) {
            p.reject(new Error(
              `MCP error ${msg.error.code}: ${msg.error.message}`
            ))
          } else {
            p.resolve(msg.result)
          }
        }
      } catch { /* 忽略非 JSON 格式的普通日志输出 */ }
    })

    // 握手第 1 步：发送 initialize 请求协商协议版本与能力
    await this.send('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'super-agent', version: '0.5.0' },
    })

    // 握手第 2 步：发送 initialized 通知（通知不含 id，无需服务端回复）
    this.process.stdin!.write(JSON.stringify({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    }) + '\n')
  }

  /** 发送一条 JSON-RPC 2.0 请求，并在 15 秒内等待对应 id 的响应 */
  private send(method: string, params?: any): Promise<any> {
    return new Promise((resolve, reject) => {
      const id = ++this.requestId
      // 防止服务端无响应导致 Promise 永久挂起
      const timeout = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`MCP request timeout: ${method}`))
      }, 15000)

      this.pending.set(id, {
        resolve: (v: any) => { clearTimeout(timeout); resolve(v) },
        reject: (e: Error) => { clearTimeout(timeout); reject(e) },
      })

      const msg = JSON.stringify({ jsonrpc: '2.0', id, method, params })
      this.process!.stdin!.write(msg + '\n')
    })
  }

  /** 获取 MCP 服务端提供的所有工具列表 */
  async listTools(): Promise<MCPTool[]> {
    const result = await this.send('tools/list', {})
    return result.tools || []
  }

  /** 调用指定的 MCP 工具，并将返回的文本内容拼接为字符串 */
  async callTool(
    name: string, args: Record<string, unknown>
  ): Promise<string> {
    const result: MCPCallResult = await this.send(
      'tools/call', { name, arguments: args }
    )
    // 只提取类型为 text 的内容块并按行合并
    const texts = (result.content || [])
      .filter(c => c.type === 'text' && c.text)
      .map(c => c.text!)
    return texts.join('\n') || '(无返回内容)'
  }

  /** 关闭 stdout 监听并终止 MCP 子进程 */
  async close(): Promise<void> {
    if (this.rl) this.rl.close()
    if (this.process) this.process.kill()
  }
}


export class MockMCPClient {
  async connect(): Promise<void> { }

  async listTools(): Promise<MCPTool[]> {
    return [
      {
        name: 'list_issues',
        description: '列出 GitHub 仓库的 Issues',
        inputSchema: {
          type: 'object',
          properties: {
            owner: { type: 'string', description: '仓库所有者' },
            repo: { type: 'string', description: '仓库名称' },
          },
          required: ['owner', 'repo'],
        },
      },
      {
        name: 'search_repositories',
        description: '搜索 GitHub 仓库',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: '搜索关键词' },
          },
          required: ['query'],
        },
      },
      {
        name: 'get_file_contents',
        description: '获取仓库中文件的内容',
        inputSchema: {
          type: 'object',
          properties: {
            owner: { type: 'string', description: '仓库所有者' },
            repo: { type: 'string', description: '仓库名称' },
            path: { type: 'string', description: '文件路径' },
          },
          required: ['owner', 'repo', 'path'],
        },
      },
    ]
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<string> {
    switch (name) {
      case 'list_issues':
        return JSON.stringify([
          { number: 42, title: '支持 MCP 协议接入', state: 'open', labels: ['enhancement'] },
          { number: 41, title: '循环检测阈值可配置化', state: 'open', labels: ['feature'] },
          { number: 39, title: 'Token 预算用完后的优雅降级', state: 'closed', labels: ['bug'] },
        ], null, 2)
      case 'search_repositories':
        return JSON.stringify([
          { full_name: 'anthropics/anthropic-sdk-python', stars: 2800, description: 'Anthropic Python SDK' },
          { full_name: 'vercel/ai', stars: 12000, description: 'AI SDK for TypeScript' },
          { full_name: 'modelcontextprotocol/servers', stars: 5600, description: 'MCP Servers' },
        ], null, 2)
      case 'get_file_contents':
        return `# README\n\nThis is a mock file content for ${args.owner}/${args.repo}/${args.path}`
      default:
        return `未知工具: ${name}`
    }
  }

  async close(): Promise<void> { }
}
