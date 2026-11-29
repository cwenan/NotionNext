import { useGlobal } from '@/lib/global'
import { useState } from 'react'

/**
 * Minimal password gate for locked Notion posts. Mirrors the shared
 * ArticleLock semantics: the parent route passes `validPassword`, which checks
 * the password and, on success, unlocks the article.
 */
const Lock = ({ validPassword }) => {
  const { locale } = useGlobal()
  const [value, setValue] = useState('')
  const [error, setError] = useState(false)

  const submit = e => {
    e.preventDefault()
    const ok = validPassword?.(value)
    if (!ok) setError(true)
  }

  return (
    <form onSubmit={submit} style={{ marginTop: 32, maxWidth: 360 }}>
      <p className='ld-meta' style={{ marginTop: 0 }}>
        {locale?.COMMON?.ARTICLE_LOCK_TIPS || 'This article is locked'}
      </p>
      <div className='ld-search-form' style={{ marginTop: 12 }}>
        <input
          type='password'
          value={value}
          onChange={e => {
            setValue(e.target.value)
            if (error) setError(false)
          }}
          placeholder='密码 / password'
          aria-label={locale?.COMMON?.ARTICLE_LOCK_TIPS || 'Password'}
          style={{
            width: '100%',
            height: 32,
            padding: '0 10px',
            border: '1px solid var(--ld-line)',
            borderRadius: 8,
            font: 'inherit'
          }}
        />
        <button className='ld-pill-dark' type='submit'>
          {locale?.COMMON?.SUBMIT || 'Submit'}
        </button>
      </div>
      {error && (
        <p style={{ marginTop: 8, color: '#c0392b', fontSize: 13 }}>
          {locale?.COMMON?.PASSWORD_ERROR || 'Wrong password'}
        </p>
      )}
    </form>
  )
}

export default Lock
