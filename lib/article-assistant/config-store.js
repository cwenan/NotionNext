'use strict'

const fs = require('fs')
const path = require('path')

/**
 * Local-only configuration for the article assistant.
 *
 * The file lives under .state/ (git-ignored) and contains only the explicitly
 * configured article root. Credentials and remote service settings are not
 * part of this store.
 */

const CONFIG_VERSION = 1
const MAX_CONFIG_BYTES = 8 * 1024
const DEFAULT_STATE_DIR = path.join(
  process.cwd(),
  '.state',
  'article-assistant'
)

let stateDir = DEFAULT_STATE_DIR

function setStateDirForTests(dir) {
  stateDir = dir
}

function resetStateDirForTests() {
  stateDir = DEFAULT_STATE_DIR
}

function getConfigPath() {
  return path.join(stateDir, 'config.json')
}

function emptyConfig(extra = {}) {
  return {
    version: CONFIG_VERSION,
    root: null,
    exists: false,
    invalid: false,
    ...extra
  }
}

async function readConfig() {
  const file = getConfigPath()
  let source
  try {
    const stat = await fs.promises.lstat(file)
    if (!stat.isFile() || stat.isSymbolicLink()) {
      return emptyConfig({ exists: true, invalid: true })
    }
    if (stat.size > MAX_CONFIG_BYTES) {
      return emptyConfig({ exists: true, invalid: true })
    }
    source = await fs.promises.readFile(file, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return emptyConfig()
    return emptyConfig({ exists: true, invalid: true })
  }

  let parsed
  try {
    parsed = JSON.parse(source)
  } catch (error) {
    return emptyConfig({ exists: true, invalid: true })
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return emptyConfig({ exists: true, invalid: true })
  }
  if (parsed.version !== CONFIG_VERSION) {
    return emptyConfig({ exists: true, invalid: true })
  }
  if (parsed.root !== null && typeof parsed.root !== 'string') {
    return emptyConfig({ exists: true, invalid: true })
  }
  if (typeof parsed.root === 'string' && parsed.root.trim() === '') {
    return emptyConfig({ exists: true, invalid: true })
  }

  return {
    version: CONFIG_VERSION,
    root: parsed.root || null,
    exists: true,
    invalid: false
  }
}

async function writeConfig(root) {
  if (root !== null && (typeof root !== 'string' || root.trim() === '')) {
    throw new Error('writeConfig requires an absolute root path or null')
  }

  await fs.promises.mkdir(stateDir, { recursive: true, mode: 0o700 })
  const file = getConfigPath()
  const payload = `${JSON.stringify({ version: CONFIG_VERSION, root }, null, 2)}\n`
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`

  await fs.promises.writeFile(temp, payload, { encoding: 'utf8', mode: 0o600 })
  try {
    await fs.promises.rename(temp, file)
  } catch (error) {
    try {
      await fs.promises.unlink(temp)
    } catch (cleanupError) {
      // Best-effort cleanup only; never mask the original write failure.
    }
    throw error
  }
}

module.exports = {
  CONFIG_VERSION,
  MAX_CONFIG_BYTES,
  getConfigPath,
  readConfig,
  resetStateDirForTests,
  setStateDirForTests,
  writeConfig
}
