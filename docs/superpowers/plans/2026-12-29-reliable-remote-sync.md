# B+ 远程可靠同步与传输 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Single implementer; no subagents.

**Goal:** Mac、浏览器和手机在附件慢、回执迟到、切网、休眠和主机重启时不误报未发送，不因自动恢复重复发起任务；控制操作不被大文件占住。

**Architecture:** Mac mini 仍是唯一会话权威；远程窗口运行该主机提供的页面。保留 HTTPS/WSS、Access、同源校验、现有历史窗口和 omp RPC。将控制请求、可恢复事件、二进制传输分开调度，不复制整套数据库。

**Tech Stack:** Bun >=1.4.0、bun:sqlite、TypeScript、React、IndexedDB、WebKit/AppKit、Bun test、Playwright。

**Spec:** 用户选定的 B+：完成 B 的投递、增量同步和传输设计，预留 C 的可信路径边界。A（只延长超时）不能消除迟到回执和重复执行；直接替换为 C（原生多路径）不能解决业务幂等，且要重新设计配对和撤销。此次不开监听端口、不试探局域网、不切换凭据、不发布。

## Global Constraints

- 不记录凭据、图片、正文到服务器回执或诊断。只在用户按发送后暂存附件。按账号、主机、会话和随机 ID 隔离；失效、取消、断开登录时清理或隔离。旧客户端没有新字段时仍能使用原协议。
- `req` 只对应一次请求；`sendId` 对应一次用户动作。不同动作即使文字相同也不能合并。`ack` 只代表主机尝试交接，不等于已排队、已入记录或推理完成。正文和队列继续以 omp 实际事件为准。不把猜测出来的文字匹配作为删除、重发依据。
- 无法把 omp 的外部写入和本机数据库做成一次事务。在写前登记；崩溃留下的中间态只查证、不重放。没有证据时宁可显示待核实，也不伪造成功或自动重试。保留原有权限、文件冲突检查、取消、替换回滚、语言和移动布局。
- 每项先写消费者可观察的边界断言。按当前工作区规则，所有编辑后才执行对应检查；仅使用隔离测试数据，不重启用户应用、不接真实模型、不运行本机全量 CI。检查通过后按功能边界保存变更，不推送。

## Review Focus

1. 回执在第 45 秒后到达，期间另写草稿；刷新后仍只能找到一次原发送，不覆盖后写内容。
2. 相同正文不同图、不同用户、相同 ID 不同负载；不能复用错误回执或跨会话取图。
3. 快照过期、合并流增量、旧连接延迟返回，不能拼出重复正文、残留队列或虚假绿色状态。
4. 并行分片乱序、末片响应丢失、用户取消、目标文件改变，不能提前发布或覆盖原件。
5. 主机登录身份变化、远程导航或重定向时，不跨域发送数据，不恢复到另一个用户或主机。

---

### Task 1: 可靠投递和待确认面板

**Files:** `shared/protocol.ts`、`server/{main,send-receipts}.ts`、`web/src/lib/{ws,delivery}.ts`、`web/src/components/{Composer,ChatView,NewChat,PendingSends}.tsx`、`web/src/i18n/{common,zh-CN/common}.ts`；测试 `tests/unit/{send-receipts,socket-liveness}.test.ts`、`tests/e2e/{send-lost,mac-remote-sync}.spec.ts`。

**Interfaces:** `SendReceipts` 在 `cfg.dataDir` 下保存 ID、主体、liveId、请求指纹、阶段与时间；`send_status` 兼容旧布尔值，扩展只读查询。`hello` 告知当前投递作用域。`Socket` 在连接更换后只查原 ID，不重发 RPC。

- [x] 用真实临时数据库分别覆盖交接前后重开、重复同一动作、冲突、身份隔离。断言 `expect(await recovered.lookup(id, live, who)).toBe(true)`；未确认交接不等于 false。
- [x] 登记早于首个异步调用；同一发送的重试返回原处置，明确的拒绝覆盖交接。只有明确未发出、拒绝才允许自动恢复草稿。收据过期、存储故障和不明确写入不允许静默重放。
- [x] 发送前存本地发件箱。输入框上方独立行显示预览、附件数、进度、核实和移除操作。超时转核实，保留迟到应答；重载只重新查证。阻止异步编码期间的双击，不挡继续输入下一条。新建会话未确认不能在卸载时关闭刚启动的进程。
- [x] `bun test tests/unit/{send-receipts,socket-liveness}.test.ts`；定向 E2E `send-lost`、`send-failure`、`send-race`、`mac-remote-sync`。预期 `attempts === 1`，下一条草稿不变，明确拒绝才回填。

