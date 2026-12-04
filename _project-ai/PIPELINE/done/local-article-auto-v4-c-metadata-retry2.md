# v4-C1 retry2：摘要忽略 Markdown 标题行

- id: local-article-auto-v4-c-metadata-retry2
- type: development
- priority: current
- base: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
- inputs: 上一速度执行已结束并释放。首次 metadata test 已修正前置 tags 为手填有效值。随后真实失败：`auto-prepare.test.js:117` 期待正文摘录包含“真实正文段落”，实际“前言”；fixture body 为 `## 前言\n\n真实正文段落...`。`auto-metadata.js:firstTextSegment` 清除 Markdown heading 符号后将标题当第一段。不得把此失败再通过改变期望遮盖。
- goal: 摘要摘录跳过纯 Markdown 标题行，取第一段可读正文；若全文只有标题、代码、图片/链接地址，返回 null 并按现有 metadata-unavailable 阻断。
- deliverables: 仅 `scripts/publish-articles/lib/auto-metadata.js` 与 `scripts/publish-articles/__tests__/auto-prepare.test.js`，若 queue 测试失败才可改 `__tests__/queue-v4.test.js`（先报告父确认）。
- acceptance（模型可验）:
  1. `## 前言\n\n正文` 返回正文，多个 heading 不成为摘要；列表、引用、普通段落行为保留。
  2. 仅标题/代码/图片/目的 URL 输入返回 null，不凭 heading 伪造摘要；旧代码/图片/链接/Unicode测试继续通过。
  3. 原稳定元数据用例的手填 tags fixture 保持；两轮稳定生成摘要、URL、正文/磁盘不变。手填摘要/slug优先及非法手填值阻断不退化。
- limits：在 D:/Coding/Notion_blog-article-auto-v4，article-auto-v4分支，writer只有本会话，保持既有未跟踪发布器；不提交切分支推送。仅mock fixture；无网络、env/token、真实AI/Notion、稿件或发布。按项目升级规则由executor-accuracy接手根因实现；只运行失败的 `auto-prepare.test.js` 一次单进程，目标 lint 与untracked whitespace。该局部修复通过后，父再跑 task 指定queue-v4一次（不得与writer并行），然后审计。清理临时资源并释放写权。
