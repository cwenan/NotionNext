# Linear Docs v3 导航与移动体验复核

## 范围与基准

- 工作区 `D:/Coding/Notion_blog-linear-docs-v1`，分支 `linear-docs-theme-v1`，base `85c4fe095018861255f7a8f05adc08aa5630a621`。
- 图标替换为内联微信图标与绿色底；导航 primary 组淡底细框；标签保持分类之后；底部改为单独工具导航；新增 `/tools` 占位页及回链；移动按钮与导航行触控目标增至44px。
- 不纳入用户既有 `linear-docs-theme-v0.html` 改动，不纳入SEO第二批发现任务；不合并 main、不改生产或真实Notion数据。

## 执行与浏览器证据

- Executor定向测试三组39/39；ESLint零错误、3个既有warning（Sidebar img、index hooks），diff check通过。
- Ego TaskSpace41：1440桌面、390手机与320窄屏检查；分享Enter打开/Escape关闭，移动抽屉按钮/遮罩/Escape关闭，工具回链和active状态正确，390/320所测场景overflowX=0。
- 截图保留在 `C:/Users/Always/AppData/Local/Temp/opencode/ld-shots/`，父会话已读desktop-home与mobile-320-article截图。只证明模板数据场景，尚不是用户真实站点内容浏览器验收。截图中Next/主题调试浮层通过临时样式隐藏。
- 本轮启动过127.0.0.1:3123开发服务一次；执行者已停服务、确认端口关闭，space41 finish(keep:[])，临时脚本/日志已删，仅留截图证据。

## 独立审计

- 首轮 auditor `ses_dd8a05263ffe0AoLPhH1s7sy1r`：OCR workspace覆盖11/11源码，另运行指定3个测试文件39/39；ESLint零错误3既有warning、diff check通过。
- 发现1项中等缺陷：非linear-docs主题缺LayoutTools，不能保证占位与回链。未进行额外浏览器/SSR生产核验。
- Executor局部修复只改新`pages/tools/index.js`及新增`__tests__/pages/tools.test.js`：Linear Docs继续DynamicLayout，其他主题通用ToolsFallback。4组42/42通过，补丁两文件ESLint零错误/警告，diff check通过。
- 针对性复审 `ses_dd89a2f14ffeSqqh1B8bYtBXBM` 已读真实当前文件：OCR在全工作区12条中仅选本次路由补丁1条（其余11条明确排除），另读页面测试/占位组件。2组5例通过；5种主题值和3种getStaticProps场景用mock内存探针核验。旧缺陷未复现，无新增确认缺陷。逗号主题/getStaticProps尚未固化回归测试；mock探针不代表真实Notion集成。未跑build/fullsuite/server/HTTP，明确释放。

## 验收分流与未覆盖

- 布局/DOM顺序、键盘/触控/回链与路由为模型可验。视觉是否最终符合用户品味仍须用户判断，不以模型截图检查替代。
- 未跑全量或本地生产build；未核验真实部署SSR/SEO、当前Notion真实导航数据。不得把模板截图中的友情链接/关于我/English称为用户首页/归档/分类的实测。
- 无生产副作用，未花钱、未登录账户、未更改域名。代码暂未提交。
