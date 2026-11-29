# Task: SEO 第二批元信息与真实正文摘录

```yaml
id: technical-seo-v2-metadata
type: technical-seo
goal: 修复/tools元信息，并为未填写摘要的公开文章生成真实正文摘录用于SEO。
base: ed1948a1ba08aabf5f181591a71fef300a6be7f8
branch: linear-docs-theme-v1
priority: high
status: review
inputs: SEO_PLAN.md、technical-seo-v2-discovery.md、教程内容写作SOP标题/元描述节
deliverables: components/SEO.js、lib/utils/post.js及必要纯摘要辅助模块、相关定向测试
acceptance: S1-S6（见下）
limits: 不改域名/文章URL/Notion正文/作者摘要/生产配置；不网络调用、不AI、不新依赖
blocked_format: 缺输入/权限或实现失败时写清证据、归属、恢复步骤
```

## 验收

- S1：/tools title明确工具导航+站名、description真实说明占位，无loading/undefined；slug tools，使canonical与og:url自指/tools。locale缺失不抛异常，默认中文标题；不改语言包。
- S2：/tools输出noindex,follow，不进sitemap（现有策略保留），其他路由robots行为保持。占位页暂无工具内容，后续有内容再评估收录，不改全站robots.txt。
- S3：公开、未加锁文章：作者summary为非空字符串优先；空白/缺失时使用实际pageContentText产生summaryText。仅压缩空白与按Unicode字符截取最多160正文字符（可末尾省略号），不AI、不编造、不覆写post.summary。保留有效现有summaryText不覆盖或说明一致策略。
- S4：存在password的文章绝不能从正文生成公开摘录，已有summaryText也不得泄露到SEO；人工summary可以保留。无正文时回退真实站点描述或安全空值，不能输出undefined/null字面量。说明这不等于全面修复既有文章锁的数据保护架构。
- S5：SEO meta/OG/Twitter/JSON-LD description使用同一安全描述选择策略；正文处理不破坏wordcount/readtime/originalityProof/AI既有逻辑；不为取摘要额外请求Notion或AI。
- S6：实际渲染Head子树测试（可mock next/head为容器以观察React输出，不宣称生产SSR），断言/tools canonical/og:url/title/robots；文章人工摘要/summaryText/空白/缺内容/锁文描述一致。纯excerpt辅助覆盖中文、emoji不拆代理对、多行空白、空/非法输入/长文。processPostData通过mock依赖验证摘要生成/锁文不生成，不实调用AI/Algolia/Notion。

## 允许路径与运行约束

仅`components/SEO.js`、`lib/utils/post.js`、新增`lib/utils/postExcerpt.js`（或同类纯函数）、`__tests__/components/SEO.test.js`与新`SEO.render.test.js`、`__tests__/lib/postExcerpt.test.js`、`__tests__/lib/post.test.js`（如已有测试请扩展而不覆盖）。可按实际相关性调整测试命名但回报理由。不改规划文档，不提交/推送，禁止碰用户v0.html与Notion推送调研文件。

定向Jest以上测试文件一次单进程--runInBand，ESLint仅改动实现/测试，git diff --check；首次具体失败允许一次局部针对修正，仍失败停升级。不build/全量/server/HTTP，不多进程。独立auditor使用OCR审查和边界验证，先工具再判必须人看。所有临时资源关闭清理。

## 交付结果

- S1-S6模型验收完成；定向4 suites/25 tests、目标ESLint、diff check通过。
- 独立auditor复跑通过，未确认缺陷；覆盖边界详见 `_project-ai/REVIEWS/technical-seo-v2-metadata-review.md`。
- 代码留在未提交工作区，等待父会话路径核验与集成；未跑全量/build/server/部署验证。
