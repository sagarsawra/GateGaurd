import { choice, integer, requireCondition } from '../utils/validate.js'

export function logController(journal, exporting = false) {
  return (req, res) => {
    const { q = '', method, upstream, status, from, to, format = 'json' } = req.query
    requireCondition(Object.values(req.query).every(v => typeof v === 'string') && q.length <= 128,
      'Invalid log query')
    const start = from ? Date.parse(from) : -Infinity
    const end = to ? Date.parse(to) : Infinity
    requireCondition(start <= end, 'Invalid date range')
    const rows = journal.list().filter(row =>
      (!method || row.method === method) && (!upstream || row.upstream === upstream) &&
      (!status || String(row.status) === status || String(row.status)[0] + 'xx' === status) &&
      Date.parse(row.timestamp) >= start && Date.parse(row.timestamp) <= end &&
      (!q || Object.values(row).join(' ').toLowerCase().includes(q.toLowerCase())))
    if (exporting) {
      choice(format, ['csv', 'json'], 'format')
      res.attachment('gateguard-requests.' + format)
      if (format === 'json') return res.json(rows)
      const keys = ['id', 'timestamp', 'method', 'path', 'status', 'latency', 'upstream', 'decision', 'error', 'client']
      const escape = value => '"' + String(value ?? '').replace(/^[=+@-]/, "'$&").replaceAll('"', '""') + '"'
      return res.type('text/csv').send([keys.join(','), ...rows.map(row =>
        keys.map(k => escape(row[k])).join(','))].join('\r\n'))
    }
    const page = Number(req.query.page || 1)
    const size = Number(req.query.size || 20)
    integer(page, 1, 10000, 'Page')
    integer(size, 1, 100, 'Page size')
    res.json({ total: rows.length, page, size, rows: rows.slice((page - 1) * size, page * size) })
  }
}
