# 单篇 Notion 写入 retry 独立审计

基准：`_project-ai/PIPELINE/review/local-article-assistant-notion-write-retry.md`，H1/H2/H3/M1 验收及其零网络、零真实写入约束；工作区 HEAD `ff31c9927f52f371a809c8f1f47b2443f4f3b55e`。本报告只审计被派工指定的三个实现文件，并按要求将已排除的测试文件排除在 OCR coverage 之外。

## OCR 流程与 coverage

- 使用 `open-code-review-delegate`，workspace 模式。首次 `ocr delegate preview --format json --background-file ...` 因背景文件 8,757 字符超过 OCR 的 8,000 字符限制失败；按 skill 要求改用保留验收重点的短背景，再执行 `ocr delegate preview --format json --background '...'` 成功。Preview：138 个工作区变更文件，56 个 reviewable、82 个 excluded。
- `ocr delegate rule --format json lib/article-assistant/notion-write.js scripts/publish-articles/lib/notion-adapter.js scripts/publish-articles/lib/markdown.js` 成功；三个目标文件均取得同一规则组并逐个审查。
- OCR coverage：目标实现文件 3/3 reviewed；相对于 OCR 的 56 个 reviewable 文件为 3/56（5.36%）。其余 53 个 reviewable 文件因不属于本次明确派工范围而跳过；82 个 OCR excluded 文件按 OCR 自身 exclusion 规则不计入 reviewable coverage。
- 两个目标测试文件被 OCR 以 `default_path` 排除，**不计入上述 coverage**。按派工要求作为上下文手动读取：`__tests__/lib/article-assistant-notion-write.test.js` 与 `scripts/publish-articles/__tests__/markdown.test.js`。
- 三个实现文件在工作区均为 untracked/new；按 OCR workspace 指引直接通读新文件全文，而非对不存在于 HEAD 的文件伪造 diff。`git --no-pager status --short -- <3 implementation + 2 tests>` 显示这五个路径均为 `??`；`git --no-pager rev-parse --short HEAD` 输出 `ff31c992`。本次没有改实现/测试。

## 缺陷与覆盖情况

### H1 — 有值但未映射字段静默丢失

**结论：未发现该缺陷仍可触发。** `lib/article-assistant/notion-write.js:225-236` 先校验必填 title，再遍历 `Object.keys(fields)`；空值跳过，非空值若 `mapping[key]` 不是非空字符串则返回 `unmapped_field`，并由 `writeArticleToNotion:503-504` 在调用 create 前转成失败结果。映射结构的固定字段限制见 `:200-214`。测试 `__tests__/lib/article-assistant-notion-write.test.js:499-515` 以 `summary` 有值、无映射断言稳定 code 和 `create` 零调用；`:517-537` 覆盖未映射空白字段仍正常写入一次。按此路径，未映射的非空未知自有字段也会被同一检查拒绝。

### H2 — 特殊动态属性名被吞 / 污染原型

**结论：所要求的动态目标名在当前创建路径被保留；未发现原型污染代码路径。** `lib/article-assistant/notion-write.js:291-299,302-329` 通过 `Object.defineProperty` 将目标名定义为自有、可枚举数据属性；adapter 的 `scripts/publish-articles/lib/notion-adapter.js:118-137` 对 clone 采用同一方式，`:336-359` 的 `buildPageProperties` 对属性名也使用安全定义。create payload 从 notion-write 的 `:509-520` 进入 adapter `buildCreatePayload` 并生成最终 `properties`。这些操作不写 `Object.prototype`。

测试 `__tests__/lib/article-assistant-notion-write.test.js:459-497` 以 JSON.parse 构造 schema 自有键，覆盖 `__proto__`、`constructor`、`prototype` 三个目标名；通过 `Object.getOwnPropertyDescriptor` 检查最终 payload 中键及其值，并检查 payload properties 原型仍为 `Object.prototype`。对 H1/H2 的字段边界，`:231-235` 会将非空但无法映射的特殊字段键拒绝，映射校验不接受非 `FIELD_ORDER` 的 source key（notion-write `:200-214`），故不会把其误作可映射本地字段。

**覆盖缺口（非已复现漏洞）：**该反例测试没有在调用前后显式比较 `Object.prototype` 的自有键/描述符；当前代码用 `Object.defineProperty` 定义目标对象自有属性，静态路径没有全局原型写入，但“无全局污染”并无独立断言。另，OCR 排除的两个目标 Jest 文件中没有对 `cloneValue` 的特殊键单独断言；通用 adapter 回归测试 `scripts/publish-articles/__tests__/sync-v2.test.js:163-212` 覆盖 `buildPageProperties` 的正常属性转换，`chunkBlocks` 在 `:238-257`，但本次没有运行该文件（见检查记录）。

### H3 — CommonMark 反斜杠处理与普通文本保真

**结论：所审查场景闭合，未发现已复现问题。** `scripts/publish-articles/lib/markdown.js:28-64` 明列 ASCII 可转义标点（特意不把反斜杠本身作为消费字符）；`:114-122` 只在后继字符属于该集合时消费一个反斜杠，其余进入普通 buffer。解析结果经 `makeRichText` 输出，见 `:66-79`。因此 Windows 路径、`
`/`	`、`	ext` 类字面量及双反斜杠不会走该消费分支；转义标点仍会消费。

