# v4-A 局部重试：审计缺陷 A1–A6

- id: local-article-auto-v4-retry
- type: development
- priority: current
- status: running
- goal: 修复自动准备模块的审计缺陷，不扩展watch/真实发布。
- base: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
- worktree: D:/Coding/Notion_blog-article-auto-v4
- branch: article-auto-v4
- inputs: 原卡冻结标准、REVIEWS/local-article-auto-v4-audit.md。原writer/auditor均结束释放；现有diff保留，不重置整个目录。
- deliverables: lib/auto-prepare.js、__tests__/auto-prepare.test.js、README自动准备相关节；必要时lib/article.js提取可复用内存字段校验及__tests__/article.test.js最小回归，不改变原CLI约束。

## acceptance（模型可验）

1. A1–A6逐项关闭：可信root与文章/资源目录绑定，检查后junction替换不读外部正文；保留本地字段/封面校验；公共报告无正文和第三方异常/raw输出/凭据；blocked项可解析id仍参与去重；手工tags遵守allowedTags，不覆盖错误类型。
2. await tagger后、cache hit返ready/unchanged前验证可信root下当前文章+媒体快照仍一致，失败不出可发布prepared、不推进成功缓存。补root/article文件/assets目录替换和realpath EACCES确定性测试，不能用symlink创建失败return充当已覆盖。
3. 严格拒绝注入tagger的数组自有未知字段，限制AI输入长度（明确常量与诊断，超限调用数0）；有坏文章/AI失败时其它独立项继续。不引入外部服务。公共boundary区分taggerInjected/taggerCalls与真实providerConfigured/remoteVerified=false，更新断言和README。
4. prepared article必须兼容现有sync/publish的hash/file/diagnostics契约，原文不改、tags参与同一contentHash，用精确断言证明。

## limits / 检查

唯一writer，不切分支、不合并、不提交推送、不动真实配置/其它模块/用户文件，不读env/token、不网络/AI/Notion。仅读点名卡、审计和相关实现；不接v4-B。外部请求预算0。

单进程一次：NODE_PATH='D:/Coding/Notion_blog-linear-docs-v1/node_modules' node D:/Coding/Notion_blog-linear-docs-v1/node_modules/jest/bin/jest.js scripts/publish-articles/__tests__/auto-prepare.test.js scripts/publish-articles/__tests__/article.test.js --runInBand；目标ESLint与含untracked的diffcheck。局部具体失败准一次针对修正，只重跑失败文件；不全量/build/server/多进程。交付命令次数必须包含首次失败与修正，清理自己起的fixture/patch/锁并明确释放。独立auditor随后定向复验，不把自验当审计。

## blocked_format

缺输入/权限/环境→负责人→恢复点；真实服务未配置不阻塞本mock修复，不绕权限。
