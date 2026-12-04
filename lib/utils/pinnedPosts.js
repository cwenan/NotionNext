/**
 * 全局置顶排序工具（纯函数，无依赖主题/配置，便于测试）
 *
 * 规则：
 * - 开启 topTag（topTag 非空）才生效
 * - 带 topTag 标签的文章会被提到列表最前面
 * - 多篇置顶之间按 lastEditedDate（兜底 publishDate）倒序；时间相同保持原相对顺序（稳定）
 * - 非置顶文章保持原有相对顺序，紧跟在置顶文章之后
 *
 * 历史说明：早期实现只重排「置顶文章自身所占的槽位」，不移动非置顶文章的索引，
 * 结果是一篇置顶文章原地不动、多篇置顶也只是在原有位置互换，对用户而言「置顶」
 * 完全无效（单篇时函数直接原样返回）。现已改为真正提到队首。
 */

function getPostLatestTime(post) {
  // lastEditedDate：getPageProperties 里基于 notion last_edited_time 生成
  if (post?.lastEditedDate) {
    return post.lastEditedDate
  }
  // publishDate：兜底保证不会出现 NaN
  if (post?.publishDate) {
    return post.publishDate
  }
  return 0
}

export function sortPinnedPostsByLatestUpdate(posts, topTag) {
  if (!Array.isArray(posts) || !topTag) {
    return posts
  }

  const pinned = []
  const rest = []
  for (const post of posts) {
    const tags = Array.isArray(post?.tags) ? post.tags : []
    if (tags.includes(topTag)) {
      pinned.push(post)
    } else {
      rest.push(post)
    }
  }

  // 没有置顶文章：原样返回，避免无谓的数组重建
  if (pinned.length === 0) {
    return posts
  }

  // 多篇置顶时按最近更新倒序；V8 的 sort 是稳定排序，时间相同则保持原相对顺序
  if (pinned.length > 1) {
    pinned.sort((a, b) => {
      const timeA = new Date(getPostLatestTime(a)).getTime()
      const timeB = new Date(getPostLatestTime(b)).getTime()
      if (timeB !== timeA) {
        return timeB - timeA
      }
      return 0
    })
  }

  return [...pinned, ...rest]
}
