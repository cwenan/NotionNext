import SmartLink from '@/components/SmartLink'

/**
 * Independent `/tools` landing page for the Linear Docs theme.
 *
 * This is intentionally a structural placeholder: it lists no tool, link or
 * provider because none has been configured yet. The only link is back to the
 * blog, so the page is never a dead end.
 */
const ToolsPlaceholder = ({ locale }) => {
  const title = locale?.NAV?.TOOLS || '工具导航'
  return (
    <main className='ld-content'>
      <div className='ld-article-col'>
        <div className='ld-page-head'>
          <div className='ld-eyebrow'>TOOLS</div>
          <h1>{title}</h1>
          <p>这里用于整理真正可用的工具入口。</p>
        </div>

        <section
          className='ld-tools-placeholder'
          aria-labelledby='ld-tools-empty-title'>
          <h2 id='ld-tools-empty-title'>工具入口待添加</h2>
          <p>
            当前尚未配置任何工具或外部链接，这一页只做结构占位。之后会在这里添加确认可用的工具入口。
          </p>
        </section>

        <SmartLink href='/' className='ld-tools-back'>
          返回博客首页
        </SmartLink>
      </div>
    </main>
  )
}

export default ToolsPlaceholder
