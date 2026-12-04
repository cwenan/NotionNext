/**
 * 工具导航的数据源。
 *
 * 收录标准：
 * - 真实存在、长期可访问的站点（新增条目前请先确认域名可打开）
 * - 优先收录行业里被普遍引用的那一个，而不是同类里最便宜的
 * - 每条只写「它最适合解决什么问题」，不写营销话术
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
  }
]

export default TOOL_GROUPS
