import SmartLink from '@/components/SmartLink'
import { TOOL_GROUPS } from './toolsData'

/**
 * `/tools` 工具导航页。
 *
 * 内容全部来自 `toolsData.js`，组件本身不硬编码任何站点，方便以后增删。
 * 外链交给 SmartLink 处理——它会自动补上 target="_blank" 和
 * rel="noopener noreferrer"，这里不需要重复写。
 */
const ToolsDirectory = ({ locale }) => {
  const title = locale?.NAV?.TOOLS || '工具导航'

  return (
    <main className='ld-content'>
      <div className='ld-article-col'>
        <div className='ld-page-head'>
          <div className='ld-eyebrow'>TOOLS</div>
          <h1>{title}</h1>
          <p>做网站分析、竞品调研和内容选题时，真正会打开的那些站点。</p>
        </div>

        <nav className='ld-tools-toc' aria-label='工具分类'>
          {TOOL_GROUPS.map(group => (
            <a key={group.key} href={`#ld-tools-${group.key}`}>
              {group.title}
            </a>
          ))}
        </nav>

        {TOOL_GROUPS.map(group => (
          <section
            className='ld-tools-group'
            key={group.key}
            id={`ld-tools-${group.key}`}
            aria-labelledby={`ld-tools-${group.key}-title`}>
            <h2 id={`ld-tools-${group.key}-title`}>{group.title}</h2>
            {group.description && (
              <p className='ld-tools-group-desc'>{group.description}</p>
            )}
            <ul className='ld-tools-list'>
              {group.items.map(tool => (
                <li key={tool.url}>
                  <SmartLink href={tool.url} className='ld-tools-item'>
                    <span className='ld-tools-item-head'>
                      <span className='ld-tools-item-name'>{tool.name}</span>
                      {tool.domain && (
                        <span className='ld-tools-item-domain'>
                          {tool.domain}
                        </span>
                      )}
                    </span>
                    {tool.description && (
                      <span className='ld-tools-item-desc'>
                        {tool.description}
                      </span>
                    )}
                  </SmartLink>
                </li>
              ))}
            </ul>
          </section>
        ))}

        <SmartLink href='/' className='ld-tools-back'>
          返回博客首页
        </SmartLink>
      </div>
    </main>
  )
}

export default ToolsDirectory
