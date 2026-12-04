# v4-C1：缺失 slug 与摘要的离线准备

- id: local-article-auto-v4-c-metadata
- type: development
- priority: current
- base: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
- goal: 在已有待发布/稳定快照入口补齐新稿缺失的 slug 和摘要，不向外部发送数据，不改文章文件，不迁移旧 URL。
- inputs: `_project-ai/DELIVERABLES/local-article-assistant-product.md` 第 11–18、34–40 行；v4-A/B 当前工作区（脚本未跟踪，须保留）。
- deliverables: `scripts/publish-articles/lib/auto-prepare.js`、必要新模块 `lib/auto-metadata.js`、相关 `__tests__/auto-prepare.test.js` 与 `__tests__/queue-v4.test.js`，及 README 小节；不改博客读取层或校验 CLI 默认行为。

## 冻结验收（全部模型可验）

1. 新稿快照稳定后才补字段，手填的有效值原样优先；仅对缺失/空值生成，不修复错误类型或非法手填值。准备、校验、预计 URL、复制 hash 及 sync/publish 消费同一份有效 front matter；正文和磁盘字节不变。缺失标题、ID 或不可用正文仍按现有校验阻断，不引入额外隐式默认。
2. slug 依稳定 ID 确定性生成，满足现有 slug 校验及长度；纯中文标题也可用，不依赖转写服务，使用可区分的稳定后缀以降低碰撞。仍走既有冲突校验（若发现 runner 未接远端冲突保护，明确报告，不宣称真实全库保障），原有手填 slug 与新稿并入同一冲突边界。URL 仅由现有 `buildPreview` 计算，不自造路径；URL 配置变化或已缓存稿件变化仍进入复核。历史缓存缺少来源字段兼容，不能因此迁移 URL。
3. 摘要用真实可用的 Markdown 文本摘录，不改写正文、不从代码、链接地址或图片构造伪内容；符合当前摘要校验以及合理字符上限，不能把 emoji/Unicode 字符截成半个。不可形成有效摘要时用脱敏诊断阻断，不伪造。来源标记区分人工、生成，并贯通准备/内部缓存；对同一原始哈希重启和 blocked 重试结果一致。复用正式缓存中的 slug 和来源；若不持久化摘录本身，使用有版本的稳定算法，从重新验证过的同一快照重算，并检查副本 hash 与已有生成记录。公开 JSON 不增加正文或摘录、不回显外部错误。
4. 用例：两轮稳定后生成；手填保留、非法值阻断；中文/Unicode、空正文；实际 URL 和冲突；同输入恢复不重复生成 tags、已有稿修改→复核，且输出不泄露摘录。至少一个共享 fake client 通过 runOnce 完成真正模拟的 sync/publish，验证远端实际收到有效字段、再次运行无重复 mutation。现有 covered CLI 不改默认字段校验。

## 限制及判定

- 唯一 writer，隔离路径 D:/Coding/Notion_blog-article-auto-v4，分支 article-auto-v4，不切分支、不提交/推送。不能访问真实配置/稿件/账户、网络、真实 AI/Notion、上传发布；无新增依赖。测试只用 fixture。
- 目标 Jest `auto-prepare.test.js queue-v4.test.js` 一次单进程，已安装依赖用 `NODE_PATH=D:/Coding/Notion_blog-linear-docs-v1/node_modules` 和仓内 Jest；失败有新证据时限一轮局部修正，只重跑受影响文件。目标 ESLint（用已有依赖，不用 npx）、含 untracked whitespace；不跑全量/build/server/watch。清理临时资源并明确释放 writer。
- blocked_format：原因 / 缺何条件 / 下一次最小验证范围。独立审计随后按 OCR delegation 复核边界及证据；无须把本地机器可验项交给用户。真实发布与首篇标签/摘要质量人验不在本卡。
