# C1：保留历史记录并重新核对当前目录冲突

- id: local-article-auto-v4-c-conflict-rescan
- type: development
- priority: current
- goal: 只撤销本轮冲突稿的发布候选和新缓存；在已有可信根内发现等待期间新增、从空目录变为文章或改成冲突 slug 的稿件。
- inputs: `local-article-auto-v4-c-metadata-audit-fixes.md` 第 14 行；独立 OCR 28/28、此前 2 suites/80 passed，但本地探针和代码核验表明旧最终扫复用初始候选，且按冲突目录删除复制进来的历史缓存。禁止原样在旧候选集合上再扫一遍。唯一 writer，目标 `D:/Coding/Notion_blog-article-auto-v4`、`article-auto-v4`、`ff31c9927f52f371a809c8f1f47b2443f4f3b55e`，发布器未跟踪，任何工具都用目标绝对路径或显式 workdir。
- deliverables: 仅 `scripts/publish-articles/lib/auto-prepare.js` 与 `scripts/publish-articles/__tests__/auto-prepare.test.js`；不动缓存字段格式、runner、摘录或其他文件。

## 验收（模型可验）

1. 从同一个已绑定的根重新枚举当下一级目录和 `article.md` 是否存在，再用现有受控读路径解析有效 slug 和 source ID；不可用一次新 `scanRoot` 静默信任替换后的根。无法验证最终根或出现全局读取失败时，撤销本轮可写产物，不误放行；个别坏稿仍按既有约定隔离。最终快照不声称提供操作系统级原子性。新出现的候选只参与冲突判断，不在本轮额外调用 tagger 或准备。
2. 最终冲突身份用扫描记录中的目录和有效 slug/ID，不依赖已脱敏公开 `item.slug`。准备过的稿件也按其拟写入的有效 slug 检查，即使磁盘后来变化；相关已有报告项一致标为冲突，独立稿仍可就绪。重复 source ID 高于 slug，不覆盖路径/根失败证据。受阻的新稿不得保留本轮 ready cache 或 prepared；既存有效 ready 历史不因为冲突被删除或覆盖。冲突解除后，原稿可按历史得到 unchanged，若其内容已改则仍需复核，不当新增。
3. 加确定性 fixture 回归：已有历史+新增撞 slug、解除后复用历史；tagger await 时 B 变更 slug，及 B 新目录/从空目录新建 article.md（可以参数化）；A 不进 prepared/cache、B 如本轮已出现在报告则同样标冲突（新候选允许只作为冲突证据），独立稿通过。保持原 source ID、路径绑定、脱敏和 mock 发布回归，不更改旧断言来掩盖问题。

## limits / blocked_format

不安装、不联网、不读真实稿件/配置/凭据、不调用 AI/Notion、不提交推送、不扫大目录。先确认目标 worktree；仅用精确编辑，不覆写整文件。单进程执行一次目标 `auto-prepare.test.js queue-v4.test.js`，用 `NODE_PATH='D:/Coding/Notion_blog-linear-docs-v1/node_modules' node 'D:/Coding/Notion_blog-linear-docs-v1/node_modules/jest/bin/jest.js' … --runInBand --reporters=default`；只准在具体失败证据上一次局部修正并仅重跑受影响 suite。目标 lint 用同一依赖目录的 `eslint/bin/eslint.js`，未跟踪文件空白检查不暂存。无全量、构建、服务和后台命令；清理并释放 writer。回报只要三行：证据与版本、命令/数字、缺口和释放。通过后独立 OCR 复核；摘录、缓存字段和 README 的其余发现不在本卡。阻塞时给精确反例、归属、恢复点。
