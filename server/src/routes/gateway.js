import express from 'express'
import { RouteTrie, validPath } from '../algorithms/RouteTrie.js'
import { forward } from '../services/proxy.js'
import { rateLimit } from '../middleware/rateLimit.js'
import { cacheMiddleware, mark } from '../middleware/cacheMiddleware.js'
import { requireCondition } from '../utils/validate.js'

export function gateway(runtime) {
  const router = express.Router()
  let indexed, trie
  router.use((req, res, next) => {
    runtime.observe(req, res)
    mark(res, 'BYPASS')
    const path = req.originalUrl.split('?')[0]
    requireCondition(validPath(path), 'Invalid gateway path')
    if (indexed !== runtime.config.value.routes) {
      indexed = runtime.config.value.routes
      trie = new RouteTrie(indexed)
    }
    // A disabled or method-restricted child must never fall through to its parent.
    const match = trie.matchValid(path, req.method)
    const route = match?.route
    requireCondition(route?.enabled, 'Route not found', 404)
    res.locals.route = route
    res.locals.path = route.upstreamPath + match.suffix + req.originalUrl.slice(path.length)
    if (!match.allowed) {
      res.set('Allow', route.methods.join(', '))
      requireCondition(false, 'Method not allowed', 405)
    }
    const identity = runtime.auth.client(req)
    requireCondition(!route.protected || identity, 'Authentication required', 401)
    res.locals.client = identity || req.socket.remoteAddress
    next()
  })
  router.use(rateLimit(runtime))
  router.use(express.raw({ type: () => true, limit: '256kb', inflate: false }))
  router.use(cacheMiddleware(runtime))
  router.use((req, res) => {
    if (res.destroyed) return
    const { route } = res.locals
    const target = runtime.pool.select(route.pool, res.locals.client)
    if (!target) res.locals.ticket?.finish(null)
    requireCondition(target, 'No available upstream', 503)
    res.locals.upstream = target.name
    res.set('X-Upstream', target.name)
    const path = res.locals.path
    forward(req, res, target, path, route.timeoutMs ?? runtime.config.value.settings.timeoutMs,
      (outcome, category, status) => {
        if (outcome && status >= 200 && status < 300 && ['POST','PUT','PATCH','DELETE'].includes(req.method)) {
          for (const id of route.cache?.invalidate || []) runtime.cache.invalidateRoute(id)
        }
        if (category) res.locals.category = category
        target.complete(outcome)
      }, runtime)
  })
  return router
}
