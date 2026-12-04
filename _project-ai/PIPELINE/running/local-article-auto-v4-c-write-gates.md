# v4-C2：真实接入前的自动写入保护

- id: local-article-auto-v4-c-write-gates
- type: development
- priority: next
- inputs: C1 验收后的工作区 `D:/Coding/Notion_blog-article-auto-v4`（先核分支 `article-auto-v4`、基线 `ff31c9927f52f371a809c8f1f47b2443f4f3b55e` 和工作区差异）；v4-B 已验收的 mock 能力不等于真实崩溃安全。依赖 C1，两个任务共享准备与 runner 契约，串行实施。
- goal: 从本地模拟编排进入真实适配器前，阻断本地落盘不明时的后继写入、共享 state 竞争以及已登记文章自动更新。保持 live 硬阻断。
- deliverables: `scripts/publish-articles/lib/auto-runner.js`、`queue.js`、必要的共享 lock 模块及原 CLI 引用、`__tests__/queue-v4.test.js`，必要 `release-v3.test.js` 回归。编码前确认最小改动范围，遇到跨模块需求由规划收回。

## 本地反例入口

当前源码 `runOnce` 的 sync 后、publish 后 `queue.set(entry)` 位于业务 `try` 内，落盘异常会被普通 catch 处理后再次 `queue.set`。`synced` 同时是跳过阶段，测试直接落一个 `synced` 条目不证明真实状态更新边界。runner 读盘后用对象合并还原文章；应以已核验的 prepared 对象为唯一写入输入，而不是拼接二次读取；涉及素材重读时必须验证摘要。先用 fixture 确认可复现的影响，再修，不把源码观察冒称实测。

## 冻结验收（模型可验）

1. 持有与现有 CLI 同路径同协议的 state 锁；同 state 不同 queue、CLI 与 runner 竞争 fail closed，未拿到锁不调用 tagger、client 或变更队列；不能用同一物理文件兼任 queue、state、journal 或锁，工作文件不混进扫描根。禁止自动清旧锁，释放只认本 owner。
   - 用户 2026-11-30 明确接受「合作进程模型」：锁保证遵守 CLI/runner `wx` 协议的写者互斥；不承诺防御同用户的协议外进程删除或替换锁路径。按路径校验 nonce 与 `unlink` 之间的 Windows/Node TOCTOU 作为已接受剩余风险记录，不能声称抵御恶意/绕过协议的本地进程。
2. 落盘失败不归为文章级可重试错误：立即中止本轮，下一篇零写入；在首次 Notion mutation 与状态更新前持久化能阻止重放的阶段。记录绑定的 source/hash/database/page（create 尚未返回时允许 pageId 未知），并区分前置确定阻断、写已发出结果不明和成功。预写标记来不及撤销时保守进入核对，不因重启重复发请求。完整清除的假 mock 状态不是恢复证据。
3. 仅新增可进入写流程：有现成 state、journal 或不一致绑定必须走明确的只读检查/核对，不自动更新或改状态。移走或修改已处理文件不调用删除或覆盖；写入使用已核验 prepared 数据。对无 Page ID 的 create 不提供模糊标题匹配自动恢复。
4. 共享 fake remote + 独立 runner/store，模拟真实写入链中先写标记、create/append/status 更新后保存失败（含真正的 rename 边界或可定位的等价注入），重跑证明零重复 mutation；稳定新稿仍能完成 mock 发布。保留现有 CLI/live 阻断、脱敏、blocked 重试、多文隔离用例。

## 执行边界

无真实 AI、账户、Notion、上传、刷新、网络、稿件、配置或凭据。禁止安装包、提交、推送、不相干重构。目标 queue-v4 / release-v3（若修改 CLI 加必要 cli），单进程一次；目标 lint、未跟踪空白检查。全量及 build 不在此卡。清理 fixture 与临时依赖链接。完成后独立审计持久化及并发契约，先跑工具再判断；真实首次发布副作用确认另属授权和人验。

blocked_format：具体断点与失败证明 / 缺条件及归属 / 恢复点。
