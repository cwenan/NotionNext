# C1 冲突最终复扫 retry2：先确认证据与测试文件落点

- id: local-article-auto-v4-c-conflict-rescan-retry2
- type: development
- priority: current
- base: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
- inputs: 上一个速度 writer 已明确释放。按卡一次双suite报告 68 failed / 13 passed，随后测试也失败；但父刚对测试文件做字面搜索，未发现卡要求的“历史缓存、新目录、新建文章/等待时slug冲突”等测试（只找到旧source-id等待tagger测试）。故先要从该次 Jest 输出列明每个失败的test title/expected/received；确认失败调用是否真的运行在指定 worktree 且卡要求的新测试文件是否实际写到了指定位置。不可据失败计数直接重复改实现。
- goal: 证明/修复 C1冲突最终复扫：历史缓存保留、准备中的拟写slug与当前目录及其等待中新文章重新枚举进行冲突判断、正确撤销报告/输出。不扩至摘录或cache投影反例。
- worktree `D:/Coding/Notion_blog-article-auto-v4`; branch article-auto-v4; HEAD `ff31c9927f52f371a809c8f1f47b2443f4f3b55e`。所有shell明确设置此workdir；读取任务卡绝对路径。
- deliverables only `scripts/publish-articles/lib/auto-prepare.js`, `scripts/publish-articles/__tests__/auto-prepare.test.js`。

## 先证据后改

1. 只读核 base/head、工作树允许路径、测试文件真实路径；Jest定向运行一次并保存所有 failures的title/line/expected/received。不重跑相同测试，不扫描其它磁盘。
2. 如证据表明执行位置错，停止更改，修正调用workdir，再执行目标测试一次作为实际目标；不把错误repo/路径的报告当代码失败。
3. 若是目标反例失败，修实现使最终状态以同一已验证 root 当前子目录/article files枚举；非入场scan候选的新稿只参与冲突、不得新调用tagger。新旧历史缓存不可被冲突删除。用显式携带的 report->directory->effectiveSlug identity让原先被block并slug清空的已扫描B也能最终标冲突。源ID冲突、安全根替换、坏稿隔离不退化。
4. 回归须明确可搜索测试标题：先运行历史文章成功（两次准备），加入同slug人工文章，冲突阻止当前篇但保留旧 cache；移除冲突稿后旧稿 unchanged，不重新标新文章；另用await tagger新建目录并article，制造与正在prepared A的slug相同，最终旧候选A必须blocked且无prepared/cache，tagger只调用初始入场稿；新增文章只作为冲突证据，可标入当轮报告并标冲突或有书面状态说明，不能未报冲突地让A ready。

## checks / limits

遵守前卡 `local-article-auto-v4-c-conflict-rescan.md` 的mock、目标suite单进程、lint、untracked whitespace，不全量/网络/commit。首次测试+可做一次局部证据修正，仅重跑相关suite。三行结果准确区分工具层与实现失败。结束释放写权。
