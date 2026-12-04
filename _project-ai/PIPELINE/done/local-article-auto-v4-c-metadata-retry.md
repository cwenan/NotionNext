# v4-C1 retry：隔离元数据测试前置条件

- id: local-article-auto-v4-c-metadata-retry
- type: development
- priority: current
- base: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
- inputs: 初始执行者已释放写权。失败证据：`auto-prepare.test.js` 首测试创建 `baseFrontmatter({slug:'',summary:'',title:'纯中文标题'})`，base `tags: []`，两次 `runAutoPrepare` 都未注入 tagger；`auto-prepare.js` 对空tags+无tagger按契约返回 `pending-ai`。期望ready没有满足前置条件，不是元数据失败证据。
- goal: 最小纠正该测试 fixture，让它提供有效人工 tags（例 `tags:['营销']`），不调用 AI，从而只检验两轮稳定、元数据生成、URL 和磁盘不变；保留 tagger 缺失返回 pending-ai 的现有测试。
- deliverables: 仅 `scripts/publish-articles/__tests__/auto-prepare.test.js` 单点改动；不改实现，除非新失败证据明确指向实现问题（此时停止并回报，不扩大修复）。
- acceptance: 失败 suite auto-prepare.test.js 单进程一次全绿；新测试明确不需 tagger、元数据值稳定；原空 tags/no tagger用例仍明确pending-ai；ESLint 和 untracked空白检查。
- limits: 不碰 queue-v4/实现/package/docs；不联网/真实AI/Notion/凭据/文章，不提交；清理fixture并释放。测试失败即报真实断言，不作第二轮猜测。