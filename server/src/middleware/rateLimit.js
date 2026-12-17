import { TokenBucket, SlidingWindow } from '../algorithms/limits.js'

export function rateLimit(runtime) {
  const scopes = new Map()
  runtime.prune = () => {
    for (const { limiter } of scopes.values()) limiter.prune()
  }
  runtime.refreshLimits = () => {
    const { routes, rate } = runtime.config.value
    for (const [key, scope] of scopes) {
      const rule = key === 'global' ? rate : routes.find(route => route.id === key)?.rate
      if (JSON.stringify(rule) !== scope.signature) {
        scopes.delete(key)
        delete runtime.metrics.allowances[key]
      }
    }
  }
  return (req, res, next) => {
    const { route, client } = res.locals
    const rule = route.rate ?? runtime.config.value.rate
    if (!rule.enabled) return next()
    const key = route.rate ? route.id : 'global'
    if (!scopes.has(key)) {
      const Algorithm = rule.algorithm === 'token' ? TokenBucket : SlidingWindow
      scopes.set(key, { limiter: new Algorithm(rule, Date.now, 256), signature: JSON.stringify(rule) })
    }
    const id = rule.by === 'ip' ? req.socket.remoteAddress : client
    const result = scopes.get(key).limiter.consume(id)
    const limit = rule.algorithm === 'token' ? rule.capacity : rule.limit
    res.set({ 'X-RateLimit-Limit': String(limit), 'X-RateLimit-Remaining': String(result.remaining) })
    res.locals.decision = result.allowed ? 'accepted' : 'rejected'
    runtime.metrics[res.locals.decision]++
    runtime.metrics.allowances[key] = { limit, remaining: result.remaining, at: Date.now() }
    if (result.allowed) return next()
    res.locals.category = 'rate_limit'
    res.set('Retry-After', String(result.retryAfter))
    res.status(429).json({ error: 'Rate limit exceeded', retryAfter: result.retryAfter })
  }
}
