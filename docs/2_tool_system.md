# 第二章：Tool System

## 1. ToolRegistry 架构
- **两类元数据分离**：`description / parameters / execute` 给模型看；`isConcurrencySafe / isReadOnly / maxResultChars` 给主循环管。
- **适配层解耦**：`toAISDKFormat()` 在 `execute` 外层统一织入锁和截断，新增工具不改 Agent Loop。
- **读写锁并发**：只读拿共享锁并行，写操作拿独占锁串行；`Promise` 队列挂起、`finally` 释放后全量唤醒回 `while` 重抢。
- **头尾截断**：超限保留**头 60% + 尾 40%**，兼顾开头结构与末尾报错，防撑爆上下文。

## 2. 内置工具设计
- **`edit_file` 优于 `write_file`**：精确替换省 Token 防误改；要求 `old_string` **唯一匹配**，报错文案写给模型自纠。
- **`glob` + `grep` 定位**：跳过 `node_modules`/`.git` 与二进制并限条数；`grep` 输出 `文件:行号:内容` 方便模型直接定位。
- **`bash` 防护**：设 `timeout` / `maxBuffer` 且默认串行，失败退出码与 `stderr` 当文本返回模型自纠。

## 3. 组合与 Search 工具
- **正交工具涌现应用**：少数原子工具即可组合出代码分析、Deep Research、Vibe Coding（模板固化运行时，模型只写业务代码；预览服务校验路径防穿越）。
- **搜索两档选型**：Tavily（自动挡，自带正文摘要但贵）vs Serper + `web_fetch`（手动挡，便宜，配 Turndown 去噪转 Markdown）；统一暴露 `web_search` 按环境变量切换。
- **ESM 环境变量坑**：顶层 `import` 早于正文执行，`dotenv.config()` 须抽成独立 `env.ts` 在入口首行引入。

## 4. MCP 接入（stdio + Registry）
- **轻量 stdio 客户端**：`spawn` 配 `stdio: ['pipe', 'pipe', 'pipe']` 双向通信（消费 `stderr` 防阻塞，`stdout` 按行解析 JSON-RPC 2.0）；经 `initialize` → `notifications/initialized` 两步握手，靠 `requestId` + `pending` Map 配对并加超时兜底。
- **统一注册与生命周期**：`registerMCPServer()` 自动加 `mcp__<server>__<tool>` 前缀防重名，复用读写锁与截断；`closeAllMCP()` 退出时统一清理子进程。
- **平滑降级**：提供同接口 `MockMCPClient`，无 Token 或真实连接失败时自动回退，不阻断主流程。

## 5. 动态工具与延迟加载
- **防 Schema 撑爆上下文**：新增 `shouldDefer` / `searchHint` 元数据，MCP 工具默认延迟加载，避免首轮塞入过多定义吃光 Token。
- **按需发现激活**：`getDeferredToolSummary()` 仅暴露极简目录提示，`searchTools()`（支持逗号批量查）命中后记入 `discoveredTools` 激活。
- **动态过滤与估算**：`getActiveTools()` 过滤活跃工具集，`countTokenEstimate()` 估算活跃与延迟工具的 Token 开销。
