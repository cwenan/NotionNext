import { siteConfig } from '@/lib/config'
import { useGlobal } from '@/lib/global'
import dynamic from 'next/dynamic'
import Image from 'next/image'
import { useRouter } from 'next/router'
import { useEffect, useId, useRef, useState } from 'react'

const QrCode = dynamic(() => import('@/components/QrCode'), { ssr: false })
const BASE_BUTTON_CLASS =
  'cursor-pointer rounded-full mx-1 w-8 h-8 flex items-center justify-center text-white'
// 统一图标样式：text-sm + leading-none(强制 line-height:1) 消除 baseline 偏移
const ICON_CLASS = 'text-sm leading-none'

// Inline WeChat brand glyph (Simple Icons, CC0) so the button never depends on
// an icon-font glyph being loaded or looking like two blurry overlapping dots.
const WechatIcon = () => (
  <svg
    viewBox='0 0 24 24'
    width='20'
    height='20'
    fill='currentColor'
    aria-hidden='true'
    focusable='false'
    style={{ display: 'block' }}>
    <path d='M8.691 2.188C3.891 2.188 0 5.476 0 9.53c0 2.212 1.17 4.203 3.002 5.55a.59.59 0 0 1 .213.665l-.39 1.48c-.019.07-.048.141-.048.213 0 .163.13.295.29.295a.326.326 0 0 0 .167-.054l1.903-1.114a.864.864 0 0 1 .717-.098 10.16 10.16 0 0 0 2.837.403c.276 0 .543-.027.811-.05-.857-2.578.157-4.972 1.932-6.446 1.703-1.415 3.882-1.98 5.853-1.838-.576-3.583-4.196-6.348-8.596-6.348zM5.785 5.991c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178A1.17 1.17 0 0 1 4.623 7.17c0-.651.52-1.18 1.162-1.18zm5.813 0c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178 1.17 1.17 0 0 1-1.162-1.178c0-.651.52-1.18 1.162-1.18zm5.34 2.867c-1.797-.052-3.746.512-5.28 1.786-1.72 1.428-2.687 3.72-1.78 6.22.942 2.453 3.666 4.229 6.884 4.229.826 0 1.622-.12 2.361-.336a.722.722 0 0 1 .598.082l1.584.926a.272.272 0 0 0 .14.047c.134 0 .24-.111.24-.247 0-.06-.023-.12-.038-.177l-.327-1.233a.582.582 0 0 1-.023-.156.49.49 0 0 1 .201-.398C23.024 18.48 24 16.82 24 14.98c0-3.21-2.931-5.837-6.656-6.088V8.89c-.135-.01-.27-.027-.407-.03zm-2.53 3.274c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.97-.982zm4.844 0c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.969-.982z' />
  </svg>
)

const SHARE_ICON_CLASS = {
  facebook: 'fab fa-facebook-f',
  messenger: 'fab fa-facebook-messenger',
  line: 'fab fa-line',
  reddit: 'fab fa-reddit-alien',
  email: 'fas fa-envelope',
  twitter: 'fab fa-x-twitter',
  telegram: 'fab fa-telegram-plane',
  whatsapp: 'fab fa-whatsapp',
  linkedin: 'fab fa-linkedin-in',
  pinterest: 'fab fa-pinterest-p',
  vkshare: 'fab fa-vk',
  okshare: 'fas fa-share-nodes',
  tumblr: 'fab fa-tumblr',
  livejournal: 'fas fa-book-open',
  mailru: 'fas fa-at',
  viber: 'fab fa-viber',
  workplace: 'fas fa-briefcase',
  weibo: 'fab fa-weibo',
  pocket: 'fas fa-bookmark',
  instapaper: 'fas fa-newspaper',
  hatena: 'fas fa-h',
  threads: 'fas fa-at'
}

