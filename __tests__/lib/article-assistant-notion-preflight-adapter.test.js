const {
  FAILURE_CODE,
  FAILURE_TEXT,
  TRANSPORT_KIND,
  VERIFIED_SOURCE,
  createNotionPreflightAdapter,
  inspectSchemaPreflight
} = require('@/lib/article-assistant/notion-preflight-adapter')
const { resolveMapping } = require('@/scripts/publish-articles/lib/mapping')

/**
 * 全部测试离线：只注入 fake client / fake schema，不 require @notionhq/client、
 * 不读取 env、不发网络。fake client 计数 databases.retrieve 的调用次数。
 */

const DATABASE_ID = 'db-fixture-0001'
const TOKEN_LEAK = 'secret-token-DO-NOT-LEAK'
const BODY_LEAK = '正文里的机密段落-DO-NOT-LEAK'

const MAPPING_OVERRIDES = {
  title: 'title',
  slug: 'slug',
  summary: 'summary',
  category: 'category',
  tags: 'tags',
  date: 'date',
  status: '状态',
  type: '类型'
}

function buildValidFixture() {
  const { mapping, values } = resolveMapping({
    status: '状态',
    type: '类型'
  })
  // 显式 fixture 映射：覆盖面由本测试自带，不依赖默认值即真实目标库。
  const fixtureMapping = Object.assign({}, mapping, MAPPING_OVERRIDES)
  return { mapping: fixtureMapping, values }
}

function fixtureDatabase(overrides = {}) {
  return Object.assign(
    {
      id: DATABASE_ID,
      object: 'database',
      properties: {
        title: { id: 'title', name: 'title', type: 'title' },
        slug: { id: 'slug', name: 'slug', type: 'rich_text' },
        summary: { id: 'summary', name: 'summary', type: 'rich_text' },
        category: {
          id: 'category',
          name: 'category',
          type: 'select',
          select: { options: [{ name: '技术' }, { name: '营销' }] }
        },
        tags: {
          id: 'tags',
          name: 'tags',
          type: 'multi_select',
          multi_select: { options: [{ name: '创业' }] }
        },
        date: { id: 'date', name: 'date', type: 'date' },
        状态: {
          id: '状态',
          name: '状态',
          type: 'select',
          select: { options: [{ name: 'Draft' }, { name: 'Published' }] }
        },
        类型: {
          id: '类型',
          name: '类型',
          type: 'select',
          select: { options: [{ name: 'Post' }] }
        }
      }
    },
    overrides
  )
}

function createFakeClient(responder) {
  const retrieve = jest.fn(() => {
    if (typeof responder === 'function') return responder()
    return Promise.resolve(responder)
  })
  return {
    databases: { retrieve },
    retrieve,
    // 明确不提供任何写入方法：若适配层误用写入会在测试中表现为不存在。
    pages: { create: jest.fn() },
    blocks: { children: { append: jest.fn() } }
  }
}

function baseArticle() {
  return {
    frontmatter: {
      title: 'fixture 标题',
      slug: 'fixture-slug',
      summary: 'fixture 摘要',
      category: '技术',
      tags: ['创业'],
      date: '2026-01-02',
      status: 'draft',
      type: 'post'
    }
  }
}

function authorizedInput(extra = {}) {
  const { mapping, values } = buildValidFixture()
  return Object.assign(
    {
      authorized: true,
      databaseId: DATABASE_ID,
      mapping,
      values,
      article: baseArticle(),
      schemaAllowlist: null
    },
    extra
  )
}

function expectNoReadiness(result) {
  expect(result.publishReady).toBe(false)
  expect(result.remoteVerified).toBe(false)
  expect(result.notionWritten).toBe(false)
  expect(result.transport).toBe(TRANSPORT_KIND)
  expect(result.verifiedSource).toBe(VERIFIED_SOURCE)
}

