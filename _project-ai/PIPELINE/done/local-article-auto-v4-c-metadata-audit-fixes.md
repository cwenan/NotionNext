# v4-C1：独立审计反例修复

- id: local-article-auto-v4-c-metadata-audit-fixes
- type: development
- priority: current
- goal: 修复 C1 准备阶段的字段校验、摘录、有效 slug 冲突和缓存一致性；保持已有正文、链接以及离线约束。
- inputs: `local-article-auto-v4-c-metadata.md` 冻结验收、`local-article-auto-v4-c-metadata-retry2.md` 标题语义；审计 28/28、目标 2 suites / 66 tests 通过，但以下反例未覆盖。目标 D:/Coding/Notion_blog-article-auto-v4，article-auto-v4，base/HEAD ff31c9927f52f371a809c8f1f47b2443f4f3b55e。发布器在未跟踪目录中，保留先前代码；每次 shell 指定实际工作目录。当前无其他 writer。
- deliverables: 只允许 `scripts/publish-articles/lib/auto-metadata.js`、`lib/auto-prepare.js`、`__tests__/auto-prepare.test.js`、`__tests__/queue-v4.test.js`、`README.md` 的相关小节；不改普通 CLI 校验、runner、state、journal、网络适配器或博客。已登记稿自动重跑问题由 C2 卡串行处理，不能标作已修。

## 冻结验收（模型可验）

1. 准备阶段以实际输入防止无效值：`summary: ['bad']` 不得 ready；有手填摘要的空/纯空白正文也不能 ready。缺失、空值仍补；合法手填字符串逐字保留；不把合法含图/代码文章在已具备摘要时一概禁止。保留原始文件、正文和既有 check/preview 行为；诊断固定、不带未校验值。
2. 摘录取首段可读 Markdown 文本，跳过标题、围栏代码、行内代码、图片及裸 URL；链接只留锚文本。回归至少覆盖 `https://example.invalid/path`、单独行内代码以及 `![image](https://example.invalid/a(b).png)` 都返回 null、这些结构后面的真实文字仍可摘录、不同围栏长度以及 Unicode 截断。优先复用本工具已有 Markdown 结构能力，确认其支持范围，不承诺完整 CommonMark。算法语义变化须更新版本，结果不混用。
3. 对同一待发布目录，将当前有效 slug（手填和将生成值）放入同一冲突收集及复扫；生成稿和手填稿发生冲突时，不产出任何相关 prepared/cache 成功项，不能仅由 sync 顺序决定哪篇先写入。测试生成值与手填值相同、且 tagger await 时另篇改变为冲突值；其他独立稿仍可准备，不删除可证明属于已登记历史稿的有效缓存来让它重新发布。与远端全库碰撞不在此卡。
4. 正常缓存命中和 blocked 重准备共用同一校验：从当前核验过的同一快照与验证过的 tags 重建有效副本，检查记录的 copyContentHash、缓存投影中已有的 slug/summary、来源和算法/摘要 hash（适用时），不能只比较可同时改写的缓存字段；冲突→复核而非就绪，不能发送新的 tagger 请求。用合法缓存对照和本地 JSON round trip，测同时改缓存摘要与副本 hash 的反例，及同快照自动重试不重复 tags、输出与 hash 不变。历史手填值缓存缺少新增来源/hash 时仍可按原副本绑定校验，不改 URL；对不能证明一致的历史生成缓存停在复核，不自动迁移。内部持久化摘要政策文档与实现一致；公开 JSON 不含正文或摘录。
5. 共享 fake 继续验证完整发布请求中的字段（绝非真实发布），再跑 0 重复 mutation；以上反例写为定点回归。实际用户对真实文章摘要质量的判断留到授权后，本轮不做人验。

## 验证与限制

仅离线临时 fixture/mock。一次单进程 Jest `auto-prepare.test.js queue-v4.test.js`，依赖目录 `D:/Coding/Notion_blog-linear-docs-v1/node_modules`，设置 NODE_PATH，直调已有 Jest、`--runInBand --reporters=default`。目标 ESLint 与含未跟踪文件 whitespace；不跑全量/build/多进程，不联网、安装依赖、读取真实稿或凭据、连接账户、提交/推送、切分支。清理自建 fixture，明确释放 writer。随后独立 OCR 有针对性复验（先跑工具）。

## 阻塞记录格式

反例与精确输出 / 根因与待补条件 / 最小恢复点。先前速度实现及修复已两次进入失败路径；已有准度修复只处理 ATX 标题，未修上述反例。此次不重复改测试期望或只堆正则跳过标题。
