import { createHash } from 'node:crypto'
import { LRUCache } from '../algorithms/LRUCache.js'
import { publicRead } from '../config/cache.js'
import { RequestCoalescer } from './RequestCoalescer.js'

const safe = new Set(['host', 'connection', 'user-agent', 'accept', 'accept-language', 'accept-encoding',
  'sec-fetch-mode', 'sec-fetch-site', 'sec-fetch-dest', 'sec-ch-ua', 'sec-ch-ua-mobile','sec-ch-ua-platform',
  'upgrade-insecure-requests', 'priority', 'referer', 'origin'])
const representation = ['content-type', 'content-length', 'content-encoding', 'content-language', 'vary',
  'etag', 'last-modified', 'x-mock-server']

// Reject unknown directives. The cache has no validator or stale-serving path.
export function freshness(headers, limit, ttlMs, vary) {
  if (headers['set-cookie'] || headers['content-range'] || headers['transfer-encoding'] || headers.trailer ||
      headers.pragma || !/^application\/json(?:;|$)/i.test(headers['content-type'] || '') ||
      !/^\d+$/.test(headers['content-length']) || Number(headers['content-length']) > limit) return
  const variation = headers.vary?.toLowerCase().split(',').map(s => s.trim()) || []
  if (!variation.every(name => vary.includes(name))) return
  const directives = (headers['cache-control'] || '').toLowerCase().split(',').map(s => s.trim())
  if (!directives.includes('public')) return
  for (const rule of directives) {
    if (['public','must-revalidate','immutable','no-transform'].includes(rule)) continue
    const age = /^(?:s-maxage|max-age)=(\d+)$/.exec(rule)
    if (!age) return
    ttlMs = Math.min(ttlMs, Number(age[1]) * 1000)
  }
  const now = Date.now()
  const date = headers.date ? Date.parse(headers.date) : now
  const ageMs = Math.max(0, now - date, Number(headers.age || 0) * 1000)
  if (headers.expires) ttlMs = Math.min(ttlMs, Date.parse(headers.expires) - date)
  if (ttlMs > ageMs) return { originTime: now - ageMs, expires: now + ttlMs - ageMs }
}

export class CacheService {
  flights = new RequestCoalescer()
  versions = new Map()
  generation = 0
  reserved = 0
  counts = { HIT: 0, MISS: 0, BYPASS: 0, COALESCED: 0 }
  elapsed = { HIT: 0, MISS: 0 }
  constructor(config) {
    this.sync(config)
    this.timer = setInterval(() => this.store.removeExpiredEntries(), 1000)
  }
  close() { clearInterval(this.timer); this.flights.close(); this.clear() }
  sync({ cache, routes, upstreams }) {
    if (JSON.stringify(this.settings) !== JSON.stringify(cache)) {
      const previous = this.store?.counters
      this.settings = cache
      this.store = new LRUCache(cache)
      if (previous) this.store.counters = previous
    }
    const signature = JSON.stringify([cache, routes, upstreams])
    if (signature !== this.signature) this.clear()
    this.signature = signature
    this.routes = new Map(routes.map(route => [route.id, route]))
  }
  clear() {
    this.generation++
    this.versions.clear()
    this.store.clear()
  }
  invalidateRoute(id) {
    if (!this.routes.has(id)) return
    this.versions.set(id, (this.versions.get(id) || 0) + 1)
    this.store.invalidateRoute(id)
  }
  version(id) { return this.generation + '.' + (this.versions.get(id) || 0) }
  key(req, route) {
    if (!this.settings.enabled || !route.cache?.enabled || !publicRead(route) || req.method !== 'GET' ||
        this.routes.get(route.id) !== route || Object.keys(req.headers).some(name => !safe.has(name)) ||
        !/^(?:close|keep-alive)$/i.test(req.headers.connection || 'close')) return
    // Preserve the exact request target, including duplicate query values and their order.
    const version = this.version(route.id)
    const values = this.settings.vary.map(name => req.headers[name] ?? null)
    const key = createHash('sha256').update(JSON.stringify([route.id, version, req.method, req.originalUrl, values])).digest('hex')
    return { key, version, route }
  }
  capture(candidate, response) {
    const { route, version, key } = candidate
    const { headers } = response
    if (response.statusCode !== 200 || this.version(route.id) !== version) return
    const { maxResponseBytes, ttlMs, vary, maxBytes } = this.settings
    const meta = freshness(headers, maxResponseBytes, route.cache.ttlMs ?? ttlMs, vary)
    const length = Number(headers['content-length'])
    if (!meta || this.reserved + length > maxBytes) return
    this.reserved += length
    const body = Buffer.alloc(length)
    let offset = 0
    response.on('data', chunk => { chunk.copy(body, offset); offset += chunk.length })
    return success => {
      this.reserved -= length
      const now = Date.now()
      if (!success || length !== offset || meta.expires <= now || this.version(route.id) !== version) return
      const value = { routeId: route.id, body, originTime: meta.originTime,
        headers: Object.fromEntries(representation.filter(h => h in headers).map(h => [h, headers[h]])) }
      if (this.store.set(key, value, meta.expires - now)) return value
    }
  }
  entries() {
    const now = Date.now()
    return [...this.store.entries.values()].filter(n => n.expires > now).map(n => ({
      id: n.id, route: this.routes.get(n.value.routeId)?.path, bytes: n.bytes,
      created: n.created, accessed: n.accessed, ttlMs: n.expires - now, hits: n.hits
    }))
  }
  record(status, latency) {
    this.counts[status]++
    if (status in this.elapsed) this.elapsed[status] += latency
  }
  stats() {
    const { HIT: hits, MISS: misses, BYPASS: bypassed, COALESCED: coalesced } = this.counts
    return { ...this.store.getStatistics(), hits, misses, bypassed, coalesced,
      pending: this.flights.groups.size, failures: this.flights.failures,
      avoided: hits + coalesced, reserved: this.reserved, hitRatio: 100 * hits / (hits + misses || 1),
      hitMs: this.elapsed.HIT / (hits || 1), missMs: this.elapsed.MISS / (misses || 1) }
  }
}