const SHARE_BG_CLASS = {
  facebook: 'bg-blue-600',
  messenger: 'bg-indigo-500',
  line: 'bg-green-500',
  reddit: 'bg-orange-500',
  email: 'bg-gray-600',
  twitter: 'bg-black',
  telegram: 'bg-sky-500',
  whatsapp: 'bg-green-600',
  linkedin: 'bg-blue-700',
  pinterest: 'bg-red-600',
  vkshare: 'bg-blue-700',
  okshare: 'bg-orange-500',
  tumblr: 'bg-slate-700',
  livejournal: 'bg-amber-600',
  mailru: 'bg-cyan-600',
  viber: 'bg-purple-600',
  workplace: 'bg-blue-800',
  weibo: 'bg-red-500',
  pocket: 'bg-rose-600',
  instapaper: 'bg-zinc-700',
  hatena: 'bg-blue-500',
  threads: 'bg-zinc-900'
}

/**
 * @author https://github.com/txs
 * @param {*} param0
 * @returns
 */
const ShareButtons = ({ post, services: servicesOverride }) => {
  const router = useRouter()
  const [shareUrl, setShareUrl] = useState(siteConfig('LINK') + router.asPath)
  const title = post?.title || siteConfig('TITLE')
  const image = post?.pageCover
  const tags = post.tags || []
  const hashTags = tags.map(tag => `#${tag}`).join(',')
  const body =
    post?.title + ' | ' + title + ' ' + shareUrl + ' ' + post?.summary

  // Optional per-call override (e.g. a theme that only wants WeChat). Default
  // stays exactly the configured POSTS_SHARE_SERVICES list. Repeated entries in
  // an override are collapsed so a theme cannot render duplicate aria labels or
  // duplicate popover ids (no new config option involved).
  const services = Array.isArray(servicesOverride)
    ? Array.from(new Set(servicesOverride))
    : siteConfig('POSTS_SHARE_SERVICES').split(',')
  const titleWithSiteInfo = title + ' | ' + siteConfig('TITLE')
  const { locale } = useGlobal()
  const [qrCodeShow, setQrCodeShow] = useState(false)
  // Unique per instance so aria-controls stays valid even if a page renders
  // more than one ShareButtons (e.g. article body + floating share bar).
  const wechatPopoverId = useId()

  const copyUrl = () => {
    const decodedUrl = decodeURIComponent(shareUrl)
    navigator?.clipboard?.writeText(decodedUrl)
    alert(locale.COMMON.URL_COPIED + ' \n' + decodedUrl)
  }

  const openPopover = () => {
    setQrCodeShow(true)
  }
  const closePopover = () => {
    setQrCodeShow(false)
  }
  // Hover and focus are independent reasons to keep the popover visible. Track
  // both so a mouseleave while the button is still keyboard-focused (or a blur
  // while the pointer is still over the button) does not hide the QR code.
  const hoveredRef = useRef(false)
  const focusedRef = useRef(false)
  const closePopoverIfIdle = () => {
    if (!hoveredRef.current && !focusedRef.current) {
      closePopover()
    }
  }
  const handleWechatMouseEnter = () => {
    hoveredRef.current = true
    openPopover()
  }
  const handleWechatMouseLeave = () => {
    hoveredRef.current = false
    closePopoverIfIdle()
  }
  const handleWechatFocus = () => {
    focusedRef.current = true
    openPopover()
  }
  const handleWechatBlur = () => {
    focusedRef.current = false
    closePopoverIfIdle()
  }
  // Keyboard support: native <button> already turns Enter/Space into clicks,
  // but handle them here too so explicit key activation works everywhere.
  // Opening is idempotent (never toggles) so mouse-focus + click cannot cancel
  // the popover that focus just opened.
  const handleWechatKeyDown = event => {
    if (event.key === 'Escape') {
      closePopover()
    } else if (
      event.key === 'Enter' ||
      event.key === ' ' ||
      event.key === 'Spacebar'
    ) {
      openPopover()
    }
  }
  const openRedirectShare = base => {
    if (!shareUrl || typeof window === 'undefined') return
    window.open(
      `${base}${encodeURIComponent(shareUrl)}`,
      '_blank',
      'noopener,noreferrer'
    )
  }
  const openShareWindow = url => {
    if (!url || typeof window === 'undefined') return
    window.open(url, '_blank', 'noopener,noreferrer,width=760,height=640')
  }

  const buildShareUrl = service => {
    const encodedUrl = encodeURIComponent(shareUrl)
    const encodedTitle = encodeURIComponent(titleWithSiteInfo)
    const encodedBody = encodeURIComponent(body)
    const encodedImage = encodeURIComponent(image || '')
    const encodedHashTags = encodeURIComponent(hashTags)
    const appId = siteConfig('FACEBOOK_APP_ID') || ''

    switch (service) {
      case 'facebook':
        return `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}&hashtag=${encodedHashTags}`
      case 'messenger':
        return `https://www.facebook.com/dialog/send?app_id=${appId}&link=${encodedUrl}&redirect_uri=${encodedUrl}`
      case 'line':
        return `https://social-plugins.line.me/lineit/share?url=${encodedUrl}`
      case 'reddit':
        return `https://www.reddit.com/submit?url=${encodedUrl}&title=${encodedTitle}`
      case 'email':
        return `mailto:?subject=${encodedTitle}&body=${encodedBody}`
      case 'twitter':
        return `https://twitter.com/intent/tweet?url=${encodedUrl}&text=${encodedTitle}&hashtags=${encodeURIComponent(tags.join(','))}`
      case 'telegram':
        return `https://t.me/share/url?url=${encodedUrl}&text=${encodedTitle}`
      case 'whatsapp':
        return `https://api.whatsapp.com/send?text=${encodeURIComponent(`${titleWithSiteInfo} ${shareUrl}`)}`
      case 'linkedin':
        return `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`
      case 'pinterest':
        return `https://pinterest.com/pin/create/button/?url=${encodedUrl}&media=${encodedImage}&description=${encodedTitle}`
      case 'vkshare':
        return `https://vk.com/share.php?url=${encodedUrl}&image=${encodedImage}`
      case 'okshare':
        return `https://connect.ok.ru/offer?url=${encodedUrl}&title=${encodedTitle}`
      case 'tumblr':
        return `https://www.tumblr.com/widgets/share/tool?canonicalUrl=${encodedUrl}&title=${encodedTitle}&tags=${encodeURIComponent(tags.join(','))}`
      case 'livejournal':
        return `https://www.livejournal.com/update.bml?subject=${encodedTitle}&event=${encodedBody}`
      case 'mailru':
        return `https://connect.mail.ru/share?share_url=${encodedUrl}&title=${encodedTitle}`
      case 'viber':
        return `viber://forward?text=${encodeURIComponent(`${titleWithSiteInfo} ${shareUrl}`)}`
      case 'workplace':
        return `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}&quote=${encodedTitle}`
      case 'weibo':
        return `https://service.weibo.com/share/share.php?url=${encodedUrl}&title=${encodedTitle}&pic=${encodedImage}`
      case 'pocket':
        return `https://getpocket.com/edit?url=${encodedUrl}&title=${encodedTitle}`
      case 'instapaper':
        return `http://www.instapaper.com/edit?url=${encodedUrl}&title=${encodedTitle}`
      case 'hatena':
        return `https://b.hatena.ne.jp/add?mode=confirm&url=${encodedUrl}&title=${encodedTitle}`
      case 'threads':
        return `https://www.threads.net/intent/post?text=${encodeURIComponent(`${titleWithSiteInfo} ${shareUrl}`)}`
      default:
        return null
    }
  }

  const renderCommonShareButton = service => {
    const shareLink = buildShareUrl(service)
    if (!shareLink) return null
    const iconClass = SHARE_ICON_CLASS[service] || 'fas fa-share-alt'
    const bgClass = SHARE_BG_CLASS[service] || 'bg-gray-600'
    return (
      <button
        aria-label={service}
        key={service}
        onClick={() => openShareWindow(shareLink)}
        className={`${BASE_BUTTON_CLASS} ${bgClass}`}
        title={service}>
        <i className={`${iconClass} ${ICON_CLASS}`} />
      </button>
    )
  }
  useEffect(() => {
    setShareUrl(window.location.href)
  }, [])

  return (
    <>
      {services.map(singleService => {
        switch (singleService) {
          case 'facebook':
          case 'messenger':
          case 'line':
          case 'reddit':
          case 'email':
          case 'twitter':
          case 'telegram':
          case 'whatsapp':
          case 'linkedin':
          case 'pinterest':
          case 'vkshare':
          case 'okshare':
          case 'tumblr':
          case 'livejournal':
          case 'mailru':
          case 'viber':
          case 'workplace':
          case 'weibo':
          case 'pocket':
          case 'instapaper':
          case 'hatena':
          case 'threads':
            return renderCommonShareButton(singleService)
          case 'qq':
            return (
              <button
                aria-label={singleService}
                key={singleService}
                onClick={() =>
                  openShareWindow(
                    `http://connect.qq.com/widget/shareqq/index.html?url=${shareUrl}&sharesource=qzone&title=${title}&desc=${body}`
                  )
                }
                className={`${BASE_BUTTON_CLASS} bg-blue-600`}
                title={singleService}>
                <i className={`fab fa-qq ${ICON_CLASS}`} />
              </button>
            )
          case 'wechat':
            return (
              <button
                type='button'
                onMouseEnter={handleWechatMouseEnter}
                onMouseLeave={handleWechatMouseLeave}
                onFocus={handleWechatFocus}
                onBlur={handleWechatBlur}
                onClick={openPopover}
                onKeyDown={handleWechatKeyDown}
                aria-label={singleService}
                aria-expanded={qrCodeShow}
                aria-controls={wechatPopoverId}
                key={singleService}
                className={`${BASE_BUTTON_CLASS} w-10 h-10 md:w-8 md:h-8`}
                style={{ color: '#fff', backgroundColor: '#07c160' }}
                title={singleService}>
                <WechatIcon />
                <div className='absolute'>
                  <div
                    id={wechatPopoverId}
                    className={
                      (qrCodeShow ? 'opacity-100 ' : ' invisible opacity-0') +
                      ' z-40 absolute bottom-10 -left-10 bg-white shadow-xl transition-all duration-200 text-center'
                    }>
                    <div className='p-2 mt-1 w-28 h-28'>
                      {qrCodeShow && <QrCode value={shareUrl} />}
                    </div>
                    <span className='text-black font-semibold p-1 rounded-t-lg text-sm mx-auto mb-1'>
                      {locale.COMMON.SCAN_QR_CODE}
                    </span>
                  </div>
                </div>
              </button>
            )
          case 'link':
            return (
              <button
                aria-label={singleService}
                key={singleService}
                onClick={copyUrl}
                className={`${BASE_BUTTON_CLASS} bg-yellow-500`}
                title={singleService}>
                <i className={`fas fa-link ${ICON_CLASS}`} />
              </button>
            )
          case 'csdn':
            return (
              <button
                aria-label={singleService}
                key={singleService}
                onClick={() => openRedirectShare('https://link.csdn.net/?target=')}
                className='cursor-pointer rounded-full mx-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500'
                title={singleService}>
                <div
                  className='w-8 h-8 rounded-full flex items-center justify-center'
                  style={{ backgroundColor: '#ff6a00' }}>
                  <Image
                    src='/svg/csdn.svg'
                    alt='CSDN'
                    width={28}
                    height={28}
                    className='w-5 h-5'
                    loading='lazy'
                  />
                </div>
              </button>
            )
          case 'juejin':
            return (
              <button
                aria-label={singleService}
                key={singleService}
                onClick={() => openRedirectShare('https://link.juejin.cn/?target=')}
                className='cursor-pointer rounded-full mx-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500'
                title={singleService}>
                <div
                  className='w-8 h-8 rounded-full flex items-center justify-center'
                  style={{ backgroundColor: '#5dade2' }}>
                  <Image
                    src='/svg/juejin.svg'
                    alt='掘金'
                    width={24}
                    height={24}
                    className='w-5 h-5'
                    loading='lazy'
                  />
                </div>
              </button>
            )
          default:
            return <></>
        }
      })}
    </>
  )
}

export { WechatIcon }
export default ShareButtons
