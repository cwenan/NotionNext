# 本地文章发布助手 v4-B：持久队列与 once runner

- id: local-article-auto-v4-b
- type: development
- priority: next
- status: ready
- base: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
- branch: article-auto-v4
- inputs: v4-A本地代码/mock已验收；产品约定 `_project-ai/DELIVERABLES/local-article-assistant-product.md`；审计 `_project-ai/REVIEWS/local-article-auto-v4-audit.md`。真实AI/Notion/live publish仍未接通。
- goal: 在安全持久队列与可退出once入口中编排准备→sync→publish；复用既有adapter/事务，不实现web面板或真实服务。
- deliverables: 明确限制于 `scripts/publish-articles/**` 的queue模块、queue tests、CLI入口/文档。

## 冻结验收（模型可验）

1. 提供显式 `auto --once --root <dir> --queue <file>`，不做常驻watch/daemon；每次只扫描与处理一个稳定快照，不并行，不启动服务。待发布目录为显式意图；普通草稿不扫描。仅可处理新文章；已发布内容变化、用户移走/删除不自动覆盖/删除Notion。
2. queue原子落盘（同目录临时文件+fsync/rename，秘密扫描）；版本化schema，记录sourceId、输入/资源hash、处理stage、page/database绑定、provider身份、预期URL、journal引用、unknown-outcome terminal state。不存正文/token/AI原始响应。坏/部分队列损坏失败关闭，不自动重置。
3. queue单写者锁带owner nonce；持锁期间重入/第二进程只读报busy，不调用tagger/Notion factory/mutation；owner异常/旧锁不自动清理。测试使用临时目录，测试后删除锁/queue。
4. 单次pipeline：先auto-prepare产出有效prepared article；检查真实执行模式显式参数、schema preflight和媒体resolver后才sync；同步基线回读成功后才publish；只操作配置status_publish。重复once运行对成功项幂等，不重复create/AI/tagger。人工tags优先、URL复用现有preview，封面不得跳过媒体阻断。
5. Notion依赖通过注入client；默认模式fake/mocked，无HTTP、env、真实client。live模式在本卡明确硬阻断；不得读取NOTION_PUBLISH_TOKEN，不得伪报remoteVerified。真实发布当前无授权。
6. 任何AI/tagger/本地字段/schema/media/冲突错误只隔离该篇并持久pending/block状态；结果不确定的create/append/publish写入持久 `needs-reconciliation` 状态，之后once不可盲目重试，不重写文章/再次create/重新publish。只有只读回查能证明安全恢复才允许下一步；同source/page/database/hash绑定不可缺。
7. 输出结构化脱敏JSON/人读结果（stdout），无正文、AI原始值、token、敏感错误栈；清晰区分candidate/prepared/synced/published/needs-reconciliation/blocked。preview URL不表示网站可访问。
8. 测试注入异步fake tagger/client，逐步模拟重启/崩溃点：queue rename前/后、sync create响应未知、append未知、publish update未知/回读失败；证明重跑无重复mutation。测试成功sync→只改状态；坏输入与错误状态0 Notion mutation；状态失败时正文/hash未变；owner锁/损坏队列fail closed。

## 范围与检查

只改脚本目录；不改package现有用户配置、不改README其它产品章节之外内容。禁止全量测试/构建/常驻服务/网络/真实AI/真实Notion/上传/发布/站点刷新，不提交推送。测试单进程指定queue-v4.test.js与必要CLI测试一次；目标ESLint、包含untracked空白检查。独立auditor走OCR复核失败恢复/并发/状态边界，先工具后判人验。全部本地模型可验，不转人验。

## 依赖及授权

需复用v4-A代码与v3事务 API；真实AI选择/内容外传费用、真实目标库与发布操作尚无开工授权，本卡不触碰。真实能力接入应另卡、另授权、由用户提供凭据安全配置指引（不在聊天收密钥）。

## blocked_format

缺输入/权限/环境→责任人→恢复点；不绕过权限/真实副作用门。
