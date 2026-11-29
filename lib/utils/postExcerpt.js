/**
 * 纯函数：从已抓取的正文纯文本生成 SEO 摘录，并统一选择安全描述。
 *
 * 约束：
 * - 不调用 AI、不发网络请求、不读写缓存，只处理调用方已有的字符串。
 * - 只压缩空白 + 按 Unicode 字符截取，不编造内容。
 * - 加锁（存在 password）文章失败关闭：既不生成正文摘录，
 *   也不把已有 summaryText 放进公开 SEO 描述，只允许人工 summary。
 */

export const MAX_EXCERPT_LENGTH = 160

// 摘录被截断时的末尾省略号。
const ELLIPSIS = '…'

/**
 * 仅接受字符串并去除首尾空白，其他类型（null/undefined/数字等）视为空。
 * 用于避免把 undefined/null 字面量写进 meta description。
 * @param {*} value
 * @returns {string}
 */
export const toSafeText = value =>
  typeof value === 'string' ? value.trim() : ''

/**
 * 存在非空 password 即视为加锁文章。
 * 当前数据层只删除 content、不保证 blockMap 离开公开 props，
 * 因此摘录策略必须失败关闭，不能依赖“正文已不可见”的假设。
 * @param {*} post
 * @returns {boolean}
 */
export const isLockedPost = post => toSafeText(post?.password).length > 0

/**
 * 生成正文摘录：压缩所有空白为单个空格并按 Unicode 码点截取，
 * 使用 Array.from 迭代码点，避免拆开 emoji 等代理对。
 * 超过上限时截断并追加省略号（省略号不计入正文字符上限）。
 * @param {*} text 正文纯文本
 * @param {number} maxLength 正文字符上限，默认 160
 * @returns {string} 空输入返回空字符串
 */
export const createExcerptFromText = (text, maxLength = MAX_EXCERPT_LENGTH) => {
  if (typeof text !== 'string') return ''

  const normalized = text.replace(/\s+/g, ' ').trim()
  if (!normalized) return ''

  const limit =
    Number.isInteger(maxLength) && maxLength > 0
      ? maxLength
      : MAX_EXCERPT_LENGTH
  const characters = Array.from(normalized)
  if (characters.length <= limit) return normalized

  return characters.slice(0, limit).join('').trimEnd() + ELLIPSIS
}

/**
 * 统一的安全描述选择策略，meta/OG/Twitter/JSON-LD 共用：
 * 1. 作者人工 summary 优先（锁文也允许）；
 * 2. 锁文没有人工 summary 时回退站点描述，绝不使用正文摘录；
 * 3. 公开文章没有人工 summary 时使用 summaryText（正文摘录）；
 * 4. 都缺失时回退站点描述，再退回空字符串，不输出 undefined/null。
 * @param {*} post
 * @param {*} siteDescription
 * @returns {string}
 */
export const getPostDescription = (post, siteDescription) => {
  const authorSummary = toSafeText(post?.summary)
  if (authorSummary) return authorSummary

  if (isLockedPost(post)) return toSafeText(siteDescription)

  const excerpt = toSafeText(post?.summaryText)
  return excerpt || toSafeText(siteDescription)
}
