/* eslint-disable react/no-unknown-property */
import CONFIG from './config'
import { themeConsoleStyle } from '@/lib/themeConsoleStyle'

/**
 * Linear Docs theme styles.
 *
 * Ported from the user-approved visual baseline
 * (_project-ai/REVIEWS/linear-docs-theme-visual-baseline.md). Everything is
 * scoped to `#theme-linear-docs` so no other theme and no shared stylesheet is
 * touched.
 *
 * Font loading is theme-local: this component injects the only external
 * resource the theme creates — one Google Fonts stylesheet that pulls real
 * Inter (Latin) and Noto Sans SC (Chinese) woff2 subsets. The global FONT_URL
 * bootstrap in components/SEO.js is left exactly as it is. If the stylesheet
 * cannot be reached (offline), the stack falls back to system families with
 * identical geometry.
 */
const Style = () => {
  return (
    <style jsx global>{`
      #theme-linear-docs {
        --ld-bg: #ffffff;
        --ld-ink: #282a30;
        --ld-body: #3c4149;
        --ld-muted: #6f6e77;
        --ld-line: #e9e8ea;
        --ld-surface: #f9f8f9;
        --ld-control-line: rgba(0, 0, 0, 0.05);
        --ld-rail: 280px;
        --ld-topbar: 64px;
        --ld-radius-control: 999px;
        --ld-radius-row: 8px;
        --ld-radius-card: 12px;
        --ld-font:
          'Inter', 'Noto Sans SC', 'PingFang SC', 'Hiragino Sans GB',
          'Microsoft YaHei', 'Segoe UI', system-ui, sans-serif;

        color: var(--ld-ink);
        background: var(--ld-bg);
        font-family: var(--ld-font);
        font-size: 15px;
        line-height: 24px;
        letter-spacing: -0.011em;
        -webkit-font-smoothing: antialiased;
        text-rendering: optimizeLegibility;
      }

      #theme-linear-docs *,
      #theme-linear-docs *::before,
      #theme-linear-docs *::after {
        box-sizing: border-box;
      }

      /* the shared app sets html { overflow-x: hidden }; nothing here widens it */
      #theme-linear-docs {
        scroll-behavior: smooth;
        scroll-padding-top: 88px;
      }

      #theme-linear-docs ::selection {
        background: #e9e8ea;
      }

      #theme-linear-docs a {
        color: inherit;
      }

      #theme-linear-docs button {
        font: inherit;
        color: inherit;
      }

      #theme-linear-docs :focus-visible {
        outline: 2px solid var(--ld-ink);
        outline-offset: 2px;
        border-radius: 4px;
      }

      #theme-linear-docs [hidden] {
        display: none !important;
      }

      #theme-linear-docs .ld-sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0 0 0 0);
        white-space: nowrap;
        border: 0;
      }

      #theme-linear-docs .ld-skip {
        position: fixed;
        left: 12px;
        top: -60px;
        z-index: 100;
        padding: 8px 12px;
        background: var(--ld-ink);
        color: #fff;
        font-size: 13px;
        line-height: 20px;
        text-decoration: none;
        border-radius: 6px;
        transition: top 150ms ease;
      }
      #theme-linear-docs .ld-skip:focus {
        top: 10px;
      }

      /* ---------- left documentation rail ---------- */

      #theme-linear-docs .ld-sidebar {
        position: fixed;
        inset: 0 auto 0 0;
        z-index: 40;
        width: var(--ld-rail);
        display: flex;
        flex-direction: column;
        background: var(--ld-bg);
        border-right: 1px solid var(--ld-line);
      }

      #theme-linear-docs .ld-brandbar {
        position: relative;
        flex: none;
        height: var(--ld-topbar);
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 0 16px 0 24px;
        border-bottom: 1px solid var(--ld-line);
      }

      #theme-linear-docs .ld-brand {
        display: flex;
        align-items: center;
        gap: 12px;
        min-width: 0;
        text-decoration: none;
        color: var(--ld-ink);
      }

      #theme-linear-docs .ld-brand-icon {
        flex: none;
        width: 22px;
        height: 22px;
        object-fit: contain;
        border-radius: 6px;
      }

      #theme-linear-docs .ld-brand-name {
        font-size: 17px;
        line-height: 27.2px;
        font-weight: 510;
        letter-spacing: -0.012em;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      #theme-linear-docs .ld-icon-btn {
        flex: none;
        width: 32px;
        height: 32px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0;
        border: 1px solid var(--ld-control-line);
        border-radius: var(--ld-radius-control);
        background: var(--ld-bg);
        color: var(--ld-muted);
        cursor: pointer;
        text-decoration: none;
        transition:
          color 150ms ease,
          background-color 150ms ease;
      }
      #theme-linear-docs .ld-icon-btn:hover {
        color: var(--ld-ink);
        background: var(--ld-surface);
      }
      #theme-linear-docs .ld-icon-btn svg {
        width: 16px;
        height: 16px;
        display: block;
      }

      #theme-linear-docs .ld-search-btn {
        margin-left: auto;
      }

      #theme-linear-docs .ld-search-panel {
        position: absolute;
        left: 0;
        right: 0;
        top: var(--ld-topbar);
        z-index: 3;
        padding: 12px 16px;
        background: var(--ld-bg);
        border-bottom: 1px solid var(--ld-line);
      }

      #theme-linear-docs .ld-search-form {
        display: flex;
        gap: 8px;
      }
      #theme-linear-docs .ld-search-panel input {
        width: 100%;
        height: 32px;
        padding: 0 10px;
        border: 1px solid var(--ld-line);
        border-radius: var(--ld-radius-row);
        background: var(--ld-bg);
        color: var(--ld-ink);
        font: 400 14px/21px var(--ld-font);
        letter-spacing: -0.013em;
      }
      #theme-linear-docs .ld-search-panel input::placeholder {
        color: var(--ld-muted);
      }
      #theme-linear-docs .ld-search-panel input:focus {
        outline: 2px solid var(--ld-ink);
        outline-offset: 1px;
        border-color: transparent;
      }
      #theme-linear-docs .ld-search-empty {
        margin: 8px 2px 0;
        color: var(--ld-muted);
        font-size: 12px;
        line-height: 18px;
      }

      /* the rail body scrolls: grouped nav tree first, then the WeChat card;
         the footer nav stays pinned below this region */
      #theme-linear-docs .ld-rail-body {
        flex: 1 1 auto;
        min-height: 0;
        display: flex;
        flex-direction: column;
        overflow-y: auto;
        overscroll-behavior: contain;
        scrollbar-width: none;
      }
      #theme-linear-docs .ld-rail-body::-webkit-scrollbar {
        width: 0;
        height: 0;
      }

      #theme-linear-docs .ld-rail-scroll {
        flex: none;
        padding: 20px 0 0;
      }

      /* ---------- WeChat follow card (inside the scrolling rail body) ---------- */

      #theme-linear-docs .ld-wechat {
        flex: none;
        margin: 28px 14px 40px;
        padding: 16px 14px 14px;
        border: 1px solid var(--ld-line);
        border-radius: var(--ld-radius-card);
        background: var(--ld-surface);
        text-align: center;
      }
      #theme-linear-docs .ld-wechat-label {
        color: var(--ld-muted);
        font-size: 12px;
        line-height: 16.8px;
        font-weight: 510;
        letter-spacing: 0;
      }
      #theme-linear-docs .ld-wechat-name {
        margin-top: 2px;
        color: var(--ld-ink);
        font-size: 14px;
        line-height: 21px;
        font-weight: 510;
        letter-spacing: -0.013em;
      }
      #theme-linear-docs .ld-wechat-qr {
        display: inline-block;
        margin-top: 12px;
        border-radius: 6px;
        line-height: 0;
      }
      #theme-linear-docs .ld-wechat-qr:focus-visible {
        outline: 2px solid var(--ld-ink);
        outline-offset: 3px;
      }
      #theme-linear-docs .ld-wechat-qr img {
        display: block;
        width: 160px;
        height: 160px;
        border-radius: 6px;
        background: var(--ld-bg);
      }
      #theme-linear-docs .ld-wechat-hint {
        margin: 12px 0 0;
        color: var(--ld-muted);
        font-size: 12px;
        line-height: 18px;
      }

      #theme-linear-docs .ld-rail-group + .ld-rail-group {
        margin-top: 18px;
      }

      /* Primary Home/Archive/Categories group: a quiet panel that sits one
         step above the taxonomy groups. Local styling only — the tag group
         keeps the plain rail treatment. */
      #theme-linear-docs .ld-rail-group-primary {
        margin: 18px 10px 0;
        padding: 6px 0 8px;
        border: 1px solid var(--ld-line);
        border-radius: var(--ld-radius-card);
        background: var(--ld-surface);
      }
      #theme-linear-docs .ld-rail-group-primary .ld-rail-label {
        color: var(--ld-ink);
        font-weight: 530;
      }
      #theme-linear-docs .ld-rail-group-primary .ld-rail-list {
        margin-top: 4px;
        padding-left: 0;
      }
      #theme-linear-docs .ld-rail-group-primary .ld-rail-list a {
        height: 34px;
        margin: 0 8px;
        color: var(--ld-body);
      }
      #theme-linear-docs .ld-rail-group-primary .ld-rail-list a::before,
      #theme-linear-docs .ld-rail-group-primary::after {
        display: none;
      }
      #theme-linear-docs .ld-rail-group-primary .ld-rail-list a svg {
        opacity: 0.7;
      }
      #theme-linear-docs .ld-rail-group-primary .ld-rail-list a:hover,
      #theme-linear-docs .ld-rail-group-primary .ld-rail-list a[aria-current='page'] {
        background: var(--ld-bg);
        color: var(--ld-ink);
      }
      #theme-linear-docs .ld-rail-group-primary .ld-rail-list a:hover svg,
      #theme-linear-docs .ld-rail-group-primary .ld-rail-list a[aria-current='page'] svg {
        opacity: 1;
      }

      /* tree hierarchy: the group label is the parent row and the <ul> its
         children. Indentation is 8px of padding on the list. The spine and the
         per-row turns are decorative pseudo-elements only (pointer-events:
         none), never links or extra nodes. */
      #theme-linear-docs .ld-rail-group {
        position: relative;
      }

      #theme-linear-docs .ld-rail-label {
        height: 28px;
        display: flex;
        align-items: center;
        margin: 0 14px;
        padding: 0 11px 0 8px;
        color: var(--ld-muted);
        font-size: 12px;
        line-height: 16.8px;
        font-weight: 510;
        letter-spacing: 0;
        text-transform: uppercase;
      }
      /* when the group label is also a real link it keeps the parent-row look */
      #theme-linear-docs a.ld-rail-label-link {
        text-decoration: none;
        border-radius: var(--ld-radius-row);
        transition: color 150ms ease;
      }
      #theme-linear-docs a.ld-rail-label-link:hover {
        color: var(--ld-ink);
      }
      #theme-linear-docs a.ld-rail-label-link[aria-current='page'],
      #theme-linear-docs a.ld-rail-label-link[aria-current='true'] {
        color: var(--ld-ink);
      }

      #theme-linear-docs .ld-rail-list {
        list-style: none;
        margin: 6px 0 0;
        padding: 0 0 0 8px;
        display: flex;
        flex-direction: column;
        gap: 1px;
      }

      #theme-linear-docs .ld-rail-list a {
        position: relative;
        display: flex;
        align-items: center;
        gap: 12px;
        height: 32px;
        margin: 0 14px;
        padding: 0 11px 0 8px;
        border-radius: var(--ld-radius-row);
        color: var(--ld-muted);
        font-size: 14px;
        line-height: 21px;
        font-weight: 510;
        letter-spacing: -0.013em;
        text-decoration: none;
        transition:
          color 150ms ease,
          background-color 150ms ease;
      }

      #theme-linear-docs .ld-rail-list a .ld-row-text {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      #theme-linear-docs .ld-rail-group::after {
        content: '';
        position: absolute;
        left: 17px;
        top: 30px;
        bottom: 16px;
        width: 1px;
        background: var(--ld-line);
        pointer-events: none;
      }
      #theme-linear-docs .ld-rail-list a::before {
        content: '';
        position: absolute;
        left: -5px;
        top: 50%;
        width: 10px;
        height: 1px;
        margin-top: -0.5px;
        background: var(--ld-line);
        pointer-events: none;
      }

      #theme-linear-docs .ld-rail-list a svg {
        flex: none;
        width: 16px;
        height: 16px;
        color: var(--ld-ink);
        opacity: 0.55;
        transition: opacity 150ms ease;
      }
      #theme-linear-docs .ld-rail-list a:hover {
        color: var(--ld-body);
      }
      #theme-linear-docs .ld-rail-list a:hover svg {
        opacity: 0.72;
      }
      #theme-linear-docs
        .ld-rail-list
        a[aria-current='page'],
      #theme-linear-docs
        .ld-rail-list
        a[aria-current='true'] {
        color: var(--ld-ink);
      }
      #theme-linear-docs
        .ld-rail-list
        a[aria-current='page']
        svg,
      #theme-linear-docs
        .ld-rail-list
        a[aria-current='true']
        svg {
        opacity: 1;
      }

      #theme-linear-docs .ld-rail-footer {
        flex: none;
        padding: 20px;
        border-top: 1px solid var(--ld-line);
      }

      #theme-linear-docs .ld-rail-footer a {
        display: flex;
        align-items: center;
        gap: 12px;
        height: 36px;
        padding: 0 5px;
        border-radius: var(--ld-radius-row);
        color: var(--ld-muted);
        font-size: 14px;
        line-height: 21px;
        font-weight: 510;
        letter-spacing: -0.013em;
        text-decoration: none;
        transition:
          color 150ms ease,
          background-color 150ms ease;
      }
      #theme-linear-docs .ld-rail-footer a:hover {
        color: var(--ld-ink);
      }
      #theme-linear-docs .ld-rail-footer a[aria-current='page'],
      #theme-linear-docs .ld-rail-footer a[aria-current='true'] {
        color: var(--ld-ink);
      }
      #theme-linear-docs .ld-rail-footer svg {
        flex: none;
        width: 16px;
        height: 16px;
      }

      /* ---------- main column ---------- */

      #theme-linear-docs .ld-main {
        margin-left: var(--ld-rail);
        min-height: 100vh;
        background: var(--ld-bg);
      }
      #theme-linear-docs .ld-main:focus {
        outline: none;
      }

      #theme-linear-docs .ld-topbar {
        position: fixed;
        top: 0;
        left: var(--ld-rail);
        right: 0;
        z-index: 30;
        height: var(--ld-topbar);
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 0 24px;
        background: var(--ld-bg);
        border-bottom: 1px solid var(--ld-line);
      }

      #theme-linear-docs .ld-menu-btn {
        display: none;
      }

      #theme-linear-docs .ld-crumbs {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        font-size: 14px;
        line-height: 21px;
        font-weight: 510;
        letter-spacing: -0.013em;
        color: var(--ld-muted);
        white-space: nowrap;
      }
      #theme-linear-docs .ld-crumbs a {
        color: var(--ld-muted);
        text-decoration: none;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      #theme-linear-docs .ld-crumbs a:hover {
        color: var(--ld-ink);
      }
      #theme-linear-docs .ld-crumbs .ld-sep {
        color: var(--ld-muted);
        opacity: 0.75;
      }
      #theme-linear-docs .ld-crumbs .ld-crumb-current {
        color: var(--ld-body);
        overflow: hidden;
        text-overflow: ellipsis;
      }

      #theme-linear-docs .ld-topbar-actions {
        margin-left: auto;
        display: flex;
        align-items: center;
        gap: 8px;
      }

      #theme-linear-docs .ld-pill {
        height: 32px;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 0 12px;
        border: 1px solid var(--ld-control-line);
        border-radius: var(--ld-radius-control);
        background: var(--ld-bg);
        color: var(--ld-muted);
        font-size: 13px;
        line-height: 32px;
        font-weight: 510;
        letter-spacing: -0.005em;
        text-decoration: none;
        white-space: nowrap;
        cursor: pointer;
        transition:
          color 150ms ease,
          background-color 150ms ease;
      }
      #theme-linear-docs .ld-pill:hover {
        color: var(--ld-ink);
        background: var(--ld-surface);
      }
      #theme-linear-docs .ld-pill svg {
        flex: none;
        width: 16px;
        height: 16px;
      }

      #theme-linear-docs .ld-pill-dark {
        height: 32px;
        display: inline-flex;
        align-items: center;
        padding: 0 12px;
        border-radius: var(--ld-radius-control);
        background: var(--ld-ink);
        color: #fff;
        font-size: 13px;
        line-height: 32px;
        font-weight: 510;
        letter-spacing: -0.005em;
        text-decoration: none;
        white-space: nowrap;
      }
      #theme-linear-docs .ld-pill-dark:hover {
        background: #16171c;
      }

      #theme-linear-docs .ld-content {
        max-width: 1024px;
        margin: 0 auto;
        display: flex;
        align-items: flex-start;
        gap: 76px;
        padding: 112px 24px 48px;
      }

      #theme-linear-docs .ld-article-col {
        flex: 1 1 650px;
        max-width: 650px;
        min-width: 0;
      }

      #theme-linear-docs .ld-article-col h1 {
        margin: 0;
        font-size: 32px;
        line-height: 36px;
        font-weight: 590;
        letter-spacing: -0.022em;
        color: var(--ld-ink);
      }

      #theme-linear-docs .ld-lede {
        margin: 24px 0 0;
        color: var(--ld-body);
        font-size: 15px;
        line-height: 24px;
        letter-spacing: -0.011em;
      }

      #theme-linear-docs .ld-meta {
        margin: 16px 0 0;
        display: flex;
        flex-wrap: wrap;
        gap: 4px 14px;
        align-items: center;
        color: var(--ld-muted);
        font-size: 13px;
        line-height: 21px;
        letter-spacing: -0.005em;
      }
      #theme-linear-docs .ld-meta a {
        color: var(--ld-muted);
        text-decoration: none;
      }
      #theme-linear-docs .ld-meta a:hover {
        color: var(--ld-ink);
      }

      #theme-linear-docs .ld-cover {
        display: block;
        width: 100%;
        height: auto;
        margin: 24px 0 0;
        border-radius: var(--ld-radius-card);
      }

      /* optional media in article body */
      #theme-linear-docs .ld-prose img {
        display: block;
        max-width: 100%;
        height: auto;
        margin: 20px 0;
        border-radius: var(--ld-radius-card);
      }

      /* ---------- notion article body overrides (scoped) ---------- */

      #theme-linear-docs #notion-article {
        max-width: none;
      }

      #theme-linear-docs .ld-prose .notion,
      #theme-linear-docs .ld-prose .notion-page-content {
        color: var(--ld-body);
        font-size: 15px;
        line-height: 24px;
        letter-spacing: -0.011em;
      }

      #theme-linear-docs .ld-prose .notion-text {
        padding: 0 !important;
        margin: 16px 0 0 !important;
        font-size: 15px;
        line-height: 24px;
        letter-spacing: -0.011em;
      }
      #theme-linear-docs .ld-prose .notion-text:first-child {
        margin-top: 20px !important;
      }

      #theme-linear-docs .ld-prose .notion-h {
        color: var(--ld-ink);
        font-weight: 590;
        padding: 0;
        scroll-margin-top: 88px;
      }
      #theme-linear-docs .ld-prose .notion-h1 {
        margin: 56px 0 0;
        font-size: 26px;
        line-height: 34px;
        letter-spacing: -0.018em;
      }
      #theme-linear-docs .ld-prose .notion-h2 {
        margin: 56px 0 0;
        font-size: 24px;
        line-height: 32px;
        letter-spacing: -0.012em;
      }
      #theme-linear-docs .ld-prose .notion-h3 {
        margin: 40px 0 0;
        font-size: 20px;
        line-height: 28px;
        letter-spacing: -0.01em;
      }
      #theme-linear-docs .ld-prose .notion-h4 {
        margin: 32px 0 0;
        font-size: 17px;
        line-height: 26px;
      }
      #theme-linear-docs .ld-prose .notion-h + .notion-text,
      #theme-linear-docs .ld-prose .notion-h + .notion-list,
      #theme-linear-docs .ld-prose .notion-h + .notion-code {
        margin-top: 12px !important;
      }
      #theme-linear-docs .ld-prose .notion-hash-link {
        color: var(--ld-muted);
        opacity: 0;
        transition: opacity 150ms ease;
      }
      #theme-linear-docs .ld-prose .notion-h:hover .notion-hash-link,
      #theme-linear-docs .ld-prose .notion-h:focus-within .notion-hash-link {
        opacity: 1;
      }

      #theme-linear-docs .ld-prose .notion-list {
        margin: 16px 0 0;
        padding-left: 24px;
        font-size: 15px;
        line-height: 24px;
      }
      #theme-linear-docs .ld-prose .notion-list li {
        padding-left: 2px;
      }
      #theme-linear-docs .ld-prose .notion-list li + li {
        margin-top: 8px;
      }

      #theme-linear-docs .ld-prose .notion-link {
        color: var(--ld-ink);
        border-bottom: 0.05em solid;
        border-color: #86848d;
        opacity: 1;
        text-decoration: none;
      }
      #theme-linear-docs .ld-prose .notion-link:hover {
        border-color: var(--ld-ink);
      }

      #theme-linear-docs .ld-prose .notion-quote {
        margin: 20px 0 0;
        padding: 12px 16px;
        border-left: 3px solid #d9d8dc;
        border-radius: 6px;
        background: var(--ld-surface);
        color: var(--ld-body);
        font-size: 15px;
        line-height: 24px;
      }
      #theme-linear-docs .ld-prose .notion-quote p {
        margin: 0;
      }
      #theme-linear-docs .ld-prose .notion-quote p + p {
        margin-top: 8px;
      }
      /* nested Notion quotes keep the same column rhythm without stacking
         opaque panels */
      #theme-linear-docs .ld-prose .notion-quote .notion-quote {
        margin-top: 8px;
        background: transparent;
      }

      #theme-linear-docs .ld-prose .notion-hr {
        border-top: 1px solid var(--ld-line) !important;
        margin: 32px 0;
      }

      #theme-linear-docs .ld-prose .notion-code,
      #theme-linear-docs .ld-prose .notion-code code {
        font-family:
          SFMono-Regular, Consolas, 'Liberation Mono', Menlo, monospace;
      }
      #theme-linear-docs .ld-prose .notion-code {
        border-radius: var(--ld-radius-card);
      }

      #theme-linear-docs .ld-prose .notion-inline-code {
        padding: 0.15em 0.4em;
        border-radius: 4px;
        background: var(--ld-surface);
        color: #d4497f;
        font-size: 0.9em;
      }

      #theme-linear-docs .ld-prose .notion-callout {
        border: 1px solid var(--ld-line);
        border-radius: var(--ld-radius-row);
        background: var(--ld-surface);
        margin: 20px 0 0;
      }

      #theme-linear-docs .ld-prose .notion-bookmark {
        border: 1px solid var(--ld-line);
        border-radius: var(--ld-radius-row);
      }

      #theme-linear-docs .ld-prose .notion-asset-caption {
        color: var(--ld-muted);
        font-size: 13px;
        line-height: 20px;
      }

      /* ---------- article footer (share, tags, comments, prev/next) ---------- */

      #theme-linear-docs .ld-article-foot {
        margin-top: 56px;
        padding-top: 24px;
        border-top: 1px solid var(--ld-line);
        color: var(--ld-muted);
        font-size: 13px;
        line-height: 21px;
        letter-spacing: -0.005em;
      }

      #theme-linear-docs .ld-tag-list {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 12px;
      }
      #theme-linear-docs .ld-tag-list a {
        display: inline-flex;
        align-items: center;
        height: 26px;
        padding: 0 10px;
        border: 1px solid var(--ld-line);
        border-radius: var(--ld-radius-control);
        color: var(--ld-muted);
        font-size: 13px;
        text-decoration: none;
        transition:
          color 150ms ease,
          border-color 150ms ease;
      }
      #theme-linear-docs .ld-tag-list a:hover {
        color: var(--ld-ink);
        border-color: #d6d5d8;
      }

      #theme-linear-docs .ld-share {
        position: relative;
        margin-top: 16px;
        display: flex;
        align-items: center;
        gap: 10px;
      }
      #theme-linear-docs .ld-share-label {
        color: var(--ld-muted);
        font-size: 12px;
        line-height: 18px;
        font-weight: 510;
        letter-spacing: 0.02em;
        text-transform: uppercase;
      }
      #theme-linear-docs .ld-share button {
        margin-left: 0;
        margin-right: 0;
      }

      #theme-linear-docs .ld-prev-next {
        margin-top: 24px;
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 12px;
      }
      #theme-linear-docs .ld-prev-next a {
        display: block;
        padding: 12px 16px;
        border: 1px solid var(--ld-line);
        border-radius: var(--ld-radius-row);
        text-decoration: none;
        color: var(--ld-body);
        transition: border-color 150ms ease;
      }
      #theme-linear-docs .ld-prev-next a:hover {
        border-color: #d6d5d8;
      }
      #theme-linear-docs .ld-prev-next .ld-pn-label {
        display: block;
        color: var(--ld-muted);
        font-size: 12px;
        line-height: 18px;
      }
      #theme-linear-docs .ld-prev-next .ld-pn-title {
        display: block;
        margin-top: 2px;
        color: var(--ld-ink);
        font-size: 14px;
        line-height: 21px;
        font-weight: 510;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #theme-linear-docs .ld-prev-next .ld-pn-next {
        text-align: right;
      }

      #theme-linear-docs .ld-comments {
        margin-top: 40px;
        padding-top: 24px;
        border-top: 1px solid var(--ld-line);
      }

      /* ---------- right table of contents ---------- */

      #theme-linear-docs .ld-toc {
        flex: 0 0 250px;
        width: 250px;
        position: sticky;
        top: 96px;
        font-size: 13px;
        line-height: 19.5px;
        letter-spacing: 0;
        max-height: calc(100vh - 112px);
        overflow-y: auto;
        overscroll-behavior: contain;
      }

      #theme-linear-docs .ld-toc-inner {
        position: relative;
      }

      #theme-linear-docs .ld-toc-list {
        position: relative;
        margin: 0;
        padding: 0 8px 0 12px;
        list-style: none;
      }
      #theme-linear-docs .ld-toc-list::before {
        content: '';
        position: absolute;
        left: 0;
        top: 0;
        bottom: 0;
        z-index: 0;
        width: 2px;
        border-radius: 999px;
        background: var(--ld-line);
      }
      #theme-linear-docs .ld-toc a {
        display: block;
        padding: 4px 0;
        color: var(--ld-muted);
        text-decoration: none;
        transition: color 150ms ease;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #theme-linear-docs .ld-toc a:hover {
        color: var(--ld-ink);
      }
      #theme-linear-docs .ld-toc a[aria-current='true'] {
        color: var(--ld-ink);
      }
      #theme-linear-docs .ld-toc-indent-1 {
        padding-left: 12px;
      }
      #theme-linear-docs .ld-toc-indent-2 {
        padding-left: 24px;
      }
      #theme-linear-docs .ld-toc-indent-3 {
        padding-left: 36px;
      }

      /* ---------- list / index / archive / taxonomy pages ---------- */

      #theme-linear-docs .ld-page-head {
        margin-bottom: 8px;
      }
      #theme-linear-docs .ld-page-head .ld-eyebrow {
        color: var(--ld-muted);
        font-size: 12px;
        line-height: 18px;
        font-weight: 510;
        letter-spacing: 0.02em;
        text-transform: uppercase;
      }
      #theme-linear-docs .ld-page-head h1 {
        margin: 6px 0 0;
        font-size: 32px;
        line-height: 36px;
        font-weight: 590;
        letter-spacing: -0.022em;
        color: var(--ld-ink);
      }
      #theme-linear-docs .ld-page-head p {
        margin: 12px 0 0;
        color: var(--ld-body);
        font-size: 15px;
        line-height: 24px;
      }

      #theme-linear-docs .ld-list {
        min-width: 0;
        margin-top: 32px;
        display: flex;
        flex-direction: column;
      }
      #theme-linear-docs .ld-list-item {
        display: block;
        padding: 20px 0;
        border-top: 1px solid var(--ld-line);
        text-decoration: none;
      }
      #theme-linear-docs .ld-list-item:first-child {
        border-top: none;
        padding-top: 0;
      }
      #theme-linear-docs .ld-list-title {
        min-width: 0;
        display: flex;
        align-items: baseline;
        gap: 10px;
        color: var(--ld-ink);
        font-size: 17px;
        line-height: 27px;
        font-weight: 510;
        letter-spacing: -0.012em;
        overflow-wrap: anywhere;
        word-break: break-word;
      }
      #theme-linear-docs .ld-list-item:hover .ld-list-title {
        color: #000;
      }
      #theme-linear-docs .ld-list-summary {
        margin: 6px 0 0;
        color: var(--ld-body);
        font-size: 15px;
        line-height: 24px;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }
      #theme-linear-docs .ld-list-meta {
        margin: 8px 0 0;
        display: flex;
        flex-wrap: wrap;
        gap: 4px 14px;
        color: var(--ld-muted);
        font-size: 13px;
        line-height: 21px;
      }
      #theme-linear-docs .ld-empty {
        margin-top: 32px;
        padding: 32px 0;
        border-top: 1px solid var(--ld-line);
        color: var(--ld-muted);
        font-size: 15px;
      }

      /* tools page: a real directory, not an article-shaped list */
      #theme-linear-docs .ld-tools-page {
        max-width: 1180px;
        margin: 0 auto;
        padding: 112px 32px 64px;
      }
      #theme-linear-docs .ld-tools-shell {
        min-width: 0;
      }
      #theme-linear-docs .ld-tools-hero .ld-eyebrow {
        color: var(--ld-muted);
        font-size: 12px;
        line-height: 18px;
        font-weight: 510;
        letter-spacing: 0.02em;
        text-transform: uppercase;
      }
      #theme-linear-docs .ld-tools-hero h1 {
        margin: 6px 0 0;
        color: var(--ld-ink);
        font-size: 34px;
        line-height: 42px;
        font-weight: 590;
        letter-spacing: -0.028em;
      }
      #theme-linear-docs .ld-tools-hero > p {
        margin: 10px 0 0;
        color: var(--ld-body);
        font-size: 15px;
        line-height: 24px;
      }
      #theme-linear-docs .ld-tools-search {
        display: flex;
        align-items: center;
        gap: 10px;
        height: 44px;
        max-width: 420px;
        margin-top: 24px;
        padding: 0 14px;
        border: 1px solid var(--ld-line);
        border-radius: var(--ld-radius-row);
        background: var(--ld-bg);
        transition:
          border-color 150ms ease,
          box-shadow 150ms ease;
      }
      #theme-linear-docs .ld-tools-search:focus-within {
        border-color: #b9b7bd;
        box-shadow: 0 0 0 3px rgba(40, 42, 48, 0.05);
      }
      #theme-linear-docs .ld-tools-search-icon {
        width: 18px;
        height: 18px;
        flex: 0 0 18px;
        color: var(--ld-muted);
      }
      #theme-linear-docs .ld-tools-search input {
        min-width: 0;
        flex: 1 1 auto;
        border: 0;
        outline: 0;
        background: transparent;
        color: var(--ld-ink);
        font: inherit;
        font-size: 14px;
        line-height: 22px;
      }
      #theme-linear-docs .ld-tools-search input::placeholder {
        color: var(--ld-muted);
      }
      #theme-linear-docs .ld-tools-search input::-webkit-search-cancel-button {
        display: none;
      }
      #theme-linear-docs .ld-tools-search-clear {
        flex: 0 0 20px;
        width: 20px;
        height: 20px;
        padding: 0;
        border: 0;
        border-radius: 50%;
        background: var(--ld-surface);
        color: var(--ld-muted);
        font-size: 15px;
        line-height: 18px;
        cursor: pointer;
      }
      #theme-linear-docs .ld-tools-stats {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 14px;
        color: var(--ld-muted);
        font-size: 13px;
        line-height: 20px;
      }
      #theme-linear-docs .ld-tools-stats strong {
        color: var(--ld-ink);
        font-weight: 590;
      }
      #theme-linear-docs .ld-tools-stats-dot {
        color: #c8c6cc;
      }
      #theme-linear-docs .ld-tools-toc {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 32px;
        padding-bottom: 24px;
        border-bottom: 1px solid var(--ld-line);
      }
      #theme-linear-docs .ld-tools-toc a {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        height: 34px;
        padding: 0 12px;
        border: 1px solid var(--ld-line);
        border-radius: var(--ld-radius-control);
        background: var(--ld-bg);
        color: var(--ld-body);
        font-size: 13px;
        line-height: 20px;
        text-decoration: none;
        transition:
          background-color 150ms ease,
          border-color 150ms ease,
          color 150ms ease;
      }
      #theme-linear-docs .ld-tools-toc a:hover {
        background: var(--ld-surface);
        border-color: #d6d5d8;
        color: var(--ld-ink);
      }
      #theme-linear-docs .ld-tools-toc-count {
        min-width: 18px;
        padding: 0 5px;
        border-radius: var(--ld-radius-control);
        background: var(--ld-surface);
        color: var(--ld-muted);
        font-size: 11px;
        line-height: 16px;
        text-align: center;
      }
      #theme-linear-docs .ld-tools-group {
        margin-top: 40px;
        /* keep anchor jumps clear of the fixed topbar */
        scroll-margin-top: 96px;
      }
      #theme-linear-docs .ld-tools-section-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 16px;
        margin-bottom: 18px;
      }
      #theme-linear-docs .ld-tools-group h2 {
        margin: 0;
        color: var(--ld-ink);
        font-size: 19px;
        line-height: 28px;
        font-weight: 590;
        letter-spacing: -0.018em;
      }
      #theme-linear-docs .ld-tools-group-desc {
        margin: 4px 0 0;
        color: var(--ld-muted);
        font-size: 13px;
        line-height: 21px;
      }
      #theme-linear-docs .ld-tools-count {
        flex: 0 0 auto;
        margin-top: 3px;
        color: var(--ld-muted);
        font-size: 12px;
        line-height: 20px;
      }
      #theme-linear-docs .ld-tools-list {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(248px, 1fr));
        gap: 12px;
        margin: 0;
        padding: 0;
        list-style: none;
      }
      #theme-linear-docs .ld-tools-card {
        display: flex;
        flex-direction: column;
        height: 100%;
        min-height: 128px;
        padding: 16px;
        border: 1px solid var(--ld-line);
        border-radius: var(--ld-radius-card);
        background: var(--ld-bg);
        text-decoration: none;
        transition:
          border-color 150ms ease,
          background-color 150ms ease,
          transform 150ms ease;
      }
      #theme-linear-docs .ld-tools-card:hover {
        border-color: #cfcdd3;
        background: var(--ld-surface);
        transform: translateY(-2px);
      }
      #theme-linear-docs .ld-tools-card-top {
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
      }
      #theme-linear-docs .ld-tools-logo {
        display: flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 32px;
        width: 32px;
        height: 32px;
        border: 1px solid var(--ld-line);
        border-radius: 8px;
        background: var(--ld-surface);
        color: var(--ld-ink);
        font-size: 11px;
        line-height: 1;
        font-weight: 590;
        letter-spacing: -0.02em;
      }
      #theme-linear-docs .ld-tools-card-id {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }
      #theme-linear-docs .ld-tools-card-name {
        color: var(--ld-ink);
        font-size: 14px;
        line-height: 20px;
        font-weight: 560;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #theme-linear-docs .ld-tools-card-domain {
        color: var(--ld-muted);
        font-size: 11px;
        line-height: 16px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #theme-linear-docs .ld-tools-card-arrow {
        flex: 0 0 16px;
        width: 16px;
        height: 16px;
        margin-left: auto;
        color: #a9a7ae;
        transition: color 150ms ease;
      }
      #theme-linear-docs .ld-tools-card:hover .ld-tools-card-arrow {
        color: var(--ld-ink);
      }
      #theme-linear-docs .ld-tools-card-desc {
        display: -webkit-box;
        margin-top: 12px;
        color: var(--ld-body);
        font-size: 13px;
        line-height: 20px;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }
      #theme-linear-docs .ld-tools-empty {
        margin-top: 40px;
        padding: 48px 20px;
        border: 1px dashed var(--ld-line);
        border-radius: var(--ld-radius-card);
        color: var(--ld-muted);
        font-size: 14px;
        line-height: 22px;
        text-align: center;
      }
      #theme-linear-docs .ld-tools-back {
        display: inline-flex;
        align-items: center;
        height: 36px;
        margin-top: 36px;
        padding: 0 14px;
        border: 1px solid var(--ld-line);
        border-radius: var(--ld-radius-row);
        color: var(--ld-ink);
        font-size: 14px;
        line-height: 21px;
        font-weight: 510;
        text-decoration: none;
        transition:
          background-color 150ms ease,
          border-color 150ms ease;
      }
      #theme-linear-docs .ld-tools-back:hover {
        background: var(--ld-surface);
        border-color: #d6d5d8;
      }
      @media (max-width: 859px) {
        #theme-linear-docs .ld-tools-page {
          padding: 88px 20px 40px;
        }
      }
      @media (max-width: 559px) {
        #theme-linear-docs .ld-tools-hero h1 {
          font-size: 28px;
          line-height: 34px;
        }
        #theme-linear-docs .ld-tools-list {
          grid-template-columns: 1fr;
        }
      }

      /* archive: compact year → month → date/title index (distinct from the
         editorial index list above) */
      #theme-linear-docs .ld-archive {
        margin-top: 32px;
      }
      #theme-linear-docs .ld-archive-year + .ld-archive-year {
        margin-top: 44px;
      }
      #theme-linear-docs .ld-archive-year-label {
        margin: 0;
        padding-bottom: 10px;
        border-bottom: 1px solid var(--ld-line);
        color: var(--ld-ink);
        font-size: 20px;
        line-height: 28px;
        font-weight: 590;
        letter-spacing: -0.012em;
        font-variant-numeric: tabular-nums;
      }
      #theme-linear-docs .ld-archive-month {
        margin-top: 16px;
      }
      #theme-linear-docs .ld-archive-month-label {
        margin: 0;
        color: var(--ld-muted);
        font-size: 12px;
        line-height: 18px;
        font-weight: 510;
        letter-spacing: 0.02em;
        text-transform: uppercase;
        font-variant-numeric: tabular-nums;
      }
      #theme-linear-docs .ld-archive-list {
        margin-top: 6px;
      }
      #theme-linear-docs .ld-archive-item {
        display: grid;
        grid-template-columns: 96px minmax(0, 1fr);
        align-items: baseline;
        gap: 16px;
        padding: 7px 0;
        border-top: 1px solid var(--ld-line);
        text-decoration: none;
      }
      #theme-linear-docs .ld-archive-list .ld-archive-item:first-child {
        border-top: none;
        padding-top: 0;
      }
      #theme-linear-docs .ld-archive-date {
        min-height: 18px;
        color: var(--ld-muted);
        font-size: 12px;
        line-height: 18px;
        letter-spacing: 0;
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
      }
      #theme-linear-docs .ld-archive-date-empty {
        display: block;
      }
      #theme-linear-docs .ld-archive-title {
        min-width: 0;
        color: var(--ld-ink);
        font-size: 15px;
        line-height: 22px;
        font-weight: 510;
        letter-spacing: -0.011em;
        overflow-wrap: anywhere;
        word-break: break-word;
      }
      #theme-linear-docs .ld-archive-item:hover .ld-archive-title {
        color: #000;
      }

      #theme-linear-docs .ld-search-hit {
        color: var(--ld-ink);
        background: #fdf2c8;
        border-radius: 3px;
        padding: 0 1px;
      }

      #theme-linear-docs .ld-pagination {
        margin-top: 40px;
        display: flex;
        align-items: center;
        gap: 8px;
      }
      #theme-linear-docs .ld-pagination a,
      #theme-linear-docs .ld-pagination span {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 32px;
        height: 32px;
        padding: 0 10px;
        border: 1px solid var(--ld-line);
        border-radius: var(--ld-radius-row);
        color: var(--ld-muted);
        font-size: 13px;
        text-decoration: none;
      }
      #theme-linear-docs .ld-pagination a:hover {
        color: var(--ld-ink);
        border-color: #d6d5d8;
      }
      #theme-linear-docs .ld-pagination .ld-current {
        color: var(--ld-ink);
        border-color: var(--ld-ink);
        font-weight: 510;
      }

      #theme-linear-docs .ld-taxonomy {
        margin-top: 32px;
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      #theme-linear-docs .ld-taxonomy a {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        height: 34px;
        padding: 0 12px;
        border: 1px solid var(--ld-line);
        border-radius: var(--ld-radius-control);
        color: var(--ld-muted);
        font-size: 14px;
        text-decoration: none;
        transition:
          color 150ms ease,
          border-color 150ms ease;
      }
      #theme-linear-docs .ld-taxonomy a:hover {
        color: var(--ld-ink);
        border-color: #d6d5d8;
      }
      #theme-linear-docs .ld-taxonomy .ld-count {
        color: var(--ld-muted);
        font-size: 12px;
      }

      /* ---------- mobile drawer / backdrop ---------- */

      #theme-linear-docs .ld-backdrop {
        position: fixed;
        inset: 0;
        z-index: 35;
        background: rgba(20, 21, 25, 0.28);
      }

      /* ---------- floating TOC button (mobile) ---------- */

      #theme-linear-docs .ld-toc-fab {
        position: fixed;
        right: 20px;
        bottom: 20px;
        z-index: 30;
        width: 40px;
        height: 40px;
        display: none;
        align-items: center;
        justify-content: center;
        border: 1px solid var(--ld-control-line);
        border-radius: var(--ld-radius-control);
        background: var(--ld-bg);
        color: var(--ld-muted);
        box-shadow: 0 2px 10px rgba(20, 21, 25, 0.08);
        cursor: pointer;
      }
      #theme-linear-docs .ld-toc-fab svg {
        width: 18px;
        height: 18px;
      }
      #theme-linear-docs .ld-toc-drawer {
        position: fixed;
        inset: 0 0 0 auto;
        z-index: 45;
        width: min(320px, 86vw);
        background: var(--ld-bg);
        border-left: 1px solid var(--ld-line);
        padding: 20px 16px;
        overflow-y: auto;
        transform: translateX(100%);
        transition: transform 200ms ease;
      }
      #theme-linear-docs .ld-toc-drawer-open {
        transform: none;
      }
      #theme-linear-docs .ld-toc-drawer-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 12px;
        color: var(--ld-ink);
        font-weight: 510;
      }

      /* ---------- breakpoints ---------- */

      /* TOC only when the main column is wide enough for 650 + 76 + 250 (996px)
         to sit inside 1024: below ~1320 the TOC hides instead of the article
         compressing. */
      @media (max-width: 1319px) {
        #theme-linear-docs .ld-toc {
          display: none;
        }
        #theme-linear-docs .ld-content {
          gap: 0;
        }
        #theme-linear-docs .ld-toc-fab {
          display: inline-flex;
        }
      }

      /* on wide screens the mobile TOC drawer is never used — keep it out of
         layout so its off-screen transform cannot widen the page */
      @media (min-width: 1320px) {
        #theme-linear-docs .ld-toc-drawer {
          display: none;
        }
      }

      /* rail becomes an off-canvas drawer */
      @media (max-width: 859px) {
        #theme-linear-docs .ld-sidebar {
          transform: translateX(-100%);
          transition: transform 200ms ease;
          box-shadow: 0 0 0 1px var(--ld-line);
          z-index: 40;
        }
        #theme-linear-docs.ld-nav-open .ld-sidebar {
          transform: none;
        }
        #theme-linear-docs .ld-main {
          margin-left: 0;
        }
        #theme-linear-docs .ld-topbar {
          left: 0;
        }
        #theme-linear-docs .ld-menu-btn {
          display: inline-flex;
        }
        #theme-linear-docs .ld-content {
          padding: 88px 20px 40px;
        }
        #theme-linear-docs .ld-menu-btn {
          width: 44px;
          height: 44px;
        }
        /* comfortable touch targets inside the off-canvas drawer */
        #theme-linear-docs .ld-rail-group-primary {
          margin: 16px 10px 0;
        }
        #theme-linear-docs .ld-rail-group-primary .ld-rail-list a,
        #theme-linear-docs .ld-rail-list a {
          height: 44px;
        }
        #theme-linear-docs .ld-rail-footer a,
        #theme-linear-docs .ld-tools-back {
          height: 44px;
        }
        #theme-linear-docs .ld-share button {
          width: 44px;
          height: 44px;
        }
      }

      @media (max-width: 559px) {
        #theme-linear-docs .ld-crumbs .ld-crumb-parent,
        #theme-linear-docs .ld-crumbs .ld-sep {
          display: none;
        }
        #theme-linear-docs .ld-crumbs {
          max-width: 150px;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        #theme-linear-docs .ld-topbar-actions .ld-pill span {
          display: none;
        }
        #theme-linear-docs .ld-topbar-actions .ld-pill {
          width: 32px;
          padding: 0;
          justify-content: center;
        }
        #theme-linear-docs .ld-article-col h1,
        #theme-linear-docs .ld-page-head h1 {
          font-size: 28px;
          line-height: 34px;
        }
        #theme-linear-docs .ld-prev-next {
          grid-template-columns: 1fr;
        }
        #theme-linear-docs .ld-archive-item {
          grid-template-columns: 76px minmax(0, 1fr);
          gap: 12px;
        }
      }

      @media (prefers-reduced-motion: reduce) {
        #theme-linear-docs {
          scroll-behavior: auto;
        }
        #theme-linear-docs *,
        #theme-linear-docs *::before,
        #theme-linear-docs *::after {
          transition-duration: 0.01ms !important;
          animation-duration: 0.01ms !important;
          animation-iteration-count: 1 !important;
        }
      }

      ${themeConsoleStyle('linear-docs', CONFIG, {
        rootId: 'theme-linear-docs'
      })}
    `}</style>
  )
}

export { Style }
