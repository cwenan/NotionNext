import cache from 'memory-cache'
import BLOG from '@/blog.config'

// 秒。允许用 NOTION_CACHE_TTL_SECONDS 覆盖：本地把稿件推到 Notion 后想立刻看到，
// 把它设成 60 即可，不必等 dev 默认的 120 分钟。
const envTtl = Number(process.env.NOTION_CACHE_TTL_SECONDS)
const cacheTime =
  Number.isFinite(envTtl) && envTtl > 0 ? envTtl : BLOG.isProd ? 10 * 60 : 120 * 60

export async function getCache(key, options) {
  return await cache.get(key)
}

export async function setCache(key, data, customCacheTime) {
  await cache.put(key, data, (customCacheTime || cacheTime) * 1000)
}

export async function delCache(key) {
  await cache.del(key)
}

export default { getCache, setCache, delCache }
