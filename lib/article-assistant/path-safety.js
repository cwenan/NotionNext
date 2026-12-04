'use strict'

const fs = require('fs')
const path = require('path')

const ARTICLE_FILE = 'article.md'
const MAX_ARTICLE_BYTES = 1024 * 1024
const MAX_ARTICLES = 200
const MAX_PATH_LENGTH = 4096
const MAX_DIR_NAME_LENGTH = 255

function isUncLike(value) {
  return typeof value === 'string' && /^[\\/]{2}/.test(value)
}

function checkAbsoluteLocalPath(input) {
  if (typeof input !== 'string') {
    return { ok: false, code: 'invalid_path', message: '路径必须是字符串。' }
  }
  if (!input || input.trim() === '') {
    return { ok: false, code: 'empty_path', message: '路径不能为空。' }
  }
  if (input.length > MAX_PATH_LENGTH) {
    return { ok: false, code: 'path_too_long', message: '路径过长。' }
  }
  if (input.includes('\0')) {
    return { ok: false, code: 'invalid_path', message: '路径包含非法字符。' }
  }
  if (!path.isAbsolute(input)) {
    return { ok: false, code: 'relative_path', message: '路径必须是绝对路径。' }
  }
  if (isUncLike(input)) {
    return {
      ok: false,
      code: 'unc_path',
      message: '不接受 UNC 或网络共享路径。'
    }
  }

  const normalized = path.normalize(input)
  if (isUncLike(normalized)) {
    return {
      ok: false,
      code: 'unc_path',
      message: '不接受 UNC 或网络共享路径。'
    }
  }

  const root = path.parse(normalized).root
  if (process.platform === 'win32') {
    if (!/^[A-Za-z]:\\$/.test(root)) {
      return {
        ok: false,
        code: 'unsupported_root',
        message: '只接受本机盘符路径。'
      }
    }
  } else if (root !== '/') {
    return {
      ok: false,
      code: 'unsupported_root',
      message: '只接受本机绝对路径。'
    }
  }

  return { ok: true, path: path.resolve(normalized) }
}

async function resolveExistingDirectory(input) {
  const checked = checkAbsoluteLocalPath(input)
  if (!checked.ok) return checked

  let real
  try {
    real = await fs.promises.realpath(checked.path)
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return { ok: false, code: 'not_found', message: '目录不存在。' }
    }
    return { ok: false, code: 'unreadable', message: '无法读取该目录。' }
  }

  const realChecked = checkAbsoluteLocalPath(real)
  if (!realChecked.ok) {
    return {
      ok: false,
      code: 'unsupported_root',
      message: '真实路径不是本机盘符目录。'
    }
  }

  let stat
  try {
    stat = await fs.promises.stat(realChecked.path)
  } catch (error) {
    return { ok: false, code: 'unreadable', message: '无法读取该目录。' }
  }
  if (!stat.isDirectory()) {
    return { ok: false, code: 'not_directory', message: '路径不是目录。' }
  }

  return { ok: true, root: path.resolve(realChecked.path) }
}

function isStrictlyInside(root, target) {
  if (typeof root !== 'string' || typeof target !== 'string') return false
  const relative = path.relative(root, target)
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  )
}

function isSafeDirName(name) {
  if (typeof name !== 'string') return false
  if (!name || name.length > MAX_DIR_NAME_LENGTH) return false
  if (name === '.' || name === '..') return false
  if (/[\\/]/.test(name)) return false
  if (name.includes('\0')) return false
  if (path.isAbsolute(name)) return false
  if (path.basename(name) !== name) return false
  return true
}

module.exports = {
  ARTICLE_FILE,
  MAX_ARTICLE_BYTES,
  MAX_ARTICLES,
  MAX_DIR_NAME_LENGTH,
  MAX_PATH_LENGTH,
  checkAbsoluteLocalPath,
  isSafeDirName,
  isStrictlyInside,
  isUncLike,
  resolveExistingDirectory
}
