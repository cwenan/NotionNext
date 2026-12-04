---
id: 'test-20261204-001'
title: '推送链路自检'
slug: 'push-pipeline-selftest'
summary: '用于验证「本地 Markdown → Notion → 站点」这条链路的测试文章，验证完成后可删除。'
category: '技术分享'
tags:
  - '开发'
date: '2026-12-04'
status: 'draft'
---

## 这条链路在验证什么

从本地目录读取文章，经过离线校验、远端 schema 预检、写入事务，最终在 Notion 数据库里生成一个页面。

## 验证步骤

- 本地校验：front matter、slug、图片引用
- 远端预检：列名、类型、下拉选项
- 写入：创建页面 + 分批追加正文 + 回读比对 hash
- 发布：把 status 改成 Published，站点才可见

## 一段代码

```js
const ok = true
console.log(ok)
```

如果这篇文章出现在站点上，说明整条链路是通的。
