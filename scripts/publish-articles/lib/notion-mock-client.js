'use strict'

/* eslint-disable @typescript-eslint/require-await -- 内存 mock 故意同步返回，调用方仍按 await 使用 */

const { cloneValue } = require('./notion-adapter')
const { schemaAllowlistToRemoteDatabase } = require('./preflight')

/**
 * v2 专用的内存 Notion mock。
 *
 * 它只模拟 SDK 形状与分页/块树，不会跨进程持久化，也不会访问网络。
 * 因此 CLI 每次调用都会得到全新的 mock；不能用它伪装“真实远端已恢复”。
 */

function mockError(status, message, code) {
  const error = new Error(message)
  if (status) error.status = status
  if (code) error.code = code
  return error
}

function normalizeSchema(options) {
  if (!options.schema) {
    return { id: options.databaseId || null, object: 'database', properties: {} }
  }
  if (options.schema.properties) {
    const hasRemoteShape = Object.values(options.schema.properties).some(
      property => property && property.type && property.id
    )
    if (hasRemoteShape && options.schema.object === 'database') {
      return cloneValue(options.schema)
    }
    return schemaAllowlistToRemoteDatabase(options.schema)
  }
  return { id: options.databaseId || null, object: 'database', properties: {} }
}

function createNotionMockClient(options = {}) {
  const pages = new Map()
  const blocksById = new Map()
  const containers = new Map()
  const parentOf = new Map()
  const database = normalizeSchema(options)
  const calls = { create: 0, append: 0, delete: 0, list: 0, retrieve: 0 }
  let pageCounter = 0
  let blockCounter = 0

  function nextPageId() {
    pageCounter++
    return `mock-page-${String(pageCounter).padStart(4, '0')}`
  }

  function nextBlockId() {
    blockCounter++
    return `mock-block-${String(blockCounter).padStart(4, '0')}`
  }

  function publicBlock(block) {
    const copy = cloneValue(block)
    const type = copy.type
    const payload = copy[type] || {}
    if (Array.isArray(payload.children)) delete payload.children
    copy[type] = payload
    const children = containers.get(block.id)
    copy.has_children = Boolean(children && children.length > 0)
    return copy
  }

  function materializeBlock(parentId, input) {
    if (!containers.has(parentId)) {
      throw mockError(404, `mock container not found: ${parentId}`)
    }
    const block = cloneValue(input)
    block.object = 'block'
    block.id = nextBlockId()
    block.created_time = new Date().toISOString()
    block.last_edited_time = block.created_time
    block.archived = false
    const type = block.type
    const payload = block[type] || {}
    const children = Array.isArray(payload.children) ? payload.children : []
    delete payload.children
    block[type] = payload
    block.has_children = children.length > 0
    blocksById.set(block.id, { block, children: [] })
    parentOf.set(block.id, parentId)
    containers.get(parentId).push(block)
    containers.set(block.id, [])
    for (const child of children) materializeBlock(block.id, child)
    return block
  }

  function addChildren(parentId, children) {
    const added = []
    for (const child of children || []) {
      added.push(materializeBlock(parentId, child))
    }
    return added
  }

  function failOptions(kind, suffix) {
    const capitalized = `${kind[0].toUpperCase()}${kind.slice(1)}`
    const names = [
      `fail${capitalized}${suffix}`,
      `${kind}${suffix}`
    ]
    for (const name of names) {
      if (options[name] !== undefined) return options[name]
    }
    return undefined
  }

  function maybeFail(kind, index, payload) {
    const at = failOptions(kind, 'At')
    if (at && index === at) {
      const error =
        failOptions(kind, 'Error') ||
        mockError(null, `${kind} injected failure`)
      throw error
    }
    const when = failOptions(kind, 'When')
    if (typeof when === 'function') {
      const error = when({ index, ...payload })
      if (error instanceof Error) throw error
    }
  }

  function findBlock(blockId) {
    const record = blocksById.get(blockId)
    if (!record) throw mockError(404, `mock block not found: ${blockId}`)
    return record
  }

  function removeFromContainer(parentId, blockId) {
    const list = containers.get(parentId)
    if (!list) return
    const index = list.findIndex(block => block.id === blockId)
    if (index >= 0) list.splice(index, 1)
  }

  const client = {
    databases: {
      async retrieve({ database_id }) {
        if (
          options.databaseId &&
          String(database_id) !== String(options.databaseId)
        ) {
          throw mockError(404, `mock database not found: ${database_id}`)
        }
        return cloneValue(database)
      }
    },
    pages: {
      async create({ parent, properties, children, cover }) {
        calls.create++
        maybeFail('create', calls.create, { parent, properties })
        if (!parent || !parent.database_id) {
          throw mockError(400, 'mock create missing parent.database_id')
        }
        if (
          options.databaseId &&
          String(parent.database_id) !== String(options.databaseId)
        ) {
          throw mockError(400, `mock create wrong database: ${parent.database_id}`)
        }
        const id = nextPageId()
        const page = {
          id,
          object: 'page',
          parent: cloneValue(parent),
          properties: cloneValue(properties || {}),
          cover: cover ? cloneValue(cover) : null,
          archived: false
        }
        pages.set(id, page)
        containers.set(id, [])
        addChildren(id, children)
        return { id, object: 'page', archived: false }
      },
      async update({ page_id, properties, cover }) {
        calls.retrieve++
        const page = pages.get(page_id)
        if (!page) throw mockError(404, `mock page not found: ${page_id}`)
        page.properties = { ...page.properties, ...cloneValue(properties || {}) }
        if (cover !== undefined) page.cover = cloneValue(cover)
        return cloneValue(page)
      },
      async retrieve({ page_id }) {
        calls.retrieve++
        const page = pages.get(page_id)
        if (!page) throw mockError(404, `mock page not found: ${page_id}`)
        return cloneValue(page)
      }
    },
    blocks: {
      async delete({ block_id }) {
        calls.delete++
        maybeFail('delete', calls.delete, { block_id })
        const record = findBlock(block_id)
        if (!record.block.archived) {
          record.block.archived = true
          const parentId = parentOf.get(block_id)
          if (parentId) removeFromContainer(parentId, block_id)
        }
        return { id: block_id, archived: true }
      },
      children: {
        async append({ block_id, children }) {
          calls.append++
          maybeFail('append', calls.append, { block_id, children })
          if (!containers.has(block_id)) {
            throw mockError(404, `mock container not found: ${block_id}`)
          }
          const added = addChildren(block_id, children)
          return {
            object: 'list',
            results: added.map(block => ({ id: block.id })),
            has_more: false,
            next_cursor: null
          }
        },
        async list({ block_id, page_size, start_cursor }) {
          calls.list++
          if (!containers.has(block_id)) {
            throw mockError(404, `mock container not found: ${block_id}`)
          }
          const list = containers
            .get(block_id)
            .filter(block => !block.archived)
          const size = page_size || 100
          const start = start_cursor
            ? Number(String(start_cursor).replace(/^cur-/, ''))
            : 0
          if (!Number.isFinite(start) || start < 0) {
            throw mockError(400, `mock invalid start_cursor: ${start_cursor}`)
          }
          const slice = list.slice(start, start + size)
          const next = start + size
          const hasMore = next < list.length
          return {
            object: 'list',
            results: slice.map(record => publicBlock(record)),
            has_more: hasMore,
            next_cursor: hasMore ? `cur-${next}` : null
          }
        }
      }
    },
    __pages: pages,
    __blocks: blocksById,
    __containers: containers,
    __calls: calls,
    __database: database
  }

  return client
}

module.exports = { createNotionMockClient, mockError }
