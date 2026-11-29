# Linear Docs 反馈修订核验（进行中）

## 范围与基准

- 分支 `linear-docs-theme-v1`，基准 `425c7c18094ea339572d767699afece4b374f0bb`。
- 不动用户既有 `_project-ai/DELIVERABLES/linear-docs-theme-v0.html` 未提交修改。
- 依据三张用户截图：移除侧栏文章列表；标签只留分组父级和二级实际标签；引用块浅色面板；文章底部仅微信；首页摘要列表、归档时间索引。
- 参考 Smashing Magazine 的归档设计说明：清晰标识、按日期/分类组织、避免全文/长摘要挤占快速查找。来源 https://smashingmagazine.com/2010/05/website-archives-best-practices-and-showcase/ 。保留既有灰阶/字体/布局，不引入其它品牌素材。

## 检查证据

- **定向测试**：`node node_modules/jest/bin/jest.js components/ShareButtons.test.js themes/linear-docs/components/navData.test.js themes/linear-docs/components/PostList.test.js --runInBand` → 3 suites / 40 tests passed，单进程串行。
- **ESLint**：本轮最终命令检查 ShareButtons.js/test、ArticleDetail、PostList.js、Sidebar、navData.js/test、index、style，共 9 个文件 → 0 errors / 3 warnings（Sidebar 原有 img 与 index 两个 Hook dependency warnings）；PostList.test.js 由执行者初次定向 ESLint 检查。`git diff --check` 通过。
- **独立审计**：OCR workspace preview 审查 8 个 reviewable 源文件，测试因规则排除但指定读取；ShareButtons 修复另经 auditor 重跑 11/11。审计发现的 hover/focus 混合事件问题由 executor-accuracy 修复并新增覆盖；未发现可复现实现缺陷。已知 OCR 范围排除测试等不代表所有文件全量代码覆盖。

- 浏览器验收：Ego TaskSpace 37，使用公开归档/文章真实内容写入项目外隔离缓存，本地 `localhost:3108`；`/archive` 与 `/article/which-is-more-important-marketing-or-technology` 返回 200。文章与归档在 906px/390px 均无横向溢出，页面最大 scrollWidth 等于 clientWidth；归档 2026-11/2026-08 两月共列 14 篇，紧凑日期+标题、无摘要；首页为真实摘要式列表。侧栏只有首页/归档/分类主导航，标签为分组父链接及二级实际标签，无 Latest 文章组；文章底部只一个 `wechat` 分享按钮，侧栏二维码仍在。
- 截图查看引用块呈浅灰圆角内边距面板，视觉接近用户图 2；这只是模型可验对照，不替代用户最终品味判断。Ego 实际点击微信按钮展开 qrcodejs 生成的当前文章分享二维码；该旧实现悬停时向 cdnjs 请求 QR 脚本。二维码扫码目标是否正确仍待用户确认。
- 首次 Ego 使用 `page.focus()` 重复聚焦已经有焦点的 wechat 按钮，focus 不会再次派发，因此 `aria-expanded` 保持 false；这不是有效的 Tab 路径验收。之后在新预览 TaskSpace 39 从 body 开始连续按 Tab，第 8 次落到文章底部 `wechat` 按钮，真实 activeElement 匹配且 `aria-expanded=true`，确认 Tab 聚焦会显示二维码；Escape 后 Space 的状态路径由 11 项 ShareButtons 测试覆盖。
- 实际服务由 executor PID 87032，Ego TaskSpace 37 均已关闭；PowerShell Stop-Process 后 3108 无监听，外部缓存目录已不存在。审计代理另有 Ego TaskSpace 38，已 finish(keep:[])。验收期间浏览器观察到站点原有外部请求：Google Fonts、Notion image/CDN、Busuanzi、Vercel scripts、cdnjs；不代表新代码新增这些调用。Busuanzi 可能记下一次本地预览 PV，非真实生产数据变更。

- executor 初次：导航 24/24、PostList 5/5、ShareButtons 2/2；定向 ESLint 0 errors、3 warnings。
- planner 检查 `git diff --check` 通过；实际 `pages/archive/index.js:47-58` 生成 yyyy-MM 键，与新分组入口一致。
- auditor 第一次按 OCR 工作区审查 8/8 可审实现；3 个测试文件独立读取。其 `yarn` 命令缺失，未执行测试，不计通过。
- 审出 1 条 Medium：微信仅 hover，键盘不可达。executor 补 focus/blur/click/Enter/Space/Escape 与 aria 属性，三测试 suite 34/34，相关 ESLint 0 errors。
- auditor 复验 ShareButtons：5/5 测试通过，但实际 handler 探针复现 Focus → MouseEnter → MouseLeave 后关闭，焦点仍在。executor-accuracy 改用 hover/focus 双状态引用，按钮仅在两者皆无时关闭；Enter/Space 幂等打开、Escape 关闭并允许重开，useId 隔离 aria-controls，services override 去重。其定向测试 11/11、ESLint 0/0；auditor 按 OCR workspace preview 检查了 ShareButtons 实现，目标源码纳入、测试文件因 default_path 排除但已独立读取；同一测试单进程独立重跑 11/11。未发现可复现问题；未另做独立探针。
- 最终修复和独立复验已完成；Ego 已验证真实 Tab 进入微信按钮时展开。当前模型验收针对本轮列明场景通过，任务保持 review 等待部署后的视觉/实际微信判断，不将完整构建、全站或所有历史问题顺带结案。

## 覆盖和待办

- 旧微信扫码组件仍使用站点既有 cdnjs qrcodejs 懒加载；本轮未加依赖，不能把复用现有请求写成无外部请求。测试 mock QR 未实际扫码。
- 归档仍逐月使用原 limitPosts；大样本完整性、异常日期和真实窄屏需进一步检查，不能仅单测称页面全通过。
- 首页保留真实摘要与元数据，归档紧凑日期/标题；未虚构内容。
- 不改 SEO 实现；用户已授权 UI 之后进入 SEO 阶段，现仅只读定位。
- 必须人验仅引用块观感、两页区分度及真实微信使用体验；机器可验事项不转给人。

## 资源

- 两轮单实例预览串行运行，未并发：首轮 PID 87032 使用 Temp/opencode/linear-docs-v2-preview，复测 PID 68112/58504 使用 linear-docs-v2-focus-preview。均已按PID停止，3108无监听，两目录均已删除。Ego TaskSpace 37、38、39 已 finish(keep:[])；只保留截图证据，不保留运行实例。
- 本轮未跑全量测试/构建/并行扫描。所有定向 Jest 单进程串行。
