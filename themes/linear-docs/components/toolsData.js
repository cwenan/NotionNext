/**
 * 工具导航的数据源。
 *
 * 收录标准：
 * - 真实存在、长期可访问的站点（新增条目前请先确认域名可打开）
 * - 优先收录行业里被普遍引用的那一个，而不是同类里最便宜的
 * - 每条只写「它最适合解决什么问题」，不写营销话术
 *
 * 分组结构：前四组是通用能力（流量 / SEO / 国内数据 / 行业研究），
 * 后六组是按平台划分的专属工具（Telegram / YouTube / X / Reddit /
 * 小红书 / 抖音）。平台分组只收录与该平台强相关的工具，通用工具不放进来。
 *
 * 已经下线或改名的老牌站点不再收录：
 * - Alexa（alexa.com，2022 年 5 月关停）
 * - data.ai（原 App Annie，已并入 Sensor Tower，品牌停用）
 */

export const TOOL_GROUPS = [
  {
    key: 'traffic',
    title: '网站流量与竞品分析',
    description: '查一个站的真实体量、流量来源和竞争对手。',
    items: [
      {
        name: 'SimilarWeb',
        domain: 'similarweb.com',
        url: 'https://www.similarweb.com',
        description:
          '全球网站流量估算与竞品对比的行业基准，免费版可看月访问量、渠道构成和地域分布。'
      },
      {
        name: 'Semrush',
        domain: 'semrush.com',
        url: 'https://www.semrush.com',
        description:
          '流量、关键词、广告情报一体，竞品流量拆解做得最细，适合做完整的对手分析。'
      },
      {
        name: 'Ahrefs',
        domain: 'ahrefs.com',
        url: 'https://ahrefs.com',
        description:
          '外链数据最强的一家，站点权重（DR）和自然搜索流量估算被广泛引用。'
      },
      {
        name: '5118',
        domain: '5118.com',
        url: 'https://www.5118.com',
        description:
          '国内 SEO 数据平台，长尾词挖掘和行业词库是强项，做中文选题很实用。'
      },
      {
        name: '站长之家',
        domain: 'chinaz.com',
        url: 'https://www.chinaz.com',
        description: '国内老牌站长工具，权重、收录、备案信息可以一站查完。'
      },
      {
        name: '爱站网',
        domain: 'aizhan.com',
        url: 'https://www.aizhan.com',
        description: '查百度权重和关键词排名的常用站，国内看站基本都会开一下。'
      },
      {
        name: 'SpyFu',
        domain: 'spyfu.com',
        url: 'https://www.spyfu.com',
        description: '专查竞品投放了哪些关键词和广告，用来反推对手的付费策略。'
      },
      {
        name: 'SimilarSites',
        domain: 'similarsites.com',
        url: 'https://www.similarsites.com',
        description: '输入一个站就找出同类站点，做竞品拓源和选题参考很快。'
      }
    ]
  },
  {
    key: 'seo',
    title: 'SEO 与关键词',
    description: '挖词、看排名、找用户真实的提问。',
    items: [
      {
        name: 'Moz',
        domain: 'moz.com',
        url: 'https://moz.com',
        description: '老牌 SEO 工具，DA / PA 两个指标被行业当成通用尺子。'
      },
      {
        name: 'Majestic',
        domain: 'majestic.com',
        url: 'https://majestic.com',
        description:
          '专注外链分析，Trust Flow 与 Citation Flow 是它的特色指标。'
      },
      {
        name: 'Ubersuggest',
        domain: 'neilpatel.com',
        url: 'https://neilpatel.com/ubersuggest/',
        description: '轻量的关键词工具，免费额度足够日常查词和看趋势。'
      },
      {
        name: 'Serpstat',
        domain: 'serpstat.com',
        url: 'https://serpstat.com',
        description: '关键词、竞品、站内审计打包在一起，走性价比路线。'
      },
      {
        name: 'AnswerThePublic',
        domain: 'answerthepublic.com',
        url: 'https://answerthepublic.com',
        description: '把一个词扩展成用户真实提问，选题和内容框架规划用。'
      },
      {
        name: 'Google Search Console',
        domain: 'search.google.com',
        url: 'https://search.google.com/search-console',
        description:
          '官方数据源，真实的曝光、点击、收录情况和核心网页指标都看这里。'
      },
      {
        name: 'Google Trends',
        domain: 'trends.google.com',
        url: 'https://trends.google.com',
        description: '看一个词的热度趋势和地域差异，判断风口真伪。'
      }
    ]
  },
  {
    key: 'china',
    title: '国内内容与新媒体数据',
    description: '看公众号、短视频、电商和小红书上同行在做什么。',
    items: [
      {
        name: '百度指数',
        domain: 'index.baidu.com',
        url: 'https://index.baidu.com/v2/index.html',
        description: '百度搜索需求的官方口径，判断一个词在国内的热度。'
      },
      {
        name: '巨量算数',
        domain: 'trendinsight.oceanengine.com',
        url: 'https://trendinsight.oceanengine.com',
        description: '抖音、头条生态的内容与人群洞察，做短视频选题必看。'
      },
      {
        name: '新榜',
        domain: 'newrank.cn',
        url: 'https://www.newrank.cn',
        description: '公众号和视频号的内容榜单，看同行在写什么、什么在涨。'
      },
      {
        name: '蝉妈妈',
        domain: 'chanmama.com',
        url: 'https://www.chanmama.com',
        description: '抖音电商与达人数据分析，选品和找达人时用。'
      },
      {
        name: '飞瓜数据',
        domain: 'feigua.cn',
        url: 'https://www.feigua.cn',
        description: '抖音、快手、小红书多平台数据，拆解爆款内容。'
      },
      {
        name: '七麦数据',
        domain: 'qimai.cn',
        url: 'https://www.qimai.cn',
        description: 'App 榜单、下载与收入估算，看移动端产品的表现。'
      }
    ]
  },
  {
    key: 'market',
    title: '市场与行业研究',
    description: '写报告时找行业数据、市场规模和用户口径。',
    items: [
      {
        name: 'Statista',
        domain: 'statista.com',
        url: 'https://www.statista.com',
        description: '全球行业统计与图表库，写报告找引用来源的首选。'
      },
      {
        name: 'Sensor Tower',
        domain: 'sensortower.com',
        url: 'https://sensortower.com',
        description: '移动应用下载与收入估算，做出海和 App 竞品分析。'
      },
      {
        name: 'comScore',
        domain: 'comscore.com',
        url: 'https://www.comscore.com',
        description: '老牌数字受众测量，媒体和广告行业常用的标准口径。'
      },
      {
        name: 'QuestMobile',
        domain: 'questmobile.com.cn',
        url: 'https://www.questmobile.com.cn',
        description: '国内移动互联网用户规模与 App 渗透率报告。'
      },
      {
        name: '艾瑞咨询',
        domain: 'iresearch.com.cn',
        url: 'https://www.iresearch.com.cn',
        description: '国内互联网行业研究报告，做行业背景引用比较稳。'
      }
    ]
  },
  {
    key: 'telegram',
    title: 'Telegram 平台工具',
    description: '找频道、查数据、看广告投放，做 TG 渠道必备。',
    items: [
      {
        name: 'TGStat',
        domain: 'tgstat.com',
        url: 'https://tgstat.com',
        description: '老牌 Telegram 频道目录与数据分析，按国家和分类查频道体量与受众。'
      },
      {
        name: 'Telemetr',
        domain: 'telemetr.io',
        url: 'https://telemetr.io',
        description: '频道增长、互动率与广告素材分析，找投放渠道和监控竞品广告用。'
      },
      {
        name: 'Combot',
        domain: 'combot.org',
        url: 'https://combot.org',
        description: '群组管理与统计机器人，做社群自动化、成员分析和内容审核。'
      },
      {
        name: 'Telegram Ads',
        domain: 'ads.telegram.org',
        url: 'https://ads.telegram.org',
        description: 'Telegram 官方广告平台，直接在频道信息流里投放。'
      },
      {
        name: 'Telega.io',
        domain: 'telega.io',
        url: 'https://telega.io',
        description: 'Telegram 广告交易平台，按分类筛选频道自助买广告位。'
      }
    ]
  },
  {
    key: 'youtube',
    title: 'YouTube 平台工具',
    description: '选题、排名、粉丝与变现数据，做视频渠道用。',
    items: [
      {
        name: 'YouTube Studio',
        domain: 'studio.youtube.com',
        url: 'https://studio.youtube.com',
        description: '官方创作者后台，观看时长、流量来源与收益数据以这里为准。'
      },
      {
        name: 'vidIQ',
        domain: 'vidiq.com',
        url: 'https://vidiq.com',
        description: '关键词研究与竞品视频分析，选题和标题优化常用。'
      },
      {
        name: 'TubeBuddy',
        domain: 'tubebuddy.com',
        url: 'https://www.tubebuddy.com',
        description: '浏览器插件形式的 SEO 与 A/B 缩略图测试工具，适合日常运营。'
      },
      {
        name: 'Social Blade',
        domain: 'socialblade.com',
        url: 'https://socialblade.com',
        description: '查频道订阅与播放增长曲线的老牌站，看增长趋势很直观。'
      },
      {
        name: 'Playboard',
        domain: 'playboard.co',
        url: 'https://playboard.co',
        description: '按地区和时间维度看热门视频与创作者排行榜。'
      },
      {
        name: 'Viewstats',
        domain: 'viewstats.com',
        url: 'https://viewstats.com',
        description: '从爆款视频反推标题和缩略图规律，做内容拆解用。'
      }
    ]
  },
  {
    key: 'x',
    title: 'X（Twitter）平台工具',
    description: '排期、增长、受众洞察，做海外社媒运营用。',
    items: [
      {
        name: 'X Pro',
        domain: 'pro.x.com',
        url: 'https://pro.x.com',
        description: 'X 官方专业版客户端，多时间线、列表与监测流管理。'
      },
      {
        name: 'Tweet Hunter',
        domain: 'tweethunter.io',
        url: 'https://tweethunter.io',
        description: '找高互动推文模板、排期发布并追踪粉丝增长。'
      },
      {
        name: 'Hypefury',
        domain: 'hypefury.com',
        url: 'https://hypefury.com',
        description: '面向创作者的推文排期与自动转发工具，适合稳定输出。'
      },
      {
        name: 'Typefully',
        domain: 'typefully.com',
        url: 'https://typefully.com',
        description: '写作与排期一体的轻量工具，串 threads 的手感很好。'
      },
      {
        name: 'Followerwonk',
        domain: 'followerwonk.com',
        url: 'https://followerwonk.com',
        description: '分析粉丝画像、活跃时段与影响力，做受众研究。'
      },
      {
        name: 'Audiense',
        domain: 'audiense.com',
        url: 'https://www.audiense.com',
        description: '受众 intelligence 平台，按兴趣细分人群找目标圈层。'
      }
    ]
  },
  {
    key: 'reddit',
    title: 'Reddit 平台工具',
    description: '找痛点、监测话题、看社区数据，做用户调研用。',
    items: [
      {
        name: 'Reddit Ads',
        domain: 'ads.reddit.com',
        url: 'https://ads.reddit.com',
        description: 'Reddit 官方广告后台，按社区定向投放。'
      },
      {
        name: 'Subreddit Stats',
        domain: 'subredditstats.com',
        url: 'https://subredditstats.com',
        description: '查任意 subreddit 的订阅增长与热门帖子，判断社区活跃度。'
      },
      {
        name: 'Subreddit Signals',
        domain: 'subredditsignals.com',
        url: 'https://www.subredditsignals.com/',
        description: '按意图筛选 Reddit 上的求助帖，做潜在客户挖掘。'
      },
      {
        name: 'Awario',
        domain: 'awario.com',
        url: 'https://awario.com',
        description: '全网品牌提及监测，覆盖 Reddit 等论坛，跟进口碑与投诉。'
      }
    ]
  },
  {
    key: 'xiaohongshu',
    title: '小红书平台工具',
    description: '看笔记数据、达人投放与种草转化。',
    items: [
      {
        name: '千瓜数据',
        domain: 'qian-gua.com',
        url: 'https://www.qian-gua.com',
        description: '小红书数据分析老牌站，榜单、达人画像与竞品投放追踪。'
      },
      {
        name: '蒲公英',
        domain: 'pgy.xiaohongshu.com',
        url: 'https://pgy.xiaohongshu.com',
        description: '小红书官方博主合作平台，达人报价与投放走这里。'
      },
      {
        name: '灰豚数据',
        domain: 'huitun.com',
        url: 'https://www.huitun.com',
        description: '短视频与直播电商数据分析，覆盖小红书和抖音的内容表现。'
      },
      {
        name: '艺恩数据',
        domain: 'endata.com.cn',
        url: 'https://www.endata.com.cn',
        description: '内容营销与消费洞察平台，做种草效果复盘和行业研究。'
      }
    ]
  },
  {
    key: 'douyin',
    title: '抖音平台工具',
    description: '官方后台、达人星图与直播电商数据。',
    items: [
      {
        name: '抖音创作者中心',
        domain: 'creator.douyin.com',
        url: 'https://creator.douyin.com',
        description: '官方创作者后台，播放、互动与账号诊断看这里。'
      },
      {
        name: '巨量星图',
        domain: 'star.toutiao.com',
        url: 'https://star.toutiao.com',
        description: '抖音官方达人合作平台，找达人、看报价与投放效果。'
      },
      {
        name: '巨量引擎',
        domain: 'oceanengine.com',
        url: 'https://www.oceanengine.com',
        description: '抖音官方广告投放平台，信息流与搜索广告的主入口。'
      },
      {
        name: '新抖',
        domain: 'xd.newrank.cn',
        url: 'https://xd.newrank.cn',
        description: '新榜旗下抖音数据工具，看爆款视频、账号与直播带货表现。'
      },
      {
        name: '抖音电商罗盘',
        domain: 'compass.jinritemai.com',
        url: 'https://compass.jinritemai.com',
        description: '抖音电商官方数据后台，店铺流量、转化与商品表现。'
      }
    ]
  }
]

export default TOOL_GROUPS
