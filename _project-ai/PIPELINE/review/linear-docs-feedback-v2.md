# Task: Linear Docs 用户反馈修订

```yaml
id: linear-docs-feedback-v2
type: theme-ui-revision
```

## 目标与已冻结范围

依据用户 2026-11-29 提供的三张截图和文字反馈，在个人自用 Linear Docs 主题中做小范围信息架构和文章表现修订。只改主题组件/样式、为主题隔离微信分享所需的最小 ShareButtons API 扩展、必要测试与本任务记录；保留共享路由、SEO、用户实际内容、已验收基础视觉与公众号二维码。

- 侧栏不展示文章列表。删除“最新发布/Latest”文章分组和其文章链接；一级“标签”入口不重复显示，实际标签清单作为标签分组的二级项，保留可点击的标签分组父链接 `/tag`。
- 引用块借鉴截图：柔和浅灰背景、细微圆角、左侧中性边线、适当内边距和段落节奏；不改变 Notion 内容语义。
- 保留侧栏公众号关注二维码；文章底部分享区在 Linear Docs 中只提供微信分享（扫码分享当前文章）。不显示其他渠道。不要改全局其他主题默认分享配置。
- 首页与归档要有可见且语义合适的区别：首页强调文章标题/摘要的编辑式浏览层级；归档按真实年月和日期呈现紧凑时间索引。只使用真实数据，不生成摘要/日期/特色内容。保持现有 URL、分页和文章顺序。
- 不扩展到整个设计系统重做，不修改默认主题、不部署到生产、不推上游、不创建新分支；后续沿现有个人 fork 分支预览交付。

## 验收分流

- 模型可验：侧栏没有文章项；标签只出现在二级标签列表；分享组件仅出现微信入口并可键盘访问；引用块样式对应截图；首页/归档 DOM class 与内容层级明显不同；日期缺失时归档布局不破裂；路线、分页、摘要来源保持现状；定向 Jest/ESLint、差异检查通过。
- 必须人验（判断）：线上预览的引用块观感、首页/归档区分度与实际扫码分享体验。缺的是视觉与实际微信使用体验判断；不缺动作授权，用户明确提出该变更。

## 技术触达

`themes/linear-docs/components/{Sidebar.js,navData.js,navData.test.js,PostList.js,ArticleDetail.js}`、`themes/linear-docs/index.js`、`themes/linear-docs/style.js`、`components/ShareButtons.js`（仅增加可选 services 覆盖参数，默认行为保持原样）。

执行不得改动其它主题、生产配置、依赖清单和用户既有未提交 HTML。只运行点名的相关 Jest 文件，一次一个进程；不跑全量测试/build/server，不使用真实账号、外部服务或新依赖，不提交/推送。实现后释放写权。
## Result

```yaml
status: review
task_id: linear-docs-feedback-v2
blocked: none
delivered:
  - themes/linear-docs/components/navData.js   # no Latest group; /tag only as Tags-group parent; footer /tag removed
  - themes/linear-docs/components/Sidebar.js   # stop passing latestPosts into the rail
  - themes/linear-docs/index.js                # archive year → month → date/title index; no sidebar latest data
  - themes/linear-docs/components/PostList.js  # variant='archive' compact rows + buildArchiveSections/archivePostDate helpers
  - themes/linear-docs/components/ArticleDetail.js # WeChat-only share via ShareButtons services={['wechat']}
  - themes/linear-docs/style.js                # quote panel, archive index, share row styles
  - components/ShareButtons.js                 # optional `services` prop; default POSTS_SHARE_SERVICES unchanged
  - themes/linear-docs/components/PostList.test.js
  - components/ShareButtons.test.js
  - themes/linear-docs/components/navData.test.js
verification:
  - 'node node_modules/jest/bin/jest.js themes/linear-docs/components/navData.test.js --runInBand → 24/24'
  - 'node node_modules/jest/bin/jest.js themes/linear-docs/components/PostList.test.js --runInBand → 5/5'
  - 'node node_modules/jest/bin/jest.js components/ShareButtons.test.js --runInBand → 2/2'
  - 'ESLint on the 10 changed files → 0 errors, 3 pre-existing warnings'
  - '独立审计发现微信仅 hover，键盘不可用 1 条（Medium）；执行者补 focus/blur/click/Enter/Space/Escape 与唯一 aria-controls。'
  - '修复后 node node_modules/jest/bin/jest.js components/ShareButtons.test.js themes/linear-docs/components/navData.test.js themes/linear-docs/components/PostList.test.js --runInBand → 3 suites / 34 tests passed。'
  - '准度代理复修 hover/focus 状态冲突后，ShareButtons.test.js 11/11，定向 ESLint 0 errors/0 warnings。'
  - '最终串行 node node_modules/jest/bin/jest.js components/ShareButtons.test.js themes/linear-docs/components/navData.test.js themes/linear-docs/components/PostList.test.js --runInBand → 3 suites / 40 tests passed。'
  - '改动文件 ESLint → 0 errors / 3 warnings（Sidebar 原有 img、index 两个 Hook dependency warning）；git diff --check 通过。'
  - 'Ego TaskSpace 37/39：真实公开文章/归档本地 fixture；归档14篇、真实年月组、文章底部单一微信入口、390px无横向溢出。Tab从body第8次抵达wechat按钮，aria-expanded=true；Escape/Space由测试验证。'
  - 'Ego与3108本地预览、Temp缓存均已关闭清理；观察到的既有外部请求含Google Fonts/Notion图/CDN/Busuanzi/Vercel scripts；可能产生一次本地预览PV，未修改生产数据。独立审计覆盖受审源码8/8+指定测试，OCR排除项与单测限制见REVIEWS。'
notes: >
  No local QR dependency exists (no qrcode package/lock entry), so article
  sharing reuses the site's existing ShareButtons WeChat popover. Its QrCode
  still lazy-loads qrcodejs from cdnjs.cloudflare.com on hover; no dependency
  or CDN localization was added. Human checks left: blockquote feel, home vs
  archive visual distinction, and real WeChat scan experience.
```
