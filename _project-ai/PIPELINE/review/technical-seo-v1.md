# Task: 技术 SEO 第一批一致性修复

```yaml
id: technical-seo-v1
type: technical-seo
goal: 修复已证实的索引指令、sitemap日期/收录范围、文章JSON-LD及robots配置一致性问题。
base: af55a093ae12156b9d0dc6e0005688ac4279e5a1
branch: linear-docs-theme-v1
priority: high
status: review
inputs: 线上只读诊断、现有SEO/sitemap/robots代码
deliverables: components/SEO.js、lib/sitemap-utils.js、lib/utils生成器、pages/sitemap.xml.js及5个测试文件
acceptance: M1-M7（见下文）
limits: 仅个人fork现有分支，不改生产/正文/域名
blocked_format: 缺失输入或权限、归属、恢复步骤
```

## 授权与限制

用户授权本轮 UI 完成后优化 SEO。UI 已于 `af55a093` 推个人 fork 分支；只继续该分支，不向上游提 PR，不合并/直推 main，不改变主域名和文章 slug，不改正文、关键词、封面或排名承诺；不登录 Search Console、不真实提交索引、不新增外部服务/依赖。不触碰用户既有预览 HTML 未提交修改。

## 证据与不采纳项

公开 `https://www.billow.icu` 五条响应均 200：首页/归档/一篇文章/robots/sitemap。旧 claude 部署的归档缺 SSR head，而新 Linear Docs 本地已见标题，须在分支部署确认，不以旧响应判新代码损坏；不为此静态硬编码归档或给 _document 填标题。线上 canonical/robots/sitemap 都用 www，保留事实，不切换域名。

sitemap 20条包含14篇文章及 /search、/rss/feed.xml；文章 lastmod 用发布日期，和修改日期不同；静态列表每天自动 lastmod。静态导出生成器不过滤发布状态。JSON-LD headline 含站名，空分类输出空字段。

## 验收（均模型可验）

- M1：/search及其关键字/分页路由、/404 输出 noindex,follow；普通首页、文章、归档/标签/分类仍可索引。不得 robots Disallow 搜索导致爬虫看不到 noindex。页面索引行为变化由用户SEO优化范围授权覆盖；不扩展到其它路由。
- M2：动态 sitemap 不收录 search/RSS（RSS保留原路由/订阅功能），只含现有四个静态发现页面与已发布的站内 Post/Page，草稿/隐藏/Menu/SubMenu/外链/锚点排除；保持多语言/subpath/去重兼容。
- M3：动态与静态 sitemap 使用同一收录/日期策略：有效修改日期优先，缺失/无效修改日期时退回真实发布日期，无有效日期就省略 lastmod；静态页不再写构建当天。不得把null变1970，不改现有通用日期函数默认行为影响其它调用者。
- M4：保留静态导出兼容，不直接删除静态生成器；统一字段生成或明确两套实现回归测试。XML合法转义、不混入未发布链接。不改build机制/next.config。
- M5：BlogPosting headline 使用原文章标题（网页title保留站名）；无分类不输出空 articleSection；有分类保留真实值。其它结构化数据/时间/作者行为保持；meta输入老调用兼容。
- M6：robots 地址使用与SEO/sitemap同样的 siteConfig('LINK', fallback, NOTION_CONFIG) 和地址归一化，保留允许抓取策略，不改真实配置/域名。
- M7：相关Jest单进程串行、目标ESLint与diff check通过；覆盖缺失/空/非法日期、发布状态、站外/无slug、缺locale/普通路由。不得把没跑的全量/build记通过。

## 路径

允许 `components/SEO.js`、`pages/sitemap.xml.js`、`lib/utils/{sitemap.xml,robots.txt}.js`、必要主题无关纯SEO辅助模块及其定向测试；已有 `lib/sitemap-utils.js` 只做兼容扩展。`pages/index.js` 如无必要不改；保持RSS/静态导出。测试定位由父会话提供。执行模型不得改验收卡和规划文档，不提交/推送。

## 检查与审计

执行只跑父会话点名的相关测试文件（不全量/构建/服务），一次一个进程，不多进程扫仓。外部请求预算0，已由父会话/诊断代理收集公开证据。独立 auditor 按OCR流程复核并实际跑边界测试。无本批必须人验条目；主域名、封面和Search Console若涉及后续变更再问，不将机器可验推给用户。

## 交付结果

- M1–M7 模型验收完成；独立审计首轮1项去重缺口已修，新会话对当前哈希复验无新增确认缺陷。
- 最终49/49定向测试、10文件ESLint零错误/警告、diff check通过；详情见 `_project-ai/REVIEWS/technical-seo-v1-review.md`。
- 代码待提交个人fork分支；状态保留review，因为部署响应尚未验证，不将旧UI预览成功当作SEO部署通过。
- 本批无必须人验项；全量/本地生产build未跑。未创建遗留实例或临时目录，不改生产、正文、Notion、账号或域名。
