'use client'

import { useMemo, useState } from 'react'
import SmartLink from '@/components/SmartLink'
import { TOOL_GROUPS } from './toolsData'

/**
 * `/tools` 工具导航页。
 *
 * 内容全部来自 `toolsData.js`，组件本身不硬编码任何站点，方便以后增删。
 * 外链交给 SmartLink 处理——它会自动补上 target="_blank" 和
 * rel="noopener noreferrer"，这里不需要重复写。
 */
const cardLabel = name =>
  /^[A-Za-z]/.test(name) ? name.slice(0, 2).toUpperCase() : name.slice(0, 1)

const ToolsDirectory = ({ locale }) => {
  const [query, setQuery] = useState('')
  const title = locale?.NAV?.TOOLS || '工具导航'

  const total = useMemo(
    () => TOOL_GROUPS.reduce((sum, group) => sum + group.items.length, 0),
    []
  )

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return TOOL_GROUPS
    return TOOL_GROUPS.map(group => ({
      ...group,
      items: group.items.filter(tool =>
        [tool.name, tool.domain, tool.description]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(needle)
      )
    })).filter(group => group.items.length > 0)
  }, [query])

  const matched = groups.reduce((sum, group) => sum + group.items.length, 0)

  return (
    <main className='ld-tools-page'>
      <div className='ld-tools-shell'>
        <header className='ld-tools-hero'>
          <div className='ld-eyebrow'>TOOLS</div>
          <h1>{title}</h1>
          <p>做网站分析、竞品调研和内容选题时，真正会打开的那些站点。</p>

          <div className='ld-tools-search'>
            <svg
              className='ld-tools-search-icon'
              viewBox='0 0 20 20'
              aria-hidden='true'
              focusable='false'>
              <circle
                cx='8.5'
                cy='8.5'
                r='5.5'
                fill='none'
                stroke='currentColor'
                strokeWidth='1.6'
              />
              <path
                d='M12.5 12.5L17 17'
                fill='none'
                stroke='currentColor'
                strokeWidth='1.6'
                strokeLinecap='round'
              />
            </svg>
            <input
              type='search'
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder='搜索工具名、域名或用途…'
              aria-label='搜索工具'
            />
            {query && (
              <button
                type='button'
                className='ld-tools-search-clear'
                onClick={() => setQuery('')}
                aria-label='清空搜索'>
                ×
              </button>
            )}
          </div>

          <div className='ld-tools-stats' aria-live='polite'>
            <span>
              <strong>{query ? matched : total}</strong> 个工具
            </span>
            <span className='ld-tools-stats-dot'>·</span>
            <span>{TOOL_GROUPS.length} 个分类</span>
            <span className='ld-tools-stats-dot'>·</span>
            <span>点击直达官网</span>
          </div>
        </header>

        <nav className='ld-tools-toc' aria-label='工具分类'>
          {TOOL_GROUPS.map(group => (
            <a key={group.key} href={`#ld-tools-${group.key}`}>
              {group.title}
              <span className='ld-tools-toc-count'>{group.items.length}</span>
            </a>
          ))}
        </nav>

        {groups.length === 0 ? (
          <div className='ld-tools-empty'>没有匹配的工具，换个关键词试试。</div>
        ) : (
          groups.map(group => (
            <section
              className='ld-tools-group'
              key={group.key}
              id={`ld-tools-${group.key}`}
              aria-labelledby={`ld-tools-${group.key}-title`}>
              <div className='ld-tools-section-head'>
                <div>
                  <h2 id={`ld-tools-${group.key}-title`}>{group.title}</h2>
                  {group.description && (
                    <p className='ld-tools-group-desc'>{group.description}</p>
                  )}
                </div>
                <span className='ld-tools-count'>{group.items.length} 个</span>
              </div>
              <ul className='ld-tools-list'>
                {group.items.map(tool => (
                  <li key={tool.url}>
                    <SmartLink href={tool.url} className='ld-tools-card'>
                      <span className='ld-tools-card-top'>
                        <span className='ld-tools-logo' aria-hidden='true'>
                          {cardLabel(tool.name)}
                        </span>
                        <span className='ld-tools-card-id'>
                          <span className='ld-tools-card-name'>
                            {tool.name}
                          </span>
                          {tool.domain && (
                            <span className='ld-tools-card-domain'>
                              {tool.domain}
                            </span>
                          )}
                        </span>
                        <svg
                          className='ld-tools-card-arrow'
                          viewBox='0 0 16 16'
                          aria-hidden='true'
                          focusable='false'>
                          <path
                            d='M5 11L11 5M5.5 5H11v5.5'
                            fill='none'
                            stroke='currentColor'
                            strokeWidth='1.5'
                            strokeLinecap='round'
                            strokeLinejoin='round'
                          />
                        </svg>
                      </span>
                      {tool.description && (
                        <span className='ld-tools-card-desc'>
                          {tool.description}
                        </span>
                      )}
                    </SmartLink>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}

        <SmartLink href='/' className='ld-tools-back'>
          返回博客首页
        </SmartLink>
      </div>
    </main>
  )
}

export default ToolsDirectory