### Task 2: 先传附件，再提交轻量指令

**Files:** `server/{main,chat-uploads}.ts`、`web/src/lib/{ws,delivery,chat-upload}.ts`、`shared/protocol.ts`、`tests/unit/chat-uploads.test.ts`、`tests/e2e/mac-remote-sync.spec.ts`。

**Interfaces:** 同源 `POST /api/chat-upload` 以 `liveId + sendId + index` 暂存二进制，附 MIME 与大小，明确分片位置和已收位置；轻量 RPC 的引用在主机鉴权后还原为原始 `command`，不改变 omp、命令安全检查、排队图片和文本文件格式。

- [x] 断言别的主体/会话不能消费引用，乱序不能拼接，重复片不重复写，缺失和超额都不能启动 prompt。
- [x] 复用 HTTP 鉴权和 CSRF；限制单图 8 MiB、图总量 20 MiB，限制暂存总量、存活时间、引用个数；完整提交/取消即清理。保持原附件和文件块顺序。远端不再通过 WS 上传大图；旧主机不声明能力则沿用原协议。
- [x] 从已接收偏移续传；只重试失败片，按实际字节显示速度、剩余时间和取消。最后一个附件成功后才启动发送确认时钟。用临时附件验证 `expect(sent[0].images).toHaveLength(4)`，丢回执不重新上传或重复提交。

### Task 3: 有界增量恢复与交互优先

**Files:** `server/{live,main,ws-out,event-window}.ts`、`web/src/lib/ws.ts`、`web/src/store/app.ts`、`shared/protocol.ts`、`tests/unit/{event-window,store-resync,store-state-reads,stream-batch,ws-out}.test.ts`。

**Interfaces:** 每个 Live 在广播处为帧分配 `{epoch, seq}`，`attached` 标记水位，`attach` 可带游标。只在同一代次、完整连续区间内按序补齐；缺帧、超预算、会话切换、重启回退原快照。先确认原始序号再合并增量，断开前 flush。

- [x] `expect(window.since(cursor)?.map(m => m.seq)).toEqual([2,3])`；覆盖截断、过期、错误代次、重复、重连时仍在流式生成。不能重放已经失效的交互请求。
- [x] 先恢复当前会话，后台限制并发；状态刷新不跨恢复轮次，显式零队列能清掉旧快照，新入队事件不能被旧读取覆盖。失败必须上报，不允许只因为列表读取成功就宣称已同步。
- [x] 降低大回复对 ACK/控制回复的阻塞；保持同一会话事件和同一回复分片内部有序，保留慢连接背压和取消。验证短断线、唤醒、同页焦点、旧连接、未知游标、主机重启。

### Task 4: 自适应传输和 macOS 续传

**Files:** `web/src/lib/{transfer-api,transfer-plan,chat-upload,download-progress}.ts`、`shared/transfer.ts`、`server/{transfer-upload,transfer-download}.ts`、`macos/{downloads,remotewindow,remotepolicy}.swift`、`tests/unit/{transfer-api,transfer-plan,folder-transfer,macos-remote}.test.ts`、`tests/e2e/{remote-download,files-transfer}.spec.ts`。

**Interfaces:** `uploadOne` 沿用 `id/offset/received/key`；通过服务端能力开启有限窗口，按链路表现从一片至两至三片，失败回到权威 `received`，不允许并行破坏连续写入和校验。复用发送进度和退避，保留 `remote_copy` 独立的权限、tar 和原子发布约束。

- [x] 验证后片先到、首尾片回执遗失、429、取消和文件目标变化，最终发布内容逐字节一致且只有一个目标。内存与存储配额有界，原协议不开并发。
- [x] macOS 仅对符合条件的同源普通文件、短暂网络错误和非空 `resumeData` 尝试恢复，保留原目标和进度映射，限次；拒绝重定向和版本变化。取消、认证失败和一次性生成 ZIP 不盲目续接，失败还原旧文件。下载完成仍由接收端确认。
- [x] 运行上述定向测试与原生编译检查。以小型可控数据对照串行与窗口吞吐；不能将本机模拟值当公网速度。

