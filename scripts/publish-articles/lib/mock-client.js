'use strict'

/**
 * 内存 mock Notion client：只用于离线演示 push 编排/幂等逻辑，永不发起网络请求。
 */

function createInMemoryClient(options = {}) {
  const pages = new Map()
  let counter = 0
  let failCreate = options.failCreate || null
  let failAppend = options.failAppend || null

  function makeId() {
    counter++
    return `mock-page-${String(counter).padStart(4, '0')}`
  }

  return {
    pages: {
      create({ properties, children }) {
        if (failCreate) {
          const error = failCreate
          failCreate = null
          return Promise.reject(error)
        }
        const id = makeId()
        pages.set(id, {
          id,
          archived: false,
          properties,
          children: [...(children || [])]
        })
        return Promise.resolve({ id, archived: false })
      },
      update({ page_id, properties }) {
        const page = pages.get(page_id)
        if (!page) {
          const error = new Error(`mock page not found: ${page_id}`)
          error.status = 404
          return Promise.reject(error)
        }
        page.properties = { ...page.properties, ...properties }
        return Promise.resolve({ id: page_id, archived: page.archived })
      },
      retrieve({ page_id }) {
        const page = pages.get(page_id)
        if (!page) {
          const error = new Error(`mock page not found: ${page_id}`)
          error.status = 404
          return Promise.reject(error)
        }
        return Promise.resolve({ id: page_id, archived: page.archived })
      }
    },
    blocks: {
      children: {
        append({ block_id, children }) {
          if (failAppend) {
            const error = failAppend
            failAppend = null
            return Promise.reject(error)
          }
          const page = pages.get(block_id)
          if (!page) {
            const error = new Error(`mock page not found: ${block_id}`)
            error.status = 404
            return Promise.reject(error)
          }
          page.children.push(...children)
          return Promise.resolve({ results: children.map(() => ({})) })
        },
        list({ block_id }) {
          const page = pages.get(block_id)
          if (!page) {
            const error = new Error(`mock page not found: ${block_id}`)
            error.status = 404
            return Promise.reject(error)
          }
          return Promise.resolve({ results: page.children.map(() => ({})) })
        }
      }
    },
    __pages: pages
  }
}

module.exports = { createInMemoryClient }
