export function mark(res, status) {
  res.locals.cacheStatus = status
  res.set('X-GateGuard-Cache', status)
}

export function serve(res, value, status) {
  mark(res, status)
  res.set('Age', String(Math.max(0, Math.floor((Date.now() - value.originTime) / 1000))))
  res.set('Cache-Control', 'no-store')
  res.writeHead(200, value.headers)
  res.end(value.body)
}

export function cacheMiddleware({ cache }) {
  return async (req, res, next) => {
    const candidate = cache.key(req, res.locals.route)
    if (!candidate) return next()
    const value = cache.store.get(candidate.key)
    if (value) return serve(res, value, 'HIT')
    mark(res, 'MISS')
    res.locals.candidate = candidate
    if (cache.settings.coalescing) {
      const ticket = cache.flights.join(candidate.key, res, cache.settings)
      if (ticket?.leader) res.locals.ticket = ticket
      else if (ticket) {
        const shared = await ticket.promise
        if (res.destroyed) return
        if (cache.routes.get(candidate.route.id) !== candidate.route && cache.version(candidate.route.id) !== candidate.version)
          return res.status(409).json({ error: 'Route changed during request' })
        if (shared && cache.version(candidate.route.id) === candidate.version) return serve(res, shared, 'COALESCED')
      }
    }
    next()
  }
}