### Task 5: 连接质量与诊断

**Files:** `web/src/lib/{remote-sync,ws,delivery}.ts`、`web/src/store/app.ts`、`macos/{remotewindow,remotepolicy}.swift`、`tests/e2e/mac-remote-sync.spec.ts`。

**Interfaces:** 保持 `ompwView.connection` 的枚举兼容，增加可选数值和原因。顶部条沿用现有配色、系统字体，点状态能看路径、最近探测 RTT、最后一致时间、待核实数、重连原因及传输速率。只在状态或采样变化时通知，不传正文、路径、主机凭证。

- [x] 测试 `connected` 不掩盖 `delayed`、离线优先、恢复后清除异常、两种语言和窄窗。无数据不填假数字。
- [x] 接入真实采样，保留旧桥接和手动同步。用隔离浏览器检查发送进度、待核实、草稿和重连后的实际表面。

### Task 6: 可信路径扩展边界

**Files:** `web/src/lib/{remote-path,ws,chat-upload}.ts`、`tests/unit/remote-path.test.ts`。

**Interfaces:** 路径解析统一使用已认证页面的 origin，分别向控制与数据通道给出 URL 和诊断类型。只允许绑定当前授权主机；不从消息、查询参数或局域网广播接受候选地址。

- [x] 验证 HTTPS 对应 WSS、环回开发 HTTP 对应 WS，不允许跨源和降级。C 需另行实现设备配对、撤销和路径迁移；B+ 不自动直连。

## 验收与降级

- 每次发送、重连使用独立关联 ID。两窗口并发、休眠、代理改变、Access 失效及不同主机作为分组，不收集敏感正文。确认后不自动重投、显式拒绝无草稿丢失、最终文件完整，正确性错误预算为零。
- 性能目标（不是实测）：首个本地反馈 ≤50ms，缓存切换 ≤100ms，正常提交 P95 ≤2 RTT+100ms，停止到主机 P95 ≤1 RTT+100ms，短断线网络恢复后 ≤2s 补齐，大文件有效吞吐 ≥同路径单流基准 85%。同网络、同大小、冷热缓存分组，每组至少 100 次操作再评价 P95；公网和跨真机指标需两端实测，不以功能测试替代。
- 交付检查：`bun run typecheck`、相关 `bun test`、单 worker 的定向 Playwright、macOS 相关源码检查。失败时优先保留待确认记录和旧文件；降级到快照、串行传输或人工核实，不以关闭认证、吞错或清空缓存换取绿色状态。

## 验证结果和边界

- 单人按 1–6 完成。Biome 检查 38 个文件，TypeScript 类型检查、隔离生产构建、首载预算均通过（222.2 KiB gzip，预算 231 KiB）。分组运行的 Bun 单元、契约和 macOS 测试合计 461 项通过，其中原生用例 7 项，包含编译、隐藏窗口布局、下载策略及 WebKit 实际落盘。
- 隔离的双页面、测试 Access 隧道和可控 omp：单 worker Playwright 55 项通过；取消提示修正后再跑关联的 22 项，含新建和已有对话，不与前一轮相加。WebKit 端丢失回执后，主机只收到一条指令，四张图逐字节一致。取消上传没有提交指令，保留图片、原文及其后输入的草稿。手动通过浏览器验证上传中、提交后断线、重连、刷新、排队和取消。
- 控制变量测量：`uploadOne` 对同一组 6 个逻辑分片，每个请求模拟 12 ms 等待，禁用实际网络、磁盘和编码开销。三轮串行 84/82/83 ms；协商窗口上限 3 时 42/41/41 ms。只证明并发可重叠部分请求等待；不能用来宣称公网带宽翻倍。
- 恢复边界：收到交接并不保证 omp 完成；没有最终证据的动作只核实，不自动再发。客户端保留待核实记录最多 7 天，恢复依赖原账号、主机和浏览器存储。普通文件续传还要求 WebKit 给出可用恢复数据；一次性 ZIP 不能续传。未做两台真实 Mac 跨公网的 P95、带宽或睡眠唤醒测量，也未声称验证过所有 WebKit 版本的中断续传。未发布。
