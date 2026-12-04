# C1：最终快照稿件身份不匹配的失败关闭

- id: local-article-auto-v4-c-conflict-identity-retry
- type: development
- priority: current
- inputs: 上一速度 writer 与 auditor 已明确释放；目标worktree `D:/Coding/Notion_blog-article-auto-v4`，branch `article-auto-v4`，base/HEAD `ff31c9927f52f371a809c8f1f47b2443f4f3b55e`。刚运行定向两suite修复后83/84通过，唯一失败：新增tagger-await竞态测试里 A 已snapshot-changed-or-unverifiable并撤销旧新ID cache，但 B 新建文章未被补登，期望 `report.articles.find(dir==='b')` 当前 undefined。实际依赖都存在且同路径命令前轮成功：`D:/Coding/Notion_blog-linear-docs-v1/node_modules/{jest/bin/jest.js,eslint/bin/eslint.js}`，不要报依赖缺失。
- goal: 最终快照若发现准备中目录身份改变，撤销该轮prepared/cache；把当下占用其旧拟写slug的其他稿件作为冲突证据登记；无slug冲突时也不允许旧prepared身份继续通过。保留C1历史cache承诺。
- deliverables: 仅 `scripts/publish-articles/lib/auto-prepare.js`、`scripts/publish-articles/__tests__/auto-prepare.test.js`。唯一writer，精确edit，禁止覆盖/清空。父刚确认调用点和当前代码现场，先读卡/目标，再动。

## 冻结验收

1. 保留上轮 prepared map 入场identity `{initialSourceId,dir,slug}`；最终同可信root扫描目录，如果同dir被删除/换ID/换slug（生成slug也算）就判snapshot identity mismatch，删除本轮该 initialSourceId 的 readyCacheEntries，撤销prepared，report对应入场稿 blocked，不能误报duplicate-slug若仅发生ID变更无冲突。不能删缓存对象里其他历史条目。
2. 如最终snapshot里另有 B（包括最终新目录）占用该入场拟写slug，则 A 被失败关闭，B补登conflictOnly/duplicate-slug，或等价明确冲突证据项。新B不调用tagger，不产READY/cache。补登不得出现 sourceId/slug假造，report `summary.scanned`计数一致。必须保持已有历史缓存不被最终冲突 sweep 无条件删除。
3. 回归A) await期间A id/slug改为 `a-id2/new-slug`，无B：A blocked identity mismatch，`preparedArticles`无A，本轮 `readyCacheEntries` 的旧ID `a-id`无，新ID不产生ready cache；下一次prepare不能因为旧身份错误cache返回unchanged（下一次扫描最多pending/changed-review）。B) 在同一时序增加最终B占用A原slug：A blocked，B明确duplicate-slug conflictOnly, no cache, tagger仅调用A一次，prepared无A。旧历史 cache另用独立测试root确认保留。
4. 检查 `conflictOnly` 如果作为内部字段参与收尾，确认是否进入外部JSON；不得因此引入未冻结的公开字段。如果应脱敏则在生成公开 article report 时不输出，仅保留内部生命周期足够完成final sweep；否则说明接口内部/现有public schema证据。

## checks / limits

对前轮83/84已属于真实针对本卡的测试证据，此轮先用最小新回归单文件 auto-prepare 执行一次验证新修复；若绿后再由父按一个串行批次运行 auto-prepare+queue 双suite，避免重复验证费用。修复后若新回归还失败，停止并回报完整断言，不原样重试；如果是新独立失败最多一次局部修正按新证据。用NODE_PATH与Jest/Eslint绝对bin路径。未跟踪空白检查勿暂存。不跑全量/build/后台扫描，mock only、无网络/凭据/真实AI/Notion/publish、不commit/push。结束核当前路径/提交链和释放writer，三行报告。
