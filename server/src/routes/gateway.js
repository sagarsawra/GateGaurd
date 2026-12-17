import express from 'express'
import { forward } from '../services/proxy.js'
import { rateLimit } from '../middleware/rateLimit.js'
import { requireCondition } from '../utils/validate.js'

export function gateway(runtime) {
  const router = express.Router()
  router.use((req, res, next) => {
    runtime.observe(req, res)
    const path = req.originalUrl.split('?')[0]
    requireCondition(/^\/gateway(?:\/[\w-]+)+\/?$/.test(path) && path.length <= 256, 'Invalid gateway path')
    // A disabled or method-restricted child must never fall through to its parent.
    const route = runtime.config.value.routes.filter(item =>
      item.path === path || path.startsWith(item.path + '/'))
      .sort((a, b) => b.path.length - a.path.length)[0]
    requireCondition(route?.enabled, 'Route not found', 404)
    res.locals.route = route
    if (!route.methods.includes(req.method)) {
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
  router.use((req, res) => {
    if (res.destroyed) return
    const { route } = res.locals
    const target = runtime.pool.select(route.pool)
    requireCondition(target, 'No available upstream', 503)
    res.locals.upstream = target.name
    res.set('X-Upstream', target.name)
    const path = route.upstreamPath + req.originalUrl.slice(route.path.length)
    forward(req, res, target, path, route.timeoutMs ?? runtime.config.value.settings.timeoutMs,
      (outcome, category) => {
        if (category) res.locals.category = category
        target.complete(outcome)
      })
  })
  return router
}
