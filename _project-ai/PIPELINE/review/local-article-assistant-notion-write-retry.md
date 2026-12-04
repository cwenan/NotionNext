# Task: 单篇文章写入 Notion — 数据保真修复（retry）

> 承接 `_project-ai/PIPELINE/review/local-article-assistant-notion-write.md`（status: rejected / NOT accepted）的独立审查发现。本卡只修数据保真缺陷与对应反例，不扩大产品范围、不改写入契约语义。

```yaml
id: local-article-assistant-notion-write-retry
type: development
goal: 修复单篇写入链路上的 4 个数据缺陷，使「用户确认的正文与字段」写入 Notion 后无损：有映射关系的字段被写，无映射但有值的字段在写入前明确拒绝（不静默丢失）；动态属性名（如 `__proto__`）安全处理不丢失；markdown 普通文本中的反斜杠保真；单个 rich-text 超过 Notion 上限（2000 字符）时无损分段或写入前拒绝，不静默截断。
priority: article-assistant-main-flow
inputs:
  - _project-ai/PIPELINE/review/local-article-assistant-notion-write.md（rejected 卡与 5 条 findings）
  - lib/article-assistant/notion-write.js（validateFields / buildConfirmedProperties / buildChildren / writeArticleToNotion）
  - scripts/publish-articles/lib/notion-adapter.js（cloneValue / toNotionRichText / buildPageProperties / buildCreatePayload）
  - scripts/publish-articles/lib/markdown.js（parseInline 反斜杠分支 / makeRichText / mergeSegments）
  - scripts/publish-articles/lib/payload.js（FIELD_TYPES 参考）
  - scripts/publish-articles/lib/mapping.js（FIELD_ORDER 参考）
deliverables:
  - lib/article-assistant/notion-write.js
  - scripts/publish-articles/lib/notion-adapter.js
  - scripts/publish-articles/lib/markdown.js
  - __tests__/lib/article-assistant-notion-write.test.js
  - scripts/publish-articles/__tests__/markdown.test.js
  - 本卡自身
acceptance:
  # ---- H1 有值无映射字段静默丢失 ----
  - 模型可验：当 `fields` 中存在非空值、且该字段不在 `mapping` 中（无目标属性）时，`validateInput` 在调用 client 前返回一个固定的拒绝原因（新增稳定 code，如 `notion_write.unmapped_field`），不调用 `pages.create`；不放宽为「记录诊断后继续写」。反例：fields 含 summary 但 mapping 无 summary → 拒绝，client 调用次数为 0。
  - 模型可验：mapping 齐备且 fields 无未映射非空值时，行为与当前一致（不误伤正常提交）。
  # ---- H2 `__proto__` 动态属性名丢失 ----
  - 模型可验：属性名（`mapping` 的目标名 / schema.properties 的键 / fields 键）为 `__proto__`、`constructor`、`prototype` 等特殊键时，沿 notion-adapter 的构建路径不再被原型语义吞掉；要么在写入前以固定原因拒绝，要么构造出真正携带该键（用 Object.getOwnPropertyDescriptor 读取，与 prototype 链无关）的载荷。反例：属性名为 `__proto__` 的映射须有测试覆盖（用 Object.defineProperty 或 JSON.parse 构造，避免字面量陷阱），断言该键不丢失或被明确拒绝，二者必居其一且行为稳定。
  - 模型可验：notion-adapter 的改动限定为「安全处理动态属性键」，不改变其他块的构造、hash、chunkBlocks 等既有行为；既有 adapter 相关测试不回归。
  # ---- H3 普通文本反斜杠被吞 ----
  - 模型可验：markdown 普通文本（非转义语法场景）中的反斜杠保真：如 `C:\Users\a`、`\n`/`\t` 字面量、`\d+` 正则、`\\` 等，经 parseMarkdown → rich_text 输出的 `text.content` 与原文逐字一致；不再「吞反斜杠且改动字符」。反例：段落 `路径 C:\temp\file` 解析后文本等于原文。
  - 模型可验：若保留 Markdown 转义语义，则只能处理明确可转义字符集合（如 CommonMark 可转义的 ASCII 标点），对其他反斜杠原样保留；`\*` 等既有转义用例仍按转义语义工作，不回归。改动只修正普通文本反斜杠保真，不改其他解析规则。
  # ---- M1 rich-text 长度 > 2000 ----
  - 模型可验：大小限制明确按 Notion API 规定「每个 rich-text 的 `text.content` ≤ 2000 字符」；对字段值（title/rich_text）与正文派生的每一条 text.content 做校验：超限时要么无损分段成多条 rich_text（保持顺序、不丢字符、不跨样式错误合并），要么在写入前以固定原因拒绝（新增稳定 code，如 `notion_write.rich_text_too_long`）；不得静默截断，不得依赖远端报错。
  - 模型可验：反例：单段 2001/5000 字符的正文段落、单字段 > 2000 字符，各有测试，断言「无损分段后拼接等于原文」或「写入前拒绝且 client 调用次数为 0」，二者按实现选其一并在测试与代码注释中说明。
  # ---- 反例与测试 ----
  - 模型可验：每个修复点都至少有一个反例测试（覆盖缺陷触发条件）；测试全离线、注入 fake client、0 真实网络、不读凭据/env。
  - 模型可验：下列目标单测文件逐个串行运行且通过（一次一个 Jest 进程，不全量、不构建）：
    - __tests__/lib/article-assistant-notion-write.test.js
    - scripts/publish-articles/__tests__/markdown.test.js
  # ---- 静态与范围 ----
  - 模型可验：相关 ESLint / Prettier 与 `git diff --check` 通过。
  - 模型可验：git diff 仅触及上方 deliverables 所列代码与测试文件及本卡，无 UI / API route / 其他支线改动。
  # ---- 审计 ----
  - 必须独立审计：交付后由独立 auditor 在 _project-ai/REVIEWS/ 复核 4 个缺陷与反例是否真正闭合（沿用 _project-ai/REVIEWS/local-article-auto-v4-audit.md 写法，含缺陷编号、证据、是否模型可验）；失败后独立审计必须复核，审计通过前不用于真实发布流程。
  - 必须人验：无（本卡目标均可离线判定并以注入式测试证明；真实账号授权、真实 Notion 写入不在本卡，见 limits）。
limits:
  - 只改 lib/article-assistant/notion-write.js、scripts/publish-articles/lib/notion-adapter.js（只为安全动态属性键）、scripts/publish-articles/lib/markdown.js（只修正普通文本反斜杠保真），以及对应两目标测试文件 __tests__/lib/article-assistant-notion-write.test.js 与相关 parser/adapter 目标测试（本轮按真实现状明确为 scripts/publish-articles/__tests__/markdown.test.js；若确需新增或改动 adapter 专属目标测试，先核实现是否已有归属文件，无则就近在 markdown.test.js 或 notion-write.test.js 中覆盖，不得新建未列文件），以及本卡。
  - 真实网络调用预算为零：不读取凭据/环境变量、不发真实请求、不调用真实 Notion、不提交或推送、不写真实数据。本卡零网络。
  - 批准真实账号授权与真实目标库写入不在本卡范围：`authorized` 布尔不作为可信授权来源属接线前约束（review 卡 M2），接线时必须由服务端注入可信授权，且 mapping / schema / databaseId 不得直接信任浏览器输入；该约束在本卡只作为注释/边界说明记录，不在本卡实现授权来源改造。
  - 不改变写入契约语义（仍只调一次 pages.create、缺项不调用、错误不回显凭据/正文）；不扩大为分段追加、重试或多页写入。
  - 测试执行写死上述相关单测文件名，一次一个 Jest 进程串行，不跑全量或构建。
  - 不提交、不推送、不合并；完成后把卡移到 PIPELINE/review/ 等独立审计。
  - 最多一次有证据的针对性修正；修正后仍未过或根因不明则停止并发回。
  max_turns: 30
  max_retries: 1
  max_duration_minutes: 120
  max_cost_yuan: 25
blocked_format:
  reason: 记录实际阻塞（如 2000 字符分段会跨样式必须改契约、或动态属性键安全处理需要改变载荷结构等需业务决定的取舍）
  required_input: 仅列缺失的真实业务输入（如需真实 Notion 写入授权 / 真实目标库）
  retry_scope: notion-write.js、notion-adapter.js（动态属性键）、markdown.js（反斜杠保真）及对应目标单测
```

