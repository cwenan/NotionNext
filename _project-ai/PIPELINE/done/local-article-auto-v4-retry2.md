# v4-A 局部重试 2：读取边界与 prepared 契约

- id: local-article-auto-v4-retry2
- type: development
- priority: current
- status: done（本地代码/mock验收；未接真实 AI/Notion/发布）
- goal: 关闭独立审计第二轮确认的路径、封面、原始快照、缓存URL/ID漂移及blocked标签泄露缺陷。
- base: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
- worktree: D:/Coding/Notion_blog-article-auto-v4
- branch: article-auto-v4
- inputs: `_project-ai/REVIEWS/local-article-auto-v4-audit.md` 及上一轮审计报告背景。当前auto-prepare目录为未跟踪基线，executor/auditor均已释放。
- deliverables: scripts/publish-articles/lib/auto-prepare.js, __tests__/auto-prepare.test.js, README自动准备节。必要最小同步消费契约测试也可加在auto-prepare.test.js，禁止另改notion adapter/sync/media实现。

## 冻结验收（模型可验）

1. 读取路径：在每次readBoundFile实际open/read时，规范化绝对file必须词法位于受信文章根目录与该articleDir内；拒绝..、绝对逃逸、symlink/junction、无法验证。校验file最终真实路径、打开fd的fstat身份；根/文章目录信任不能仅依赖事前路径检查。修A1时不要求证明不可实现的任意OS攻击者原子替换，但给出明确可测试的边界：候选root/dir/article/assets身份变化、实际fd读取路径。测试spy只统计外部article.md/asset，不统计测试框架读文件；加入fd数字参数处理，避免漏记 fs.readFileSync(fd)。能用真实临时目录/junction稳定触发则实测；不因系统权限失败写return当pass，使用函数级mock验证防线。
2. prepared完整继承 validateArticle 输出的结构化cover，字段/URL/hash与真实loadArticle契约兼容。验证无resolver时准备结果不能绕过publish/sync的cover media blocking；若可纯函数调用prepareContent作离线模拟，证明cover确实被探测。不得改media/sync既有实现以放松媒体安全。
3. 输入用于队列规范化去重的hash与最终快照原始字节证明分离：tagger await后任何字节变化（包括尾空格、换行差异、同规范化hash）均不能ready/产成功cache。read article.md稳定读取字节与被解析内容一致；assets原始bytes hash已覆盖。
4. cache hit检查本次 URL仍resolved且与当前预览一致；previewOptions变化/缺失不复用旧url让status unchanged。tagger await中别的候选变成重复source ID时，在任何ready/cache输出前用当前ID重扫/比较所有候选快照，并失败关闭相关ID项。
5. blocked/needs-review/pending项的public report不输出由tagger新生成的标签；先前用户手填tags可按现有要求保留，但错误blocked项不得把第三方生成值当可信结果公开。安全诊断不包含raw body、tagger输出、异常message或token。数组未知字段、AI输入长度已有验证不得回退。
6. 原 A2-A6 其它修复和路径身份birthtime mock仍通过；独立失败文章不能阻断其他候选。prepared.hash必须与 article.contentHash 精确相等且含tags；article.md不改；cover用于sync的路径字段保留。

## limits / checks

唯一writer。只改前列 publisher prepare模块/测试/README；不更改用户其他文件/配置/原notion schema、不切分支、不提交/推送。无env/token/网络/AI/Notion/上传/真实发布，不做watch/server/build/全量。测试/ESLint/diffcheck按原卡、单进程；一轮定向验证，明确失败证据。随后独立OCR auditor验证全部新反例。

## blocked_format

真实AI或Notion未配置与本卡本地修复无关，不得以此阻塞；权限/系统能力不足则给出确定mock路径，不伪报真实junction验证成功。
