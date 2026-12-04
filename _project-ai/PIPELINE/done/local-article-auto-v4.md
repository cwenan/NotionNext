# 本地文章自动发布 v4-A：队列与 AI 标签准备

- id: local-article-auto-v4
- type: development
- priority: current
- status: done（本地代码/mock已通过独立复验；不含真实服务）
- base: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
- branch: article-auto-v4
- goal: 用户将新文章放入专用待发布目录，工具自动生成 tags，计算文章链接并最终同步/发布到 Notion。本卡先交付安全队列与可注入 AI 标签接口，后续卡接实际同步发布。
- inputs: 用户已选择自动发布、AI tags、生成文章 URL；字段按 conf/notion.config.js / lib/db/notion/getPageProperties.js / components/SEO.js；既有工具已复制到本隔离工作区，不是本轮新设计，真实发布仍硬阻断。
- deliverables: scripts/publish-articles/lib/auto-prepare.js, __tests__/auto-prepare.test.js, README.md相关节。

## 冻结验收（本卡模型可验）

1. 不读env、不联网、不创建Notion client、不启动常驻监听；模块导出单次扫描/准备接口，可供之后轮询入口使用。显式root，逐个一级子目录article.md，只读；symlink/junction逃逸与重复source ID失败关闭；不自动删/移动用户稿件。
2. 连续两次扫描文件与assets内容hash一致才标ready；内容改变重置稳定性，原地保存不直接等于发布。同id同hash已准备成功不重复AI；同id变更已有成功项默认标changed-needs-review（本轮用户只要求新增自动发布，不自动覆盖已发文章）。单进程串行，不Promise.all扫描/AI。
3. 生成tags只经注入async tagger({title,body,allowedTags})。现有非空tags原样保留，空tags才生成；仅接收1–5个唯一非空纯文本标签、单项≤30码点，reject markdown/HTML/URL/控制字符/未知字段/非数组/过长输入。若给定远端allowedTags，只能从中选择，不能自动增加schema选项。AI失败保留未完成，不同步或发布，不回退编造。生成结果只在本地cache/报告，不覆写article.md。
4. 缓存记录绑定输入hash、taggerIdentity、allowedTags指纹；任何变动重新准备，不接受旧结果。注入tagger不算真实AI已接通；输出providerConfigured=false/remoteVerified=false等清楚边界。缓存由调用方传入，禁止生成默认真实状态文件。
5. 构造有效article副本，tags参与contentHash并重跑本地/markdown/SEO校验。URL复用preview模块，无法精确解析则unresolved且不ready；不写数据库URL列、不改旧slug、不插正文内链。输出prepared article供后续sync/publish共用，报告不含正文/凭据。
6. 指定测试：稳定前不调tagger、重复扫描缓存、assets变化/AI身份/allowedTags变化、重复ID、路径逃逸(mock realpath EACCES可测)、坏AI返回/失败零副作用、手工tags优先、URL规则与有效hash一致。错误单项明确blocked其余独立项继续，不吞错误成成功。

## limits / 验证

仅修改上述3个路径（README允许追加），不要修改已有v3/配置/其他测试；不提交、不推送、不读.env，不实际调用AI或Notion/上传/发布。已有前序工具复制与package脚本变更为父会话基线，勿重写。一次单进程：NODE_PATH='D:/Coding/Notion_blog-linear-docs-v1/node_modules' node D:/Coding/Notion_blog-linear-docs-v1/node_modules/jest/bin/jest.js scripts/publish-articles/__tests__/auto-prepare.test.js --runInBand；仅具体局部问题允许一次修正后重跑失败用例；禁止全量/build/server。ESLint指定新JS。独立auditor走OCR审契约与边界，先跑工具再判人验。无真实副作用，不推给人做mock验收。

## 下一批依赖与真实授权

v4-B接可退出的watch/once CLI+持久queue/锁、sync→publish及不确定结果持久停机门；v4-C接明确AI服务与Notion live发布/媒体（不绕过保护），再首篇真实验收。当前用户授权实现目标，但尚无具体文章目录、目标库和AI外传/费用/真实操作范围授权；暂不做真实操作，不索要聊天明文key。

## blocked_format

缺什么 / 谁提供 / 从哪一步恢复；权限不足停受影响项，不绕过。
