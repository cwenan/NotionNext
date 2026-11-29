# SEO 与本地文章发布落地批次

## 当前真实状态

基准 `ed1948a1ba08aabf5f181591a71fef300a6be7f8`，分支 `linear-docs-theme-v1`，不切生产。第一批SEO已交付（85c4fe09）；导航/手机端v3已交付（ed1948a1），真实内容/部署后浏览器仍有覆盖缺口。

## 用户追加要求

用户要求自动更新工具内置SEO考虑，并可以做成工具。publisher验收P10-P12已更新：离线SEO检查/诊断、文章预览最终URL/元信息、完整CLI流程；默认不AI改文、不做关键词密度/排名分数；命令先检查、预览、Notion草稿、显式发布。安全CLI优先，未授权真实写入仍不执行。

## 执行队列（串行写入同一工作区）

1. **SEO 第二批 metadata**：已于`1fc47ae14b23fe094a3f2ec41e0a7e7e6a07e55e`提交（尚未推送）。定向4 suites/25 tests、ESLint、diff check通过；独立OCR审计覆盖实现源码3/3（测试文件OCR排除后读diff），25 tests复跑通过，无确认缺陷；明确未覆盖真实部署/普通路由/组合emoji grapheme/blockMap整体安全。
2. **SEO 第三批发现链路**：实现完成待提交；改动限本批允许路径。定向3 suites/16 tests通过，ESLint 0 errors、2既有Hook warnings，diff check通过；独立OCR审查3个源码文件并复跑16测试，无复现缺陷。未覆盖Head实际canonical、81项归档排序/date/href、build/生产响应。
3. **本地Notion发布器**：executor `ses_dd87dc5c6ffeKWlAlHVhHG2HzM` 已明确暂停，无写入。SEO阶段完成并释放写权后恢复。先offline check/dry-run与mock同步，真实库写入/发布仍需目标库与权限授权。

所有测试单进程串行，不并发重活；全量由父会话在最终集成前统一一次。任务基准SHA笔误已修：以实际HEAD的完整ed1948a1 SHA为准。已纠正两执行者同worktree并发写的调度尝试，publisher回复未写任何文件。

## 下一次交付不可遗漏

- base..HEAD全部路径/提交及staged/unstaged/untracked核验。
- 定向测试、独立审计缺陷数与未覆盖、全量/构建是否实际运行。
- 临时服务/空间/目录开关报账。
- 不将mock客户端或本地测试称真实Notion写入成功。
