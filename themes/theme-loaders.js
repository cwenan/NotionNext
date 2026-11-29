/**
 * 静态主题模块清单（不要改写成循环/工厂 + 模板字符串拼接）
 *
 * 为什么必须是字面量 import：
 * Next 的 react-loadable 编译转换只识别 `dynamic(() => import('<字面量>'))`，
 * 并在编译期注入 `loadableGenerated`（dev/服务端注入 modules 名单，生产注入
 * webpack 模块 id）。有了名单，服务端才会把主题 chunk 写进
 * `__NEXT_DATA__.dynamicIds`，浏览器在 hydrate 之前用 `__NEXT_PRELOADREADY`
 * 把它预载好。
 *
 * 反例：`dynamic(() => resolveThemeLayout(...))` 内部再用
 * `import(\`@/themes/${name}\`)` 拼路径 —— webpack 会把它当成 ContextModule，
 * Next 的插件明确不支持这类依赖，注入不了名单 → dynamicIds 为空 → 客户端首帧
 * 渲染不到主题，和 SSR 的主题标记对不上，报
 * "Hydration failed because the initial UI does not match what was rendered on the server."
 *
 * 维护：`themes/` 下新增主题目录后，在本文件追加一项 `base` / `layout`。
 * 未登记的主题会自动退回 themes/theme.js 里的动态解析路径（功能可用，但不预载）。
 */
import dynamic from 'next/dynamic'

/** 主题模块加载中的占位（非首页布局的 loading，保持原有视觉） */
export const LayoutLoading = () => (
  <div className='min-h-screen w-full bg-[#f6f6f1] dark:bg-black' />
)

/** 从主题模块里取具名导出，兼容 default 导出（与原 theme.js 的 getThemeExport 一致） */
export const pickThemeExport = (mod, exportName) => {
  if (mod?.[exportName]) return mod[exportName]
  if (mod?.default?.[exportName]) return mod.default[exportName]
  if (exportName === 'LayoutBase' && typeof mod?.default === 'function') {
    return mod.default
  }
  return null
}

/**
 * module -> 按 Base 布局解析顺序选组件：
 * 本主题 LayoutBase -> 本主题 LayoutSlug -> fallback（旧的跨主题解析）-> children。
 * fallback 由 theme.js 注入，渲染前剥离，不会传给主题布局本身。
 * 导出以便单测覆盖。
 */
export const createBaseSelector = mod => {
  const LayoutBase =
    pickThemeExport(mod, 'LayoutBase') || pickThemeExport(mod, 'LayoutSlug')
  const ThemeBaseSelector = ({ fallback, ...props }) => {
    if (LayoutBase) return <LayoutBase {...props} />
    const Fallback = fallback
    if (Fallback) return <Fallback {...props} />
    return <>{props.children}</>
  }
  ThemeBaseSelector.displayName = 'ThemeBaseSelector'
  return ThemeBaseSelector
}

/**
 * module -> 按 layoutName 选布局的调度组件。
 * layoutName / fallback 由 theme.js 注入，渲染前剥离，不会传给主题布局本身。
 * 主题内找不到该布局时退回 LayoutSlug；再找不到才用 fallback（旧的跨主题/空布局解析）。
 * 导出以便单测覆盖。
 */
export const createLayoutSelector = mod => {
  const ThemeLayoutSelector = ({ layoutName, fallback, ...props }) => {
    const Layout =
      pickThemeExport(mod, layoutName) || pickThemeExport(mod, 'LayoutSlug')
    if (Layout) return <Layout {...props} />
    const Fallback = fallback
    return Fallback ? <Fallback {...props} /> : null
  }
  ThemeLayoutSelector.displayName = 'ThemeLayoutSelector'
  return ThemeLayoutSelector
}

