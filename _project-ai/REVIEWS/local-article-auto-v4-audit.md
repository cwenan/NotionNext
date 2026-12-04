# v4-A 独立审计：暂不验收

基准 HEAD `ff31c9927f52f371a809c8f1f47b2443f4f3b55e`，分支 article-auto-v4；实现未提交。执行者与独立 auditor 均已释放写权/占用。

审计按 open-code-review-delegate 流程。OCR 原始范围 25 文件，1 reviewed / 24 skipped（既有复制基线被明确排除），4%；派工指定实现、测试、README 与任务卡另核，共4/4。指定 Jest 一次单进程18/18通过；ESLint两次通过，diffcheck包含untracked文件单独no-index检查。串行mock探针2次、临时资源清理，无网络/真实AI/Notion/服务。

## 缺陷与证据

- A1 High：scanRoot检查后目录被替换为外部junction，scanArticle只验证文章在新解析目录内，没有绑定可信root。探针 ROOT_RACE 读到outside-id及外部正文。必须重新验证root/目录/文件归属，不能先读外部正文再阻断。
- A2 High：loadArticle产生date/status/cover错误但frontmatter存在时被丢弃；副本只跑markdown/SEO。date:not-a-date、status:nonsense、cover:../outside.jpg组合仍ready。保留所有本地约束，只有缺失/空tags生成入口可精确豁免；生成后复验副本，不能笼统过滤错误。
- A3 High：报告articles[].body.preview含正文；非法tagger输出和异常消息原样拼诊断，可泄露正文/凭据。报告只能输出安全固定诊断/元信息；prepared article作为内部下阶段输入可含正文，但不能序列化到公共报告。README“无正文报告”不符合当前实现。
- A4 High：重复ID检测仅统计scanArticle.kind=ok的项；同ID另一篇assets是普通文件时，被丢掉ID，正常项可ready。凡已可靠解析出的ID均参与重复检查，两篇都阻断。
- A5 Medium：手工tags未传allowedTags，Manual不在['Other']仍ready。不覆盖用户值，但应阻断不允许的标签。
- A6 Medium：坏类型非空tags如字符串Manual被当成空tags，由tagger覆盖；代码路径确认，未另跑探针。应在调用tagger前阻断。

## 补充边界

- 等待tagger时追加正文，仍ready且prepared是旧快照。后续媒体会从磁盘读取，推进前需最终验证同一快照；改变/无法验证则不ready、不推进成功缓存。
- validateTags对带unknownField自有属性的JS数组通过，未满足未知字段拒绝。
- 缺真实race/EACCES/输入上限/AI失败项隔离回归；symlink用例权限不足提前return，不代表关键断言执行。用确定mock故障测试补可执行证据，实际junction实验能执行则记录。
- 独立探针HASH_MATCH=true，已证明生成tags参与prepared hash，原测试仅非空断言不够。
- providerConfigured与modelCalled含义有歧义：注入fake函数不能写成真实AI已配置/调用。保留taggerInjected/taggerCalls等准确命名，真实providerConfigured/remoteVerified仍false。

## 修复与验收

先修并补确定回归，不得接真实服务。原速度型首次修改后已一次针对修正，独立审计仍失败，升级executor-accuracy；允许最小共用纯本地校验提取，但不放宽原CLI约束。具体允许路径和命令见局部重试卡。模型可验，不转人验。仍缺真实AI外传/费用与具体Notion操作授权，与上述实现缺陷分开记录。

## v4-A retry2 独立复验结论（2026-11-30）

- 按 OCR delegation/workspace 对 25/25 reviewable 文件逐项复审，0 skipped，coverage 100%；excluded 17，不计入 reviewable。目标测试与 README 另定向检查。
- 定向 `auto-prepare.test.js` + `article.test.js` 单进程一次：2 suites / 57 tests 全通过。先用原依赖搜索路径运行失败（缺 `next/jest`），改用已有 node_modules 的 `NODE_PATH` 后重跑通过；目标 ESLint 先因缺 `eslint-plugin-react` 失败，调整 `NODE_PATH` 后 exit 0，只有 React 版本探测 warning。diff whitespace 检查无问题。
- 当前卡列项目复验无复现：受信路径/fd读取、防止规范化 hash 掩盖原字节变化、structured cover 与媒体阻断、cache URL、await 后重复 ID、blocked AI 标签脱敏、A2–A6。没有改文件。
- **边界仍保留：**本机权限不足，真实 junction/symlink 场景未确认执行；通过确定性 mock 覆盖，不宣称 OS 级 race 压力证明。测试也未证明任意攻击者原子替换所有文件系统路径都安全。
- 所有本地 mock 条目模型可验，无须转人验。真实 AI 外传/费用、Notion目标库写入、媒体上传和可见发布尚未执行；未来需分别授权，执行后由人核对标签是否合意、Notion对象与网站可见结果。
- 本地代码/mock 验收结论允许推进下一阶段 queue/once，但不表示自动发布产品完成或 live-ready。