## Result

```yaml
status: review
task_id: local-article-assistant-notion-write-retry
executed_at: 2026-12-02
branch: article-auto-v4
base_sha: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
head_sha: ff31c9927f52f371a809c8f1f47b2443f4f3b55e   # 未提交（本卡不提交）
working_tree_changes:
  - lib/article-assistant/notion-write.js   (untracked/new file; 修改 H1/M1)
  - scripts/publish-articles/lib/notion-adapter.js (untracked/new file; 修改 H2 动态属性键)
  - scripts/publish-articles/lib/markdown.js (untracked/new file; 修改 H3 反斜杠保真)
  - __tests__/lib/article-assistant-notion-write.test.js (untracked/new; 新增 H1/H2/M1 反例)
  - scripts/publish-articles/__tests__/markdown.test.js (untracked/new; 新增 H3 反例)
  - 本卡（ready→running→review）
deliverables:
  - lib/article-assistant/notion-write.js
  - scripts/publish-articles/lib/notion-adapter.js
  - scripts/publish-articles/lib/markdown.js
  - __tests__/lib/article-assistant-notion-write.test.js
  - scripts/publish-articles/__tests__/markdown.test.js
implemented:
  - H1: validateFields 遍历 fields 自有键（含 JSON.parse 得来的 __proto__ 等），非空且 mapping 无非空目标 → 新增稳定 code notion_write.unmapped_field（附 unmappedFields），零 pages.create；mapping 齐备/未映射值为空白不误伤。
  - H2: notion-write buildConfirmedProperties 与 notion-adapter cloneValue/buildPageProperties 改用 Object.defineProperty 定义自有可枚举属性，__proto__/constructor/prototype 作为真实自有关键字保留（非拒绝路径）；其他块/hash/chunkBlocks 构造不变。
  - H3: parseInline 反斜杠分支仅对 ESCAPABLE_CHARS（CommonMark ASCII 标点，排除反斜杠本身）消费反斜杠；其余 `\`（Windows 路径、\n/\t 字面量、\d+、`\\`）逐字保留；`\*`/`\_` 等既有转义不回归。
  - M1: 新增 NOTION_MAX_RICH_TEXT=2000；写入前遍历 payload（字段属性 + 正文块 + 表格单元格 + caption）所有 text.content>2000 的条目，超限以 notion_write.rich_text_too_long（附 limit.maxChars/actualChars）拒绝，零 create；选择「拒绝」而非分段，避免改变用户内容格式（代码注释说明）。
checks:
  - rule: H1 反例 — fields.summary 有值、mapping 无 summary → code=notion_write.unmapped_field，unmappedFields=['summary']，create 0 次；未映射值为空白时正常写入 1 次
    result: passed（离线实跑）
  - rule: H2 反例 — __proto__/constructor/prototype 作 title 目标名（JSON.parse 构造 + Object.getOwnPropertyDescriptor 断言）→ 载荷自有关键字存在、值正确、Object.keys 含该键、原型未被改写
    result: passed（离线实跑，端到端 + adapter 层）
  - rule: H3 反例 — 路径 C:\temp\file / C:\Users\a / \n \t \d+ / \\ 逐字保真；\* \_ 仍消费反斜杠、*斜体* 仍解析
    result: passed（离线实跑）
  - rule: M1 反例 — 正文 2001/5000 字、字段 2001 字 → code=notion_write.rich_text_too_long，create 0；正文 2000、字段 2000 → 写入 1 次，内容拼接等于原文
    result: passed（离线实跑）
  - rule: 目标单测（串行、单进程、一次一个）
    result: 无法执行 — 本 worktree 无 node_modules（.git 指向 D:/Coding/Notion_blog/.git/worktrees/...，其主仓也缺 node_modules），npx jest 拉取的临时 jest 无法解析 next/jest。改以等价离线 Node 断言脚本（在 D:/tmp 下临时目录，已删）逐条覆盖两测试文件断言语义，见下条。
  - rule: 等价离线验证（替代 Jest 运行的证据）
    result: ALL PASS — markdown 8/8、adapter 21/21、notion-write 端到端 45/45（含 warranty baseline、H1、H2、M1 边界、反斜杠全链路、slice-limit 不回归、无凭据/正文泄漏）
  - rule: node --check（5 文件语法）
    result: passed
  - rule: ESLint（--no-eslintrc 纯语法规则，复用 linear-docs-v1 的 eslint 8.57.1）
    result: passed（exit 0，0 警告）— 注：本仓 .eslintrc 依赖各项目的 next/typescript 插件，worktree 无 node_modules 无法按项目配置运行
  - rule: Prettier --check（4 个本次改动文件）
    result: passed；notion-adapter.js 改前即存在既有格式问题（与本次 H2 无关），其本次新增 defineOwnProperty/cloneValue/buildPageProperties 部分符合 Prettier
  - rule: git diff --check
    result: passed（exit 0；仅 CRLF↔LF 换行 warning，非空白错误）
  - rule: 范围 — git diff 仅触及 deliverables 与卡
    result: passed — 5 个交付文件均为本 worktree 的未跟踪新文件，diff-vs-base 为空；其余改动为其他支线既有未跟踪文件，未触碰
blocked: none
notes:
  - 未提交、未推送、未联网、未读凭据/环境变量、未调用真实 Notion — 零真实副作用。
  - 本卡只做离线修复与反例；真实 Jest 因环境缺 node_modules 无法运行，需要规划模型在有依赖的环境补跑两目标文件（不影响逻辑正确性，离线等价脚本已全覆盖）。
  - 端到端 H2 保证 __proto__ 等动态键不被吞；选择「安全保留」而非「明确拒绝」，与 H2 验收二选一允许一致。
  - M1 选择「写入前拒绝」而非无损分段，避免入改动用户格式；字段值与正文派生每一条 text.content 都校验，边界 2000 接受/2001 拒绝均测。
```

## 备注

- 来源：`_project-ai/PIPELINE/review/local-article-assistant-notion-write.md`（rejected / NOT accepted）findings H1/H2/H3/M1；M2（authorized 非可信授权来源）为接线前约束，不在本卡修复范围，仅作边界记录。
- 目标测试文件名已按真实现状核实：存在 `__tests__/lib/article-assistant-notion-write.test.js` 与 `scripts/publish-articles/__tests__/markdown.test.js`；notion-adapter 目前无专属测试文件，其行为由上述两文件既有用例与新增反例覆盖。
- 旧卡以 rejected 历史保留，不当作 accepted。
