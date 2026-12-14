# 第三章：Context Engineering

## 1. Session 持久化（JSONL）
- **Append-Only JSONL**：以 `.sessions/<id>.jsonl` 逐行追加消息（含 `type` / `timestamp`），避免重写整文件，崩溃也不损历史记录。
- **容错恢复与增量落盘**：`load()` 逐行解析并跳过损坏行；每轮先追加用户消息，循环结束后用 `messages.slice(beforeLen)` 增量写入本轮新增的 `assistant` / `tool` 消息。
- **跨进程续聊**：通过 `--continue` 标志加载磁盘历史，让无状态 CLI 具备跨会话连续性。

## 2. Prompt Pipe（模块化 System Prompt）
- **管道式按需拼装**：`PromptBuilder` 链式注册 `(ctx) => string | null` 管道函数，返回 `null` 自动裁剪，替代硬编码大字符串。
- **四段动态注入**：`coreRules`（核心准则）、`toolGuide`（有活跃工具时启用）、`deferredTools`（注入延迟工具目录与 `tool_search` 指引）、`sessionContext`（有历史消息时注入会话信息）。
- **结构可观测**：`debug(ctx)` 逐段输出 `[ON] chars` / `[OFF]`，便于排查提示词开关与长度开销。

## 3. 工程分层与元工具接入
- **按职责拆模块**：源码拆为 `agent/`、`context/`、`session/`、`tools/`、`fns/` 五层，入口 `index.ts` 只做组装与交互循环。
- **`tool_search` 元工具**：注册只读 `tool_search` 对接 `registry.searchTools()`，配合 `deferredTools` 提示完成延迟工具按需发现。
