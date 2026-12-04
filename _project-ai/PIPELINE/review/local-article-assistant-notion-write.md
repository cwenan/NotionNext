# Task: 单篇文章写入 Notion

```yaml
id: local-article-assistant-notion-write
type: development
goal: 实现单篇助手的服务端写入逻辑，把用户确认的正文和字段提交到配置的 Notion 库；Notion 确认写入即结束。
priority: article-assistant-main-flow
inputs:
  - _project-ai/DELIVERABLES/local-article-assistant-product.md（主流程与结果）
  - scripts/publish-articles/lib/markdown.js（parseMarkdown）
  - scripts/publish-articles/lib/notion-adapter.js（正文转换及 create payload）
  - scripts/publish-articles/lib/payload.js（字段转换参考，不沿用自动默认值）
deliverables:
  - lib/article-assistant/notion-write.js
  - __tests__/lib/article-assistant-notion-write.test.js
acceptance:
  - 模型可验：只接受服务端显式授权、确认的目标库与字段映射及注入的 Notion client；缺项不调用 client，直接使用已编辑的正文和字段，不依赖 AI、落盘、队列或站点。
  - 模型可验：复用已有格式转换，写入载荷包含目标、正文及已确认的字段；不附加代填内容，不静默丢弃不支持的内容。当前切片先验证能够用一次 create 完整提交的载荷；超出当前 API 实现可提交范围时在写入前明确拒绝，不先建残页，作为后续接线前已知限制。
  - 模型可验：只调用一次 pages.create；Notion 响应确认创建后返回已写入，可附实际响应提供的页面链接。无响应、超时或无法确认是否写入时返回结果未知，不自动重试；错误不回显凭据、正文或原始请求。
  - 模型可验：注入式测试覆盖确认内容、缺授权与缺配置、成功、拒绝及未知；测试结果不是实际写入证明。无发布后检验、人验项或站点请求。
  - 定向 Jest、相关静态检查、独立审查写入契约与错误路径。
limits:
  - 只改所列模块、单测及本卡；不改 UI、API route、旧流水线或公开页支线。
  - 真实网络调用预算为零；不读取凭据、不发真实请求、不提交或推送。真实目标与写入授权仍由现有 blocked 卡记录。
  - 定向单套 Jest 串行运行，不跑全量或构建；最多一次有证据的针对性修正。
blocked_format:
  reason: 实际无法离线验证的依赖或缺失输入
  required_input: 只列恢复所需的条件
  retry_scope: 单篇写入逻辑及其测试
```

## Result

```yaml
status: rejected
accepted: NOT accepted
task_id: local-article-assistant-notion-write
reviewed_at: 2026-12-01
review_round: 1
reviewer: independent OCR review (planner 转述结论)
deliverables:
  - lib/article-assistant/notion-write.js
  - __tests__/lib/article-assistant-notion-write.test.js
checks:
  - rule: 独立审查 coverage — 实现
    result: 1/1（notion-write.js 已被审查覆盖）
  - rule: 独立审查 coverage — 目标测试
    result: excluded（目标测试文件不在审查覆盖范围内,未被独立审查）
  - rule: 目标测试执行
    result: passed — 13/13（由 planner 实际运行 __tests__/lib/article-assistant-notion-write.test.js）
  - rule: eslint / prettier / git diff --check
    result: passed
  - rule: 冻结验收 — 数据保真（不静默丢失 / 不静默截断）
    result: FAILED（见 findings H1/H2/H3/M1）
blocked: none
findings:
  - id: H1
    severity: High
    title: 有值但无映射的字段被静默丢弃
    location: lib/article-assistant/notion-write.js — validateFields / buildConfirmedProperties
    detail: validateFields 只校验 FIELD_ORDER 中有 mapping 的字段,无映射的字段既不被拒绝也不被记录;buildConfirmedProperties 同样只按 mapping 输出。用户确认了值、但没有映射到目标属性的字段会静默消失,写入结果与用户确认内容不一致,且无诊断。
    impact: 用户以为已写入的字段实际丢失,无任何提示 — 违反「不静默丢弃不支持的内容」验收项。
  - id: H2
    severity: High
    title: "__proto__ 等动态属性名沿 notion-adapter 映射丢失"
    location: scripts/publish-articles/lib/notion-adapter.js — buildPageProperties / cloneValue 的 Object.entries 路径（由 notion-write 的字段名传入）
    detail: 属性名来自用户/配置侧(动态键)。经 Object.entries / 逐键赋值构造普通对象时,名为 __proto__ 的属性名会被 Object 原型语义吞掉(不进自有属性),写入载荷中该属性悄无声息地缺失。
    impact: 属性名含 `__proto__` 等特殊键时属性丢失且无报错 — 违反「不静默丢弃」验收项。
  - id: H3
    severity: High
    title: "markdown parser 吞掉普通反斜杠,正文发生变化"
    location: scripts/publish-articles/lib/markdown.js — parseInline 中 `rest[0] === '\\' && rest.length > 1` 分支
    detail: 任意 `\x` 都被当作转义只保留字符本身,反斜杠被吞。对 Word 路径、正则、`\n`/`\t` 字面量、LaTeX、ASCII 图解等普通正文场景,用户确认的文本写入后与原文不同。
    impact: 正文不保真(静默改写) — 违反「使用已编辑的正文」与正文保真要求。
  - id: M1
    severity: Medium
    title: rich-text 长度 > 2000 未预拒绝
    location: lib/article-assistant/notion-write.js / scripts/publish-articles/lib/notion-adapter.js
    detail: Notion API 规定每个 rich-text text.content 上限 2000 字符。当前对字段值与正文的单条 rich-text 长度没有写入前校验:既不无损分段,也不在写入前拒绝。超长时要么写入失败(结果不确定),要么依赖远端行为 — 当前实现无任何显式处理。
    impact: 长段落/长字段存在写入失败或不确定行为,不符合「写入前明确拒绝」的切片约束。
  - id: M2
    severity: Medium
    title: 条件性集成风险 — authorized boolean 不是可信授权来源
    location: lib/article-assistant/notion-write.js — validateInput 中 authorized !== true 判定
    detail: 授权仅由调用方传入的 authorized=true 布尔值判定,模块本身无法区分可信服务端与浏览器来源。当前无生产 caller(尚未接线),风险为条件性;接线时若由浏览器直接提供 authorized / mapping / schema / databaseId,即可绕过授权边界。
    impact: 接线前必须由服务端注入可信授权,且 mapping / schema / databaseId 不得直接信任浏览器输入;当前无生产 caller,故为条件性风险。
retry_scope:
  - lib/article-assistant/notion-write.js（H1、H2 字段侧、M1 字段与正文长度校验）
  - scripts/publish-articles/lib/notion-adapter.js（H2 仅为安全处理动态属性键；M1 侧不在此限或按修复卡裁定）
  - scripts/publish-articles/lib/markdown.js（H3 仅修正普通文本反斜杠保真）
  - 两个目标测试文件与相关 parser/adapter 目标测试
notes:
  - 本卡按 rejected 记录,非 accepted;历史内容原位保留,供 retry 卡追溯。
  - 目标测试 13/13 通过只说明现有断言通过,不覆盖上述反例;独立审查 coverage 已把目标测试标为 excluded,故测试通过不能作为数据保真验收。
  - 面向下游: 由新卡 _project-ai/PIPELINE/ready/local-article-assistant-notion-write-retry.md 承接上述 4 个数据缺陷(H1/H2/H3/M1)及其反例;M2 为接线前约束,不在本卡修复范围。
```
