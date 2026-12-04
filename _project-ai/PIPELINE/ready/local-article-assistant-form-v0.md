# Task: 新版简洁单篇发布表单 v0

```yaml
id: local-article-assistant-form-v0
type: visual-preview
goal: 基于用户明确确认的单篇一键公开发布流程，提供供用户查看的极简表单原型
priority: unblock-form-ui
authorization:
  source: 用户对话已确认流程、上方紧凑表单/下方正文、少字段/隐藏技术复杂度；用户要求不要无故停下
  decision: 现在在隔离目录完成 v0，供用户查看
inputs:
  - _project-ai/DELIVERABLES/local-article-assistant-product.md
  - 用户确认：编辑/粘贴正文→AI语义填少量字段→检查/修改→点一次发布→Notion写入并自动公开发布→显示真实结果
  - 用户确认：字段紧凑放上方，正文主编辑区在下方；技术复杂度隐藏
deliverables:
  - C:/Users/Always/AppData/Local/Temp/opencode/article-assistant-form-v0/index.html
  - C:/Users/Always/AppData/Local/Temp/opencode/article-assistant-form-v0/README.md
acceptance:
  - 模型可验：一页简洁单表单；少量字段紧凑在上，宽大的 Markdown 输入区在下；无队列/筛选/卡片/装饰性模块
  - 模型可验：AI 填表与唯一「发布到 Notion」动作清楚；结果区区分待发布、发布中、成功公开链接、写入已成功但公开未核实、结果不确定/失败
  - 模型可验：AI/Notion 配置在次级设置；字段名与schema映射用待配置标注，不造已核实事实；不向浏览器读写真实服务/凭据
  - 模型可验：所有交互仅虚构数据/页面内存；无网络、无文件访问、无真实提交；明显标注 prototype/mock-only
  - 模型可验：用户可查看/打开原型及说明，能判断表单布局与字段数量是否顺手
  - 必须人验：布局、字段轻重和操作是否符合写作习惯（体验判断，仅供用户查看，不由模型代替）
limits:
  - 只在隔离目录创建单文件HTML和README，不改项目正式UI/代码/业务文档，不联网、不读本机文章/配置/凭据，不启动服务/浏览器，不触发发布
  - 该v0供用户拍板，不是验收标准；用户未确认前不派正式UI实现
blocked_format:
  reason: 报告具体不可继续点
  required_input: 仅列缺失的真实业务输入
  retry_scope: v0隔离文件
```
