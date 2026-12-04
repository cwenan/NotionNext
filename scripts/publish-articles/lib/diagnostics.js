'use strict'

/**
 * 统一诊断结构：{ severity, code, file, line, message, suggestion }
 * severity: error（阻断）| warning（可继续）| info（提示）
 */

const SEVERITIES = ['error', 'warning', 'info']

function createDiagnostic({
  severity = 'warning',
  code,
  file = null,
  line = null,
  message,
  suggestion = null
}) {
  if (!SEVERITIES.includes(severity)) {
    throw new Error(`未知的 severity: ${severity}`)
  }
  return { severity, code, file, line, message, suggestion }
}

function sortDiagnostics(diagnostics) {
  const rank = { error: 0, warning: 1, info: 2 }
  return [...diagnostics].sort((a, b) => {
    if (a.file !== b.file) {
      return String(a.file || '').localeCompare(String(b.file || ''))
    }
    if (a.line !== b.line) return (a.line || 0) - (b.line || 0)
    if (a.severity !== b.severity) return rank[a.severity] - rank[b.severity]
    return String(a.code).localeCompare(String(b.code))
  })
}

function countBySeverity(diagnostics) {
  const counts = { error: 0, warning: 0, info: 0 }
  for (const d of diagnostics) counts[d.severity]++
  return counts
}

function formatDiagnostic(d) {
  const location = d.file
    ? `${d.file}${d.line ? `:${d.line}` : ''}`
    : '<article>'
  const base = `${d.severity.toUpperCase()} [${d.code}] ${location} ${d.message}`
  return d.suggestion ? `${base}\n  建议: ${d.suggestion}` : base
}

module.exports = {
  SEVERITIES,
  createDiagnostic,
  sortDiagnostics,
  countBySeverity,
  formatDiagnostic
}
