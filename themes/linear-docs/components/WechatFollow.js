/**
 * WeChat official-account follow card for the documentation rail.
 *
 * The QR code is the account owner's own 430px export, copied byte-for-byte to
 * `public/images/wechat/guanqi-marketing.jpg`. The image links to that same
 * local file so the full-size original can be opened in a new tab. Nothing here
 * makes an external request or reads account/unlock/payment/statistics state.
 */
const QR_SRC = '/images/wechat/guanqi-marketing.jpg'

const WechatFollow = () => (
  <div className='ld-wechat'>
    <div className='ld-wechat-label'>关注公众号</div>
    <div className='ld-wechat-name'>观棋marketing</div>
    <a
      className='ld-wechat-qr'
      href={QR_SRC}
      target='_blank'
      rel='noopener noreferrer'
      aria-label='查看观棋marketing公众号二维码原图（新窗口打开）'>
      <img
        src={QR_SRC}
        width={430}
        height={430}
        alt='观棋marketing 微信公众号二维码'
        loading='lazy'
      />
    </a>
    <p className='ld-wechat-hint'>微信扫码关注 / 长按识别</p>
  </div>
)

export default WechatFollow
