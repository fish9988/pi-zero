# Pi Zero 空闲子进程自动休眠规格（P0-1）

## 1. 背景与目标

Pi Zero 当前为每个激活过的会话按需启动一个独立的 `pi --mode rpc` 子进程。虽然草稿会话不会启动子进程，但长时间使用并在多个任务间切换后，已完成或闲置会话的后台 `pi` 进程会一直常驻内存，直到应用退出或用户手动删除会话。

本规格定义 **空闲 Pi 子进程自动休眠（Idle TTL + LRU 上限回收）** 机制：在保证活跃任务与未保存上下文 100% 不受影响的前提下，自动关闭长时间空闲或超出并发上限的后台 `pi` 子进程；当用户再次回到该会话发消息或执行需要活进程的操作时，沿用现有 `ensureClient()` 与 `--session <sessionFile>` 无感热恢复。

## 2. 状态所有者与模块边界

- **单一状态所有者**：`PiWorkspaceHub`（`packages/services/src/pi-runtime/adapters/piWorkspaceHub.ts`）
  - 统一掌握跨所有工作区（`workspaces`）的会话控制器集合、全局休眠策略配置与唯一的周期巡检定时器。
- **纯决策层（`domain`，0 IO / 0 Timer）**：`packages/services/src/pi-runtime/domain/piIdleEvictionPolicy.ts`
  - 仅根据候选列表、当前时间戳 `nowMs` 与策略阈值，确定性地选出需要休眠的 `(workspaceKey, sessionId, reason)` 列表。
- **单会话执行层（`adapters`）**：`PiSessionController`（`packages/services/src/pi-runtime/adapters/piSessionController.ts`）
  - 负责报告自身是否持有活进程、是否处于可安全休眠状态（`getLiveProcessStatus()`），以及执行无损休眠（`hibernateIfIdle(reason)`）。

```text
session spawn / turn settled / periodic timer
        │
        ▼
PiWorkspaceHub (single owner) ──► selectIdleProcessesToEvict (domain, pure)
        │
        ▼ (per evicted candidate, serialized)
PiSessionController.hibernateIfIdle()
        ├─ re-check isIdleEligibleForEviction() (TOCTOU guard)
        └─ closeClientAndWait() (keep projector, rows, subscriptions, piSessionFile)
```

## 3. 产品规则与安全不变量

### 3.1 默认策略与可配置项

通过 `PiAgentServiceOptions.idleProcessPolicy` 或环境变量覆盖（非法值回退默认值）：

| 参数 | 环境变量 | 默认值 | 含义 |
| --- | --- | --- | --- |
| `maxLiveIdleProcesses` | `PI_ZERO_MAX_IDLE_PROCESSES` | `4` | 允许同时保活的空闲 Pi 子进程最大数量（`>= 0`；设为 `Infinity` 关闭数量限制） |
| `idleTtlMs` | `PI_ZERO_IDLE_TTL_MS` | `600_000`（10 分钟） | 空闲子进程超时休眠阈值（`> 0`；设为 `0` 关闭超时休眠） |
| `sweepIntervalMs` | — | `60_000`（1 分钟） | 后台定时巡检周期 |

### 3.2 禁止休眠护栏（`busy === true` 或不具备无损恢复条件）

满足以下任意一条时，会话 **绝不休眠**：

1. 控制器未持有存活 `PiRpcClient`（`!client?.alive`）；
2. 正在启动子进程（`spawnPromise !== null`）；
3. 处于运行态（`isSessionRunningPhase(snapshot.control.phase)` 为 `true`）；
4. 存在在途首轮或指令投递（`inFlightPromptDispatch !== null`）；
5. 存在未解决的阻塞型扩展 UI 交互（`snapshot.pendingInteractions.length > 0`）；
6. 队列中仍有未暂停的待执行消息（`snapshot.queue.items.length > 0 && !snapshot.queue.paused`）；
7. 已有对话内容（`rows.length > 0`）但尚未绑定可持久恢复的 `piSessionFile`（防止休眠导致内存上下文丢失）。

### 3.3 驱逐顺序与幂等性

1. **TTL 优先**：所有可休眠且 `nowMs - lastActivityAt >= idleTtlMs` 的会话全部标记为 `reason: "ttl"`。
2. **LRU 上限**：在剩余未过期的可休眠会话中，按 `lastActivityAt` 升序（相同时按 `workspaceKey`、`sessionId` 字典序）驱逐最旧的 `count - maxLiveIdleProcesses` 个会话，标记为 `reason: "lru"`。
3. **TOCTOU 防护**：`PiSessionController.hibernateIfIdle()` 在真正关闭进程前再次同步检查可休眠条件；若在异步调度期间新请求已进入，立即放弃本次休眠。
4. **无损休眠语义**：休眠仅关闭 `PiRpcClient`（及清理该进程瞬态的 extension UI 状态条），**不销毁控制器、不清除对话行与快照、不断开 V4 订阅、不向 UI 推送错误、不修改 `publishedToIndex` 与 `piSessionFile`**。
5. **自动唤醒**：下次用户发消息、切模型或发起需要活进程的指令时，`ensureClient()` 按原 `piSessionFile` 重新拉起 `pi --mode rpc` 并继续对话。

### 3.4 定时器生命周期

- 仅当至少有一个会话持有活进程时才启动周期巡检定时器（并调用 `.unref?.()` 避免阻塞进程退出）。
- 当巡检后无任何活进程，或 `PiWorkspaceHub.disposeAllAndWait()` 被调用时，立即清理定时器。
- 每当有新进程启动完成或回合结算回到空闲态时，立即触发一次非阻塞 LRU 检查，不必等待下一个巡检周期。

## 4. 验收场景

1. **TTL 超时休眠 + 无感恢复**：空闲会话超过 `idleTtlMs` 后被自动关闭子进程（`getLiveClient() === null`），历史消息完整保留；再次发送 `sendText` 自动启动新进程并沿同一 `sessionFile` 完成对话。
2. **LRU 上限驱逐**：`maxLiveIdleProcesses = 2` 时依次激活 4 个会话并均完成回复，最久未活跃的 2 个子进程被自动关闭，最近活跃的 2 个保持存活。
3. **活跃/阻塞态保护**：处于 running 状态或有 pending `ask_question` / `confirm` 交互的会话，即使超过 TTL 且超出数量上限，也不会被休眠。
4. **无 `sessionFile` 保护**：未落盘 `piSessionFile` 且已有消息行的会话不会被休眠。
5. **退出零泄漏**：`disposeAllAndWait()` 清理所有定时器并回收全部剩余子进程。
