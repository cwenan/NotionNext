/**
 * Linear Docs theme configuration.
 *
 * Only per-theme switches live here; every value is read through
 * `siteConfig('LINEAR_DOCS_*', default, CONFIG)` so that a Notion config table
 * value or an environment variable can still override it without touching code.
 */
const CONFIG = {
  // Left rail / header chrome
  LINEAR_DOCS_NAV_LABEL: 'Documentation', // accessible label of the primary rail nav

  // Grouped left navigation
  LINEAR_DOCS_NAV_CATEGORIES: true, // show a Categories group when categories exist
  LINEAR_DOCS_NAV_LATEST: 4, // latest posts shown in the "Latest" group (0 = hide group)
  LINEAR_DOCS_NAV_TAGS: true, // show a Tags group listing the most used tags
  LINEAR_DOCS_NAV_TAGS_COUNT: 6, // how many tags to list when the Tags group is on

  // Footer navigation (first-level links at the bottom of the rail)
  LINEAR_DOCS_FOOTER_HOME: true,
  LINEAR_DOCS_FOOTER_ARCHIVE: true,
  LINEAR_DOCS_FOOTER_CATEGORY: true,
  LINEAR_DOCS_FOOTER_TAG: true,

  // Article page actions
  LINEAR_DOCS_COPY_ARTICLE: true, // "copy article" button in the content topbar
  LINEAR_DOCS_BACK_TO_TOP: true, // "back to top" button in the content topbar
  LINEAR_DOCS_ARTICLE_INFO: true, // breadcrumb + date meta under the title
  LINEAR_DOCS_POST_COVER: false, // show the post cover image above the title

  // Table of contents
  LINEAR_DOCS_TOC: true, // sticky right-hand TOC on wide screens
  LINEAR_DOCS_TOC_MOBILE: true, // floating TOC drawer button on small screens

  // List pages
  LINEAR_DOCS_LIST_SUMMARY: true, // show a short summary line per post on list pages
  LINEAR_DOCS_LIST_LIMIT: 40 // cap posts rendered per list page (0 = no cap)
}

export default CONFIG
