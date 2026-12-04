# v4-C1 恢复未跟踪 metadata 模块并修审计反例

- id: local-article-auto-v4-c-metadata-recovery
- type: development
- priority: current
- inputs: writer释放；head/base `ff31c9927f52f371a809c8f1f47b2443f4f3b55e`，branch `article-auto-v4`。此前 module `scripts/publish-articles/lib/auto-metadata.js` 是未跟踪文件，executor误清空；不能git restore。当前目录其他 publisher 代码仍在，auto-prepare引用 `resolveMetadata/buildSummaryFromBody`，相关测试仍在。最近OCR完整审计证据来自 28/28 文件、2 suites/66通过，并以下最小反例。
- goal: 从剩余调用者/测试重建被删除的 metadata module，然后修复审计确认的摘要字段校验、slug 冲突及缓存伪造复用风险；C1通过后仍不表示C2写入门已做。
- deliverables: 仅 `scripts/publish-articles/lib/auto-metadata.js`、`lib/auto-prepare.js`、`__tests__/auto-prepare.test.js`、`__tests__/queue-v4.test.js`、README相关小节。不得改 auto-runner、sync/state/journal/普通CLI与其他文件。

## 已复现问题

1. `summary:['bad']` 两轮能 `ready/stable-and-valid`；手填摘要+空正文也ready。
2. `buildSummaryFromBody('https://example.invalid/path')` 输出 URL；行内代码 `\`INLINE_ONLY\`` 输出 `INLINEONLY`；括号 URL 图片 `![image](https://example.invalid/a(b).png)` 残留 `.png)`。
3. 新稿生成slug与同 root 另一篇手填slug相同，两篇均ready（磁盘冲突索引忽略准备后的slug）。
4. 现存 ready cache 同时篡改 `prepared.frontmatter.summary` 和 `copyContentHash` 为相同伪值，可仍unchanged。C1内修缓存模型校验，但已发布retry导致旧slug sync noop后publisher报published属于C2 scope，报告未解决，不改runner。
5. 历史手填缓存缺新增来源/hash被`metadata-changed`阻断（合理只可安全兼容旧手填副本；历史生成值不能证实的需复核）。

## 冻结验收（模型可验）

A. 重建模块按测试/API契约 exports `SLUG_ALGORITHM,SUMMARY_ALGORITHM,SUMMARY_MAX_CODE_POINTS,SLUG_MAX_LENGTH,buildSlugFromId,buildSummaryFromBody,truncateCodePoints,resolveMetadata`；slug稳定ID、中文回退、safe regex、≤60码点；slug确定性不依赖外部。摘要跳过ATX标题、围栏代码、行内代码、图片、裸URL；链接留锚文本，括号链接安全；只结构输入返回null，正文段落保留，emoji码点截断。变算法升版本。
B. resolveMetadata仅生成missing/empty；非字符串summary/slug原样给校验器并阻断；空正文不能因有手填summary绕开文章正文校验；有效人工值逐字保留，摘要诊断不包含输入正文。
C. 重建的缺失字段参与校验/preview/hash/sync，不能写磁盘。有效slug冲突使用准备后slug参与同一目录初扫和tagger期间最终复扫；发生冲突时所有相关项阻断且不留ready cache，其他独立项允许ready。至少覆盖自动slug撞人工slug、await期间产生新冲突。
D. ready cache 命中必须从当前经snapshot校验的scan + validated tags + 当前metadata独立重建 expected copy；检查 `copyContentHash` 和缓存prepared投影的slug/summary/sources/algorithm/hash。两字段同步伪造后不得unchanged，不能调用tagger；blocked重试也复用同一校验。历史人工slug/summary缓存无新来源字段时可兼容并不改URL，但要求已有副本绑定哈希可验证；不能证明的历史生成值→changed-needs-review。
E. json round-trip cache、稳定两轮、完整fake `runOnce`确认Notion收到真实正文摘要与正确slug；重跑0 mutation，公开JSON无正文/摘要原文。C2已发布文章重试风险只列阻塞，不在此卡处理。

## limits/checks

唯一writer worktree `D:/Coding/Notion_blog-article-auto-v4`，不动其他用户差异、不切分支/commit/push。仅fake fixtures，无真实稿件/配置/凭据、AI、Notion、HTTP、发布。执行单进程 Jest 两目标 suite一次（`NODE_PATH=D:/Coding/Notion_blog-linear-docs-v1/node_modules`、本地Jest `--runInBand --reporters=default`），目标ESLint、untracked whitespace；缺乏某证据如实报告。无全量/build。临时资源清理且明确writer release。之前writer启动的文件find命令未确认停止；不要扩大扫描，遇到资源实际阻塞才报告。

blocked格式：失败反例/命令输出 / 责任与缺条件 / 恢复点。