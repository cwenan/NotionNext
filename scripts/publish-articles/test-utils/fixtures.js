'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')

const createdDirs = []

function quote(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function toYaml(frontmatter) {
  const lines = []
  for (const [key, value] of Object.entries(frontmatter)) {
    if (Array.isArray(value)) {
      if (value.length === 0) {
        lines.push(`${key}: []`)
      } else {
        lines.push(`${key}:`)
        for (const item of value) lines.push(`  - ${quote(item)}`)
      }
    } else if (value === null || value === undefined) {
      lines.push(`${key}:`)
    } else {
      lines.push(`${key}: ${quote(value)}`)
    }
  }
  return lines.join('\n')
}

const BASE_FRONTMATTER = {
  id: 'article-20261129-001',
  title: '测试文章标题',
  slug: 'test-article',
  summary: '这是一段用于列表页的摘要。',
  category: '营销',
  tags: ['创业', 'marketing'],
  date: '2026-11-29',
  status: 'draft',
  cover: 'assets/cover.jpg'
}

/**
 * 在系统临时目录创建单篇文章目录（测试专用，不写入仓库）。
 */
function makeArticle(options = {}) {
  const frontmatter = {
    ...BASE_FRONTMATTER,
    ...(options.frontmatter || {})
  }
  for (const key of options.removeFields || []) delete frontmatter[key]

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-articles-test-'))
  createdDirs.push(dir)
  // 真实约定是 <待发布根>/<一级子目录>/article.md；夹具直接在临时根下放 article.md 会
  // 让「相对一级目录名」不可推导。这里再下一层单级子目录，使 loadArticle 能像真实 CLI
  // 那样得到 relativeDir（夹具形态修正，不改变被测语义）。
  const articleDir = path.join(dir, path.basename(dir))
  fs.mkdirSync(path.join(articleDir, 'assets'), { recursive: true })

  const body =
    options.body === undefined
      ? '## 小节\n\n正文第一段。\n\n![示意图](assets/chart.png)\n\n*示意图说明*\n'
      : options.body
  const yaml = options.rawFrontmatter
    ? options.rawFrontmatter
    : toYaml(frontmatter)
  fs.writeFileSync(
    path.join(articleDir, 'article.md'),
    `---\n${yaml}\n---\n\n${body}`,
    'utf8'
  )

  const assets = options.assets || {
    'cover.jpg': 'cover-bytes',
    'chart.png': 'chart-bytes'
  }
  for (const [name, content] of Object.entries(assets)) {
    if (content === null) continue
    const target = path.join(articleDir, 'assets', name)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content)
  }

  return { dir: articleDir, articleFile: path.join(articleDir, 'article.md'), frontmatter, body }
}

function makeTempDir(prefix = 'publish-articles-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  createdDirs.push(dir)
  return dir
}

function writeJson(dir, name, value) {
  const file = path.join(dir, name)
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8')
  return file
}

function cleanup() {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop()
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch (error) {
      // 忽略清理失败
    }
  }
}

function collectOutput() {
  const out = []
  const err = []
  return {
    io: {
      out: text => out.push(text),
      err: text => err.push(text)
    },
    out: () => out.join(''),
    err: () => err.join('')
  }
}

/**
 * 尝试创建 symlink。Windows 未授权时返回 false（调用方明确跳过），
 * 不尝试绕过系统权限。
 */
function createSymlink(target, linkPath, type = 'file') {
  try {
    fs.symlinkSync(target, linkPath, type)
    return true
  } catch (error) {
    if (['EPERM', 'EACCES', 'UNKNOWN', 'ENOSYS'].includes(error.code)) {
      return false
    }
    throw error
  }
}

const SCHEMA_ALLOWLIST = {
  databaseId: '00000000-0000-0000-0000-000000000000',
  verifiedBy: 'user',
  properties: {
    title: { type: 'title' },
    slug: { type: 'rich_text' },
    summary: { type: 'rich_text' },
    category: { type: 'select', options: ['营销', '技术'] },
    tags: { type: 'multi_select', options: ['创业', 'marketing'] },
    date: { type: 'date' },
    status: { type: 'select', options: ['Draft', 'Published'] },
    type: { type: 'select', options: ['Post'] }
  }
}

module.exports = {
  BASE_FRONTMATTER,
  SCHEMA_ALLOWLIST,
  makeArticle,
  makeTempDir,
  writeJson,
  toYaml,
  cleanup,
  collectOutput,
  createSymlink
}
