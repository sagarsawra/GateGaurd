import { randomUUID, createHmac } from 'node:crypto'
import { Ring } from '../storage/journal.js'

export function percentile(sorted, p) {
  return sorted[Math.ceil(p * sorted.length) - 1] || 0
}

export class Metrics {
  total = 0
  active = 0
  successful = 0
  blocked = 0
  accepted = 0
  rejected = 0
  duration = 0
  transitions = 0
  allowances = Object.create(null)
  status = Object.create(null)
  methods = Object.create(null)
  samples = new Ring(5000)
  seconds = Array(60)
  series() {
    const now = Math.floor(Date.now() / 1000)
    return Array.from({ length: 60 }, (_, index) => {
      const second = now - 59 + index
      const bucket = this.seconds[second % 60]
      const data = bucket?.second === second ? bucket : null
      return { time: second * 1000, requests: data?.count || 0, errors: data?.errors || 0,
        latency: data ? +(data.duration / data.count).toFixed(2) : null }
    })
  }
  record({ status, method, latency }) {
    this.active--
    this.total++
    this.successful += Number(status < 400)
    this.blocked += Number(status === 429)
    this.duration += latency
    this.samples.push(latency)
    this.status[status] = (this.status[status] || 0) + 1
    this.methods[method] = (this.methods[method] || 0) + 1
    const second = Math.floor(Date.now() / 1000)
    const index = second % 60
    if (this.seconds[index]?.second !== second) this.seconds[index] = { second, count: 0, errors: 0, duration: 0 }
    const bucket = this.seconds[index]
    bucket.count++
    bucket.errors += Number(status >= 400)
    bucket.duration += latency
  }
  summary() {
    const sorted = this.samples.list().sort((a, b) => a - b)
    const failed = this.total - this.successful
    return { total: this.total, active: this.active, successful: this.successful, blocked: this.blocked,
      failed, accepted: this.accepted, rejected: this.rejected, allowances: this.allowances,
      average: this.duration / (this.total || 1), errorRate: failed * 100 / (this.total || 1),
      p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), p99: percentile(sorted, 0.99),
      rps: this.series().at(-2).requests, status: this.status, methods: this.methods, transitions: this.transitions }
  }
}

export function observer(metrics, requests, secret, cache) {
  return (req, res) => {
    const start = performance.now()
    const id = randomUUID()
    res.set('X-Request-Id', id)
    metrics.active++
    let logged = false
    function record() {
      if (logged) return
      logged = true
      const { route, client, upstream, category, decision } = res.locals
      const status = res.writableFinished ? res.statusCode : 499
      // Use the matched route template. Query values and arbitrary path tails can contain secrets.
      const entry = { id, timestamp: new Date().toISOString(), method: req.method,
        cache: res.locals.cacheStatus || 'BYPASS',
        path: route?.path || '/gateway/[unmatched]', status,
        latency: +(performance.now() - start).toFixed(2), upstream: upstream || null,
        decision: decision || 'bypassed', error: category || (status >= 400 ? 'http_' + status : null),
        client: createHmac('sha256', secret).update(client || req.socket.remoteAddress || '').digest('hex').slice(0, 12) }
      metrics.record(entry)
      cache.record(entry.cache, entry.latency)
      requests.add(entry)
    }
    res.once('finish', record)
    res.once('close', record)
  }
}

export function liveStream(snapshot) {
  const clients = new Map()
  const timer = setInterval(() => {
    if (!clients.size) return
    const message = 'data: ' + JSON.stringify(snapshot()) + '\n\n'
    for (const [res, expiry] of clients) {
      if (Date.now() >= expiry) res.end()
      else if (!res.writableNeedDrain) res.write(message)
    }
  }, 1000)
  return {
    connect(req, res) {
      if (clients.size >= 32) return res.status(503).json({ error: 'Stream capacity reached' })
      res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no' })
      clients.set(res, req.user.exp * 1000)
      res.once('close', () => clients.delete(res))
      res.write('retry: 2000\ndata: ' + JSON.stringify(snapshot()) + '\n\n')
    },
    close() {
      clearInterval(timer)
      for (const res of clients.keys()) res.end()
      clients.clear()
    }
  }
}