export const THEME_MODULES = {
  claude: {
    base: dynamic(() => import('@/themes/claude').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(
      () => import('@/themes/claude').then(createLayoutSelector),
      {
        ssr: true,
        loading: LayoutLoading
      }
    )
  },
  commerce: {
    base: dynamic(() => import('@/themes/commerce').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(
      () => import('@/themes/commerce').then(createLayoutSelector),
      {
        ssr: true,
        loading: LayoutLoading
      }
    )
  },
  endspace: {
    base: dynamic(() => import('@/themes/endspace').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(
      () => import('@/themes/endspace').then(createLayoutSelector),
      {
        ssr: true,
        loading: LayoutLoading
      }
    )
  },
  example: {
    base: dynamic(() => import('@/themes/example').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(
      () => import('@/themes/example').then(createLayoutSelector),
      {
        ssr: true,
        loading: LayoutLoading
      }
    )
  },
  fukasawa: {
    base: dynamic(() => import('@/themes/fukasawa').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(
      () => import('@/themes/fukasawa').then(createLayoutSelector),
      {
        ssr: true,
        loading: LayoutLoading
      }
    )
  },
  fuwari: {
    base: dynamic(() => import('@/themes/fuwari').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(
      () => import('@/themes/fuwari').then(createLayoutSelector),
      {
        ssr: true,
        loading: LayoutLoading
      }
    )
  },
  game: {
    base: dynamic(() => import('@/themes/game').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(() => import('@/themes/game').then(createLayoutSelector), {
      ssr: true,
      loading: LayoutLoading
    })
  },
  gitbook: {
    base: dynamic(() => import('@/themes/gitbook').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(
      () => import('@/themes/gitbook').then(createLayoutSelector),
      {
        ssr: true,
        loading: LayoutLoading
      }
    )
  },
  heo: {
    base: dynamic(() => import('@/themes/heo').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(() => import('@/themes/heo').then(createLayoutSelector), {
      ssr: true,
      loading: LayoutLoading
    })
  },
  hexo: {
    base: dynamic(() => import('@/themes/hexo').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(() => import('@/themes/hexo').then(createLayoutSelector), {
      ssr: true,
      loading: LayoutLoading
    })
  },
  landing: {
    base: dynamic(() => import('@/themes/landing').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(
      () => import('@/themes/landing').then(createLayoutSelector),
      {
        ssr: true,
        loading: LayoutLoading
      }
    )
  },
  'linear-docs': {
    base: dynamic(
      () => import('@/themes/linear-docs').then(createBaseSelector),
      {
        ssr: true
      }
    ),
    layout: dynamic(
      () => import('@/themes/linear-docs').then(createLayoutSelector),
      { ssr: true, loading: LayoutLoading }
    )
  },
  magzine: {
    base: dynamic(() => import('@/themes/magzine').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(
      () => import('@/themes/magzine').then(createLayoutSelector),
      {
        ssr: true,
        loading: LayoutLoading
      }
    )
  },
  matery: {
    base: dynamic(() => import('@/themes/matery').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(
      () => import('@/themes/matery').then(createLayoutSelector),
      {
        ssr: true,
        loading: LayoutLoading
      }
    )
  },
  medium: {
    base: dynamic(() => import('@/themes/medium').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(
      () => import('@/themes/medium').then(createLayoutSelector),
      {
        ssr: true,
        loading: LayoutLoading
      }
    )
  },
  movie: {
    base: dynamic(() => import('@/themes/movie').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(() => import('@/themes/movie').then(createLayoutSelector), {
      ssr: true,
      loading: LayoutLoading
    })
  },
  nav: {
    base: dynamic(() => import('@/themes/nav').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(() => import('@/themes/nav').then(createLayoutSelector), {
      ssr: true,
      loading: LayoutLoading
    })
  },
  next: {
    base: dynamic(() => import('@/themes/next').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(() => import('@/themes/next').then(createLayoutSelector), {
      ssr: true,
      loading: LayoutLoading
    })
  },
  nobelium: {
    base: dynamic(() => import('@/themes/nobelium').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(
      () => import('@/themes/nobelium').then(createLayoutSelector),
      {
        ssr: true,
        loading: LayoutLoading
      }
    )
  },
  opc: {
    base: dynamic(() => import('@/themes/opc').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(() => import('@/themes/opc').then(createLayoutSelector), {
      ssr: true,
      loading: LayoutLoading
    })
  },
  photo: {
    base: dynamic(() => import('@/themes/photo').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(() => import('@/themes/photo').then(createLayoutSelector), {
      ssr: true,
      loading: LayoutLoading
    })
  },
  plog: {
    base: dynamic(() => import('@/themes/plog').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(() => import('@/themes/plog').then(createLayoutSelector), {
      ssr: true,
      loading: LayoutLoading
    })
  },
  proxio: {
    base: dynamic(() => import('@/themes/proxio').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(
      () => import('@/themes/proxio').then(createLayoutSelector),
      {
        ssr: true,
        loading: LayoutLoading
      }
    )
  },
  simple: {
    base: dynamic(() => import('@/themes/simple').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(
      () => import('@/themes/simple').then(createLayoutSelector),
      {
        ssr: true,
        loading: LayoutLoading
      }
    )
  },
  starter: {
    base: dynamic(() => import('@/themes/starter').then(createBaseSelector), {
      ssr: true
    }),
    layout: dynamic(
      () => import('@/themes/starter').then(createLayoutSelector),
      {
        ssr: true,
        loading: LayoutLoading
      }
    )
  },
  thoughtlite: {
    base: dynamic(
      () => import('@/themes/thoughtlite').then(createBaseSelector),
      {
        ssr: true
      }
    ),
    layout: dynamic(
      () => import('@/themes/thoughtlite').then(createLayoutSelector),
      { ssr: true, loading: LayoutLoading }
    )
  },
  typography: {
    base: dynamic(
      () => import('@/themes/typography').then(createBaseSelector),
      {
        ssr: true
      }
    ),
    layout: dynamic(
      () => import('@/themes/typography').then(createLayoutSelector),
      { ssr: true, loading: LayoutLoading }
    )
  }
}
