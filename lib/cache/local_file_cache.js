import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import { hashForCachePath } from './cache_key_path'
import { getNotionCacheRoot } from './build_session'

const CACHE_DIR = path.join(getNotionCacheRoot(), 'data')

// 没有显式 customCacheTime 时，文件缓存原本会写入 expireTime: null（永不过期），
// 导致本地改完 Notion 内容后站点一直读旧数据，只能手动删缓存。
// 这里允许用 NOTION_CACHE_TTL_SECONDS 给一个默认 TTL。
const DEFAULT_TTL_SECONDS = Number(process.env.NOTION_CACHE_TTL_SECONDS)

function ensureCacheDir() {
  fs.mkdirSync(CACHE_DIR, { recursive: true })
}

function getCacheFilePath(key) {
  const fileName = `${hashForCachePath(key)}.json`
  return path.join(CACHE_DIR, fileName)
}

function readCacheEntry(cacheFile) {
  try {
    if (!fs.existsSync(cacheFile)) {
      return null
    }

    const raw = fs.readFileSync(cacheFile, 'utf8')
    if (!raw) {
      return null
    }

    return JSON.parse(raw)
  } catch (error) {
    console.error('[FileCache] Failed to read cache entry', cacheFile, error.message)
    return null
  }
}

export function getCache(key) {
  const cacheFile = getCacheFilePath(key)
  const entry = readCacheEntry(cacheFile)
  if (!entry) return null

  if (entry.expireTime && entry.expireTime <= Date.now()) {
    try {
      fs.rmSync(cacheFile, { force: true })
    } catch {}
    return null
  }

  return entry.value ?? null
}

/**
 * Persist one cache key per file so concurrent workers never overwrite
 * unrelated cache entries during a shared build.
 */
export function setCache(key, data, customCacheTime) {
  ensureCacheDir()
  const cacheFile = getCacheFilePath(key)
  const ttl =
    Number.isFinite(customCacheTime) && customCacheTime > 0
      ? customCacheTime
      : Number.isFinite(DEFAULT_TTL_SECONDS) && DEFAULT_TTL_SECONDS > 0
        ? DEFAULT_TTL_SECONDS
        : null
  const expireTime = ttl ? Date.now() + ttl * 1000 : null

  const payload = {
    key,
    expireTime,
    updatedAt: Date.now(),
    value: data
  }

  const tempFile = `${cacheFile}.${process.pid}.${randomUUID()}.tmp`

  try {
    fs.writeFileSync(tempFile, JSON.stringify(payload))
    fs.renameSync(tempFile, cacheFile)
  } catch (error) {
    fs.rmSync(tempFile, { force: true })
    throw error
  }
}

export function delCache(key) {
  const cacheFile = getCacheFilePath(key)
  fs.rmSync(cacheFile, { force: true })
}

export function cleanCache() {
  fs.rmSync(CACHE_DIR, { recursive: true, force: true })
  ensureCacheDir()
}

const LocalFileCache = { getCache, setCache, delCache, cleanCache }

export default LocalFileCache