describe('article assistant notion preflight adapter (read-only fixture)', () => {
  test('never invokes the client without explicit authorization or a client', async () => {
    const client = createFakeClient(fixtureDatabase())

    // 未授权：即便有 client 也不调用。
    const unauthorized = await inspectSchemaPreflight(
      authorizedInput({ authorized: false, client })
    )
    expect(unauthorized.ok).toBe(false)
    expect(unauthorized.code).toBe(FAILURE_CODE.unauthorized)
    expect(client.retrieve).not.toHaveBeenCalled()

    // authorized 缺失（undefined）同样失败关闭。
    const omitted = authorizedInput({ client })
    delete omitted.authorized
    const missingFlag = await inspectSchemaPreflight(omitted)
    expect(missingFlag.code).toBe(FAILURE_CODE.unauthorized)
    expect(client.retrieve).not.toHaveBeenCalled()

    // 已授权但没有 client：缺 client 时不调用任何东西。
    const noClient = await inspectSchemaPreflight(authorizedInput())
    expect(noClient.ok).toBe(false)
    expect(noClient.code).toBe(FAILURE_CODE.missing_client)
    expect(client.retrieve).not.toHaveBeenCalled()

    // 非 boolean 的 authorized 不算授权。
    const truthyString = await inspectSchemaPreflight(
      authorizedInput({ authorized: 'yes', client })
    )
    expect(truthyString.code).toBe(FAILURE_CODE.unauthorized)
    expect(client.retrieve).not.toHaveBeenCalled()
  })

  test('authorized fixture retrieves schema exactly once and sanitizes outward flags', async () => {
    const client = createFakeClient(fixtureDatabase())
    const result = await inspectSchemaPreflight(authorizedInput({ client }))

    expect(client.retrieve).toHaveBeenCalledTimes(1)
    expect(client.retrieve).toHaveBeenCalledWith({ database_id: DATABASE_ID })

    expect(result.ok).toBe(true)
    expect(result.status).toBe('schema_checked')
    expect(result.code).toBe('notion_preflight.ok')
    // 即使 preflight 内部 source:'live' 会置 remoteVerified=true，对外必须为 false。
    expectNoReadiness(result)
    // 提取到 schema：只保留 { type, options? }，不含 id/name/color 之类。
    expect(result.properties).toEqual({
      title: { type: 'title' },
      slug: { type: 'rich_text' },
      summary: { type: 'rich_text' },
      category: { type: 'select', options: ['技术', '营销'] },
      tags: { type: 'multi_select', options: ['创业'] },
      date: { type: 'date' },
      状态: { type: 'select', options: ['Draft', 'Published'] },
      类型: { type: 'select', options: ['Post'] }
    })
    expect(result.payloadVerified).toBe(true)
    expect(Array.isArray(result.diagnostics)).toBe(true)
    // 不出现任何写 API 调用。
    expect(client.pages.create).not.toHaveBeenCalled()
    expect(client.blocks.children.append).not.toHaveBeenCalled()
  })

  test('schema errors fail closed and keep sanitized diagnostics', async () => {
    // 目标列类型错误 + 缺列：preflight 应产出 error，适配层 ok=false。
    const brokenDb = fixtureDatabase()
    brokenDb.properties.slug = { id: 'slug', name: 'slug', type: 'title' }
    delete brokenDb.properties.summary
    const client = createFakeClient(brokenDb)

    const result = await inspectSchemaPreflight(authorizedInput({ client }))

    expect(client.retrieve).toHaveBeenCalledTimes(1)
    expect(result.ok).toBe(false)
    expect(result.status).toBe('blocked')
    expect(result.code).toBe(FAILURE_CODE.preflight_rejected)
    expect(result.message).toBe(FAILURE_TEXT.preflight_rejected)
    expectNoReadiness(result)
    expect(result.diagnostics.some(d => d.severity === 'error')).toBe(true)
    // diagnostics 字段被白名单裁剪。
    for (const d of result.diagnostics) {
      expect(
        Object.keys(d).every(k =>
          [
            'severity',
            'code',
            'file',
            'line',
            'message',
            'suggestion'
          ].includes(k)
        )
      ).toBe(true)
    }
  })

  test('remote fetch exception with secret/body is not leaked', async () => {
    const client = createFakeClient(() =>
      Promise.reject(
        new Error(`401 unauthorized token=${TOKEN_LEAK} body=${BODY_LEAK}`)
      )
    )

    const result = await inspectSchemaPreflight(authorizedInput({ client }))

    expect(client.retrieve).toHaveBeenCalledTimes(1)
    expect(result.ok).toBe(false)
    expect(result.code).toBe(FAILURE_CODE.preflight_exception)
    expect(result.message).toBe(FAILURE_TEXT.preflight_exception)
    // 仅携带稳定分类 code（preflight 原始 code 白名单），不回显原始错误。
    expect([
      'preflight.remote-fetch-failed',
      FAILURE_CODE.preflight_exception
    ]).toContain(result.reason)
    expectNoReadiness(result)

    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain(TOKEN_LEAK)
    expect(serialized).not.toContain(BODY_LEAK)
    expect(serialized).not.toContain('token=')
  })

  test('validateSchemaRejects client that throws a non-whitelisted error object', async () => {
    const client = createFakeClient(() => {
      throw new Error(`weird failure body=${BODY_LEAK}`)
    })

    const result = await inspectSchemaPreflight(authorizedInput({ client }))
    expect(result.code).toBe(FAILURE_CODE.preflight_exception)
    expect(JSON.stringify(result)).not.toContain(BODY_LEAK)
    // 不重新抛出。
  })

  test('never reports publish readiness and never calls write APIs', async () => {
    const client = createFakeClient(fixtureDatabase())
    const ok = await inspectSchemaPreflight(authorizedInput({ client }))
    expectNoReadiness(ok)
    expect(ok.publishReady).toBe(false)

    // 通过工厂注入 client 的路径同样只读、可发布恒 false。
    const client2 = createFakeClient(fixtureDatabase())
    const adapter = createNotionPreflightAdapter({ client: client2 })
    expect(adapter.hasClient).toBe(true)
    expect(adapter.transport).toBe(TRANSPORT_KIND)
    const viaFactory = await adapter.inspect({
      authorized: true,
      databaseId: DATABASE_ID,
      ...buildValidFixture(),
      article: baseArticle()
    })
    expect(client2.retrieve).toHaveBeenCalledTimes(1)
    expectNoReadiness(viaFactory)
    expect(client2.pages.create).not.toHaveBeenCalled()
    expect(client2.blocks.children.append).not.toHaveBeenCalled()
  })

  test('validates required inputs before touching the client', async () => {
    const client = createFakeClient(fixtureDatabase())

    const badDb = await inspectSchemaPreflight(
      authorizedInput({ client, databaseId: '' })
    )
    expect(badDb.code).toBe(FAILURE_CODE.invalid_database_id)

    const badMapping = await inspectSchemaPreflight(
      authorizedInput({ client, mapping: null })
    )
    expect(badMapping.code).toBe(FAILURE_CODE.invalid_mapping)

    const badArticle = await inspectSchemaPreflight(
      authorizedInput({ client, article: {} })
    )
    expect(badArticle.code).toBe(FAILURE_CODE.invalid_article)

    const badClient = await inspectSchemaPreflight(
      authorizedInput({ client: { databases: {} } })
    )
    expect(badClient.code).toBe(FAILURE_CODE.invalid_client)

    expect(client.retrieve).not.toHaveBeenCalled()
  })
})
