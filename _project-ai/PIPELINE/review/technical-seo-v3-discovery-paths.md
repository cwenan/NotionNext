# Task: SEO 第三批站内发现与分页

```yaml
id: technical-seo-v3-discovery-paths
type: technical-seo
goal: 消除归档静默截断、分类/标签分页错误canonical与首页分页导航缺失。
base: 1fc47ae14b23fe094a3f2ec41e0a7e7e6a07e55e
branch: linear-docs-theme-v1
priority: high
status: review
inputs: searcher只读证据、SEO_PLAN.md、已完成第二批元信息实现
deliverables: themes/linear-docs/index.js、pages/page/[page].js、components/SEO.js及对应定向测试
acceptance: D1-D5（模型可验）
limits: 不更改文章URL/域名/Notion正文，不加真实数据，不改生产；不改其他主题或索引收录策略。
blocked_format: 缺输入/依赖、失败命令和恢复责任人
```

## 定位事实

- Linear Docs LayoutArchive每月调用limitPosts，默认40，归档无分页/展开；pages/archive给完整数据，主题把>40剩余文章隐藏。
- 分类与标签page/[page]的getSEOMeta丢页码，canonical/og:url都回第一页；title不能区分页码。
- pages/page/[page].js只设置page，不传postCount；LayoutPostList按postCount计算分页总数，默认为0导致无Pagination。

## 验收

- D1：归档月内41/81等数量文章完整渲染，无静默截断，保留原分组顺序、日期标题和真实href；首页/搜索等list limit行为不顺带变更。
- D2：分类/标签第2/3等有效分页meta.slug必须含/page/N，title标识当前页；canonical/og:url self一致；第1页优先规范为已存在的分类/标签根路由（与Pagination.pageHref一致）；不得改标签/分类正文路由编码约定。
- D3：首页分页getStaticProps在slice前保存该页面数据对应的总postCount，传page正确值。第二页能生成前后/页码导航。保持原始数据分页/静态导出策略及其他props。
- D4：异常/缺失页码安全处理，不能构造/page/undefined、NaN或抛locale异常。测试中文标签、分类、有效page字符串；必要时Head渲染复验第2页canonical/OG/title。
- D5：归档完整性/分页props/SEOmeta定向Jest单进程及目标ESLint/diff check通过；不改第二批锁文摘录和tools元数据行为。

## 允许路径/验证

允许上列3源码；必要themes/linear-docs/components/pageUtils.js或纯辅助；新增/扩展`themes/linear-docs/components/PostList.test.js`、`__tests__/components/SEO.test.js`、`__tests__/components/SEO.render.test.js`、`__tests__/pages/page.test.js`及小规模主题layout测试。只跑这些定向test，一次一个进程--runInBand，不build/全量/server/HTTP；全量由父会话统一跑。

独立auditor按OCR流程检查日期顺序/边界页码/编码/被截断项href及props，先工具后判人验；无本批必须人验业务选择。执行者不改卡片/需求/规划、不commit/push、不碰用户v0.html。

## 交付结果

- D1-D5定向验收完成；3 suites/16 tests、目标ESLint（0 errors，2既有Hook warnings）、diff check通过。
- 独立审计无可复现缺陷；覆盖边界详见 `_project-ai/REVIEWS/technical-seo-v3-discovery-paths-review.md`。
- 当前代码未提交，待父会话核路径并集成。
