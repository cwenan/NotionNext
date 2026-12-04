import React, { useMemo } from 'react'
import css from '@/styles/article-assistant.module.css'
import { parseMarkdownPreview } from '@/lib/article-assistant/markdown-preview'

function renderInline(nodes) {
  return nodes.map((node, index) => {
    const key = `${node.type}-${index}`
    switch (node.type) {
      case 'text':
        return <React.Fragment key={key}>{node.text}</React.Fragment>
      case 'code':
        return (
          <code key={key} className={css.inlineCode}>
            {node.text}
          </code>
        )
      case 'strong':
        return <strong key={key}>{node.text}</strong>
      case 'em':
        return <em key={key}>{node.text}</em>
      case 'del':
        return <del key={key}>{node.text}</del>
      case 'link':
        return (
          <a
            key={key}
            href={node.href}
            target='_blank'
            rel='noopener noreferrer'
          >
            {node.text}
          </a>
        )
      case 'disabledLink':
        return (
          <span
            key={key}
            className={css.disabledLink}
            title='预览仅支持 http/https 链接'
          >
            {node.text}
          </span>
        )
      case 'image':
        return (
          <span
            key={key}
            className={css.previewImage}
            role='img'
            aria-label={`图片未加载：${node.alt || '无描述'}`}
          >
            <span className={css.previewImageLabel}>图片未加载</span>
            {node.alt ? <small>{node.alt}</small> : null}
          </span>
        )
      default:
        return null
    }
  })
}

function renderBlock(block, index) {
  const key = `${block.type}-${index}`
  switch (block.type) {
    case 'heading': {
      const level = Math.min(6, Math.max(1, block.level))
      const Tag = `h${level}`
      return <Tag key={key}>{renderInline(block.children)}</Tag>
    }
    case 'paragraph':
      return <p key={key}>{renderInline(block.children)}</p>
    case 'blockquote':
      return <blockquote key={key}>{renderInline(block.children)}</blockquote>
    case 'code':
      return (
        <div key={key} className={css.codeBlock}>
          <div className={css.codeLang}>{block.language || 'text'}</div>
          <pre>
            <code>{block.text}</code>
          </pre>
        </div>
      )
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul'
      const start = block.ordered ? block.start || 1 : undefined
      return (
        <Tag key={key} start={start}>
          {block.items.map((item, itemIndex) => (
            <li
              key={`${key}-item-${itemIndex}`}
              style={{ marginLeft: `${item.depth * 18}px` }}
            >
              {item.checked !== null ? (
                <span className={css.taskBox} aria-hidden='true'>
                  {item.checked ? '☑' : '☐'}
                </span>
              ) : null}
              {renderInline(item.children)}
            </li>
          ))}
        </Tag>
      )
    }
    case 'table':
      return (
        <div key={key} className={css.tableWrap}>
          <table>
            <thead>
              <tr>
                {block.headers.map((cell, cellIndex) => (
                  <th key={`${key}-h-${cellIndex}`}>{renderInline(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={`${key}-r-${rowIndex}`}>
                  {block.headers.map((_, cellIndex) => (
                    <td key={`${key}-c-${rowIndex}-${cellIndex}`}>
                      {renderInline(row[cellIndex] || [])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    case 'image':
      return (
        <span
          key={key}
          className={`${css.previewImage} ${css.previewImageBlock}`}
          role='img'
          aria-label={`图片未加载：${block.alt || '无描述'}`}
        >
          <span className={css.previewImageLabel}>图片未加载</span>
          {block.alt ? <small>{block.alt}</small> : null}
        </span>
      )
    case 'rawHtml':
      return (
        <div key={key} className={css.rawHtmlBlock}>
          <div className={css.rawHtmlLabel}>原始 HTML（仅显示，不执行）</div>
          <pre>
            <code>{block.text}</code>
          </pre>
        </div>
      )
    case 'hr':
      return <hr key={key} />
    default:
      return null
  }
}

export default function MarkdownPreview({ body }) {
  const blocks = useMemo(() => parseMarkdownPreview(body), [body])

  if (blocks.length === 0) {
    return <p className={css.previewEmpty}>正文为空。</p>
  }

  return (
    <div className={css.previewBody}>
      {blocks.map((block, index) => renderBlock(block, index))}
    </div>
  )
}