`script/publish-articles/__tests__/markdown.test.js:206-227` 覆盖 `C:\temp\file`、`C:\Users\a`、字面量 `\n`、`\t`、`\d+`、双反斜杠逐字相等，以及 `\*`/`\_` 转义保留和普通 `*...*` 斜体解析。段落最终 rich-text 文本通过 `text()` 拼接断言，测试调用 `parseMarkdown`，覆盖本验收描述的 parser→rich_text 路径。

### M1 — 单个 rich-text `text.content` 超过 2000

**结论：当前 payload 构建后、create 之前的通用递归检查覆盖属性和已生成 payload 中所有嵌套 `text.content`；未发现递归漏检的代码路径。** `lib/article-assistant/notion-write.js:463-485` 遍历对象自有键及数组元素，遇到任意 `node.text.content` 字符串长于 2000 即返回长度；调用点 `:515-535` 在 `pages.create` 之前返回 `notion_write.rich_text_too_long`，失败结果不带正文。字段/正文载荷由 `:509-520` 构造。adapter 表格单元格 rich-text 路径为 `scripts/publish-articles/lib/notion-adapter.js:298-329`；代码块 caption 位于 `:262-270`，图片 caption 位于 `:285-295`。递归函数本身不限定 block 类型，故这些嵌套位置若进入 payload 都会被检查。

测试 `__tests__/lib/article-assistant-notion-write.test.js:539-555` 覆盖正文 2001 和 5000 拒绝、create 零调用；`:558-574` 覆盖正文 2000 接受；`:576-594` 覆盖字段 2001 拒绝；`:596-616` 覆盖字段 2000 接受。长度值及稳定 code 均有断言。

**覆盖缺口（非已复现漏洞）：**目前测试只直接构造普通正文段落与字段，未用 2001 字符 table cell 验证 adapter 生成的嵌套 cells 被拒绝，也未以 caption payload 断言递归保护。代码静态调用链支持这些形状；当前 notion-write 会在图片进入 payload 前因 `parsed.images` 拒绝（`notion-write.js:354-361`），代码块 caption 目前固定为空（adapter `:262-270`），所以 caption 在此写入路径尚无可触发输入。建议补 table cell 的端到端边界反例；caption 可在有可达输入或 adapter 级测试接缝时再验证。

## M2 与其他契约边界

- M2 只作为接线前约束记录，不判为当前可触发漏洞。原卡 `_project-ai/PIPELINE/review/local-article-assistant-notion-write.md:81-86` 明确说明当前没有生产 caller；本次 grep `createNotionWriter|writeArticleToNotion|notion.write|notion-write` 在实现/调用路径中只找到模块本身和测试，未发现生产接线。`authorized === true` 在 `notion-write.js:165-166` 只是函数参数检查，未来接线必须由可信服务端注入授权，并且不能信任浏览器传入的 mapping/schema/databaseId；本轮不改此边界。
- 未发现另一个足以列为当前 finding 的 URL/异常响应契约问题。结果未知/不重试逻辑位于 `notion-write.js:421-455,538-555`，相应注入式断言在目标测试 `:357-420`。本次未向 Notion 发请求，也未验证真实服务端行为。

## 检查执行记录与限制

- 本 auditor 实际执行：OCR preview（第一次因背景超长失败、随后成功一次）；OCR rule 一次；完整读取 3 个实现文件与 2 个目标测试上下文；`git status --short`、`git rev-parse --short HEAD`、`cg check` 及 grep 调用/测试检索。`rg` 在环境中不存在，转用提供的 grep 工具。`cg check` 指出仓库 1,413 文件 / 165,516 行且无索引；未初始化索引，以免改动审计范围之外的项目文件。
- **本 auditor 未运行 Jest、ESLint、Prettier、构建或探针**，遵从派工“不能跑测试”；无并行重活。父会话另行报告：两个目标 Jest 文件已串行通过，分别为 20/20 与 16/16；ESLint 与 diff-check 通过；Prettier 全文件检查 `scripts/publish-articles/lib/notion-adapter.js` 未通过，父会话计划在本报告完成后做一项格式修正。该项属于尚未闭合的格式验收，不是上述逻辑缺陷；本审计未运行或独立复现这些命令，未猜测未提供的具体命令行/报错行。
- 未开浏览器、服务、临时文件或临时目录；未访问网络/凭据，未执行真实 Notion 写入。真实副作用未发生，无需人验。

## 审计结论与释放

H1/H2/H3/M1 的核心实现路径经静态证据检查均未发现可复现的逻辑反例。保留两项明确测试覆盖缺口：H2 对 `Object.prototype` 无污染没有直接断言；M1 未覆盖 table-cell 的 2001 边界（caption 当前写入路径不可达）。它们不是已复现漏洞，但若按本卡“每个修复点至少有一个反例测试”及本派工对递归位置的关注作严格验收，应补齐或由规划模型明确接受现有静态证据覆盖。另，Prettier 检查失败仍待父会话格式修复及针对性复验，因此不能仅凭本报告宣告所有静态验收通过。

审计报告已写入指定路径。只读审计完成，释放工作区占用；父会话可在此后处理格式修正，并按其判断对格式检查及相关目标做串行复验。
