/**
 * 全局置顶配置
 *
 * 使用方式：
 * - 在 Notion 的 Config 页填写 `TOP_TAG`（同名覆盖）
 * - 或在环境变量中设置 `NEXT_PUBLIC_TOP_TAG` / `TOP_TAG`
 *
 * 默认值 `TOP_TAG` 表示：给某篇文章打上名为 `TOP_TAG` 的标签，它就会被置顶。
 * 想换成更好看的标签名（例如 `置顶`），改这里的默认值，或在 Notion Config 页覆盖。
 *
 * 开启后：
 * - 带该标签的文章被提到列表最前面
 * - 多篇置顶之间按最近更新时间倒序
 * - 其它非置顶文章的相对顺序不变
 */
module.exports = {
  TOP_TAG: process.env.NEXT_PUBLIC_TOP_TAG || process.env.TOP_TAG || 'TOP_TAG'
}
