# 本地文章自动发布 v4-A：稳定扫描与文章准备

- id: local-article-auto-v4-a
- type: development
- priority: current
- status: done（仅本地实现/mock，不代表真实 AI 或 Notion 已接通）
- base: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
- branch: article-auto-v4
- deliverables: `scripts/publish-articles/lib/auto-prepare.js`、`scripts/publish-articles/__tests__/auto-prepare.test.js`、`article.js` validator seam、README 自动准备说明。

## 完成范围

显式 root 下稳定扫描，连续快照后才准备；注入 tagger 生成缺失 tags，手工值优先；缓存与内容/资源/provider/allowlist 绑定；生成博客 URL；重新校验 prepared article 并保护原稿；序列化报告脱敏；受信路径及文件 descriptor 读取检查；封面保持 Notion 媒体阻断契约。

未实现 watch/daemon、持久 queue、真实 AI provider、Notion live 同步/发布、媒体上传、站点刷新或网页面板。状态不表示已发布。

## 自验与审计

- 执行：`auto-prepare.test.js` + `article.test.js --runInBand` → 2 suites / 57 tests 通过；ESLint exit 0；diff 空白检查通过。第一次测试命令缺本工作区 `next/jest`，通过设置 `NODE_PATH` 复用已有依赖后通过。具体日志/命令数字见 `_project-ai/REVIEWS/local-article-auto-v4-audit.md`。
- 独立 OCR：delegate/workspace 25/25 reviewable 文件审阅，100% coverage；定向相同测试 2 suites / 57 通过；未改实现。没有复现 v4-A retry2 冻结缺陷。
- 未覆盖：真实 junction/symlink 需权限、任意 OS 原子替换压力。测试不宣称覆盖这些环境。
- 重活：仅单进程定向测试 1 次最终通过；没有全量、build、server、HTTP 或并发重活。
- 资源：执行/审计临时 fixture 均清理，无服务/锁/后台任务残留。
- 人验：本地 mock 项均模型可验，不推给人。未来真实 AI 外传与费用需开工授权；Notion 真实目标/媒体/可见发布分别需授权；真实副作用发生后由人验内容/标签与网站结果。
