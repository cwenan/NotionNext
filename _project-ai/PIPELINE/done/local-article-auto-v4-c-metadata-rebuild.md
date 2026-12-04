# v4-C1 模块重建（隔离单元）

- id: local-article-auto-v4-c-metadata-rebuild
- type: development
- priority: current
- base: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
- inputs: 被清空的 untracked `scripts/publish-articles/lib/auto-metadata.js`，调用者 `auto-prepare.js` 与 `__tests__/auto-prepare.test.js`/`queue-v4.test.js`。之前寻找只读确认仅目标文件同名，禁止继续搜索全盘。
- goal: 先原样恢复能让现有测试通过的纯函数模块；暂不处理审计新发现的其它反例。
- deliverables: 只写 `scripts/publish-articles/lib/auto-metadata.js`；不能覆盖/清空任何其它文件，不修改tests/auto-prepare/runner/README。

## exports 契约

必须 exports：`SLUG_ALGORITHM`, `SUMMARY_ALGORITHM`, `SUMMARY_MAX_CODE_POINTS`, `SLUG_MAX_LENGTH`, `buildSlugFromId`, `buildSummaryFromBody`, `truncateCodePoints`, `resolveMetadata`。依赖当前 `seo.js` 的 `SLUG_SAFE_RE`，由 auto-prepare 传 `hashText`。
- slug：稳定同ID同输出，ID摘要后缀8 hex；纯中文title退化为 `post-<8hex>`；safe regexp；最长60。
- summary：算法名 `text-excerpt-v2`；跳 ATX 标题、fence code、行内代码、图片、裸URL，仅留链接锚文本；无可用文本null；最多120 Unicode码点含省略号；确定性。
- resolveMetadata：只 missing/empty 时生成；非空手填值逐字原样保留，错误类型不转换。返回`slug,slugSource,summary,summarySource,algorithm,summaryHash,diagnostics`。diagnostic不得含文章正文。

## 验收与工具

1. 仅以限制范围写入并立即读取确认文件非空，node `-e` require模块检查所有export函数存在，验证 slug 和摘要基础输出。
2. 跑 `auto-prepare.test.js` 一次单进程，注意这里无 `node_modules/.bin/jest`，用 `NODE_PATH='D:/Coding/Notion_blog-linear-docs-v1/node_modules' node 'D:/Coding/Notion_blog-linear-docs-v1/node_modules/jest/bin/jest.js' ... --runInBand --reporters=default`。
3. 目标 ESLint同理直接 `node .../eslint/bin/eslint.js`。空白检查不修改索引：`git diff --no-index --check /dev/null scripts/.../auto-metadata.js` 检查输出中不得出现 whitespace error；exit 1仅因文件不同可说明。
4. 失败不要大改其它文件；提供实际命令与错误。无论成功失败都明确写入释放。

## limits

worktree D:/Coding/Notion_blog-article-auto-v4，branch `article-auto-v4`，不切分支、commit/push。只mock/fixtures，不联网/env/token/真实AI/Notion/真实文章/发布。唯一writer。清理临时服务/fixture。