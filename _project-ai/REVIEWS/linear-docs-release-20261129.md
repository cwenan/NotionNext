# Linear Docs 分支提交记录（2026-11-29）

## 授权与目标

- 用户确认此前文章页视觉通过验收，提供公众号「观棋marketing」真实二维码。
- 用户明确将修改后的 `linear-docs` 设为默认主题，并授权提交、推送部署查看。
- 仅限个人 fork `https://github.com/cwenan/NotionNext.git`。不向上游 `notionnext-org/NotionNext` 推送或提 PR。
- 沿用本地 `linear-docs-theme-v1`；用户已允许首次推送远端同名分支。不创建其他分支，不合并或直推 main。
- Git 分支推送只能触发目标项目配置允许的部署；在取得部署状态前不宣称成功或正式域名已切换。

## 提交范围

- `themes/linear-docs/`：主题、导航测试、侧栏公众号卡片。
- `public/images/wechat/guanqi-marketing.jpg`：用户 430×430 原图，40026 字节，SHA256 `c35a970b44898487aa3c2ecefbde2be4a91820895e78fb5e1715344a451b4a91`，与 Downloads 原图一致。
- `themes/theme.js`、`themes/theme-loaders.js`、`themes/theme-loaders.test.js`：保留 SSR 的静态可分析加载清单及选择器回归测试。
- `blog.config.js`：回退默认值从 `claude` 改为 `linear-docs`，保留显式 `NEXT_PUBLIC_THEME` 环境变量覆盖。
- 本次相关任务、基准及审查记录。
- 排除工作区现有 `_project-ai/DELIVERABLES/linear-docs-theme-v0.html` 未提交修改，不带入无关配置、凭据、缓存和 fixture。
- 现有基准 HEAD 为 `9380aa76fd4a32e267ac31c49d22cc79f53eefab`；远端 main 基准 `61ff5d53b793f9da202ec4f9191704f2422c3f03`。两者之间已有两个预览文档提交，推送现有分支会同时包含，非本轮新增代码。

## 实际核验

- 提交前 `git diff --check` 通过。
- `npx --no-install eslint blog.config.js themes/theme.js themes/theme-loaders.js themes/theme-loaders.test.js themes/linear-docs`：0 errors、5 warnings（主题字体、两处 img、两处 Hook 依赖警告）。
- 前轮 `navData.test.js --runInBand` 25/25；加载器选择器测试 5/5。首轮测试因 jsdom 缺 TextEncoder 未运行用例，改用 React Node 服务端入口后通过，不冒称首轮成功。
- 加载器测试覆盖请求布局、同主题 LayoutSlug 优先、fallback、空布局、props 剥离、存在/缺失 LayoutBase 的当前行为；不等于所有主题真实 SSR 通过。
- 正确目录的 auditor 补审运行加载器测试 5/5；撤回页面 fallback 顺序误报及 props 泄漏推测，复现缺 `LayoutBase` 的条件性回退回归 1 条（Medium）。现有主题未确认实际触发；已交 executor 修复并补回归测试，结果另记。
- 独立审计限定共享加载器两文件；OCR 可审 19 文件中目标 2、其余 17 明确不覆盖，测试文件单独完整读取。卡片未另审，沿用定向自验；不把局部审计称为全发布范围覆盖。
- GitHub deployments 公共 API 本轮返回 HTTP 403，部署状态读取暂受限；远端结果不预填成功。

## 尚未结案

- 完整 `corepack yarn build` 前轮超过 120 秒被终止（exit 143），无 BUILD_ID；本轮未重复构建，不记为通过。
- 文章窄屏已知横向溢出（906px/390px）和移动导航/TOC 操作仍待模型核验、修复。此次是提交分支，不据此宣称正式发布验收通过。
- 任意主题 import rejection、未知主题解析、缺 Base 跨主题行为缺少完整端到端持久测试；不能用选择器单测替代。
- 此前审计声称 LayoutSlug/fallback 顺序回归；旧实现本身也是 requested → 同主题 LayoutSlug → 跨主题。已有五行决策表结果一致；以正确工作目录补审结论为准，不按误报修改实现。

## 人验与资源

- 必须人验仅新增卡片视觉位置/尺寸和实际微信扫码目标；不把模型可验证的构建/路由问题交给用户代测。
- 本轮未起本地服务、浏览器空间、计划任务、额外 worktree 或多进程扫描；前轮预览服务与 fixture 已清理。
- 本轮未跑全量测试/构建等重活。分支提交/推送不等于生产切换，不将任务整体移入 done。
