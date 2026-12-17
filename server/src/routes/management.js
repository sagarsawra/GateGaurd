import express from 'express'
import { performanceRoutes } from './performance.js'
import { randomUUID } from 'node:crypto'
import { fields, requireCondition } from '../utils/validate.js'
import { defaults, destinations, methods } from '../config/schema.js'
import { logController } from '../controllers/logs.js'

export function management(runtime) {
  const router = express.Router()
  const { auth, config, requests, pool, stream, metrics, ports, simulator } = runtime
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!['GET', 'HEAD'].includes(req.method)) {
      requireCondition(req.get('x-gateguard') === 'dashboard', 'Missing CSRF header', 403)
    }
    next()
  })
  router.use(express.json({ limit: '16kb' }))
  router.get('/health', (req, res) => res.json({ status: 'ok', application: 'GateGuard' }))
  router.post('/auth/login', auth.login)
  router.use(auth.authenticate)
  router.get('/auth/me', (req, res) => res.json({ username: req.user.username, role: req.user.role }))
  router.post('/auth/logout', auth.logout)
  router.use((req, res, next) => ['GET', 'HEAD'].includes(req.method) ? next() : auth.admin(req, res, next))

  router.get('/config', (req, res) => res.json({ ...config.value, ports, destinations, methods, revision: runtime.revision }))
  router.get('/metrics', (req, res) => res.json(runtime.snapshot()))
  router.get('/metrics/timeseries', (req, res) => res.json(metrics.series()))
  router.get('/metrics/stream', (req, res) => {
    const origin = req.get('origin')
    requireCondition(!origin || origin === 'http://' + req.get('host'), 'Same-origin stream required', 403)
    stream.connect(req, res)
  })
  router.get('/logs', logController(requests))
  router.get('/logs/export', logController(requests, true))
  router.get('/circuit-breakers', (req, res) => res.json({ settings: config.value.breaker, nodes: pool.snapshot() }))

  async function save(res, section, change, status = 200) {
    const result = await config.update(change)
    runtime.revision++
    runtime.cache.sync(config.value)
    runtime.connections.sync(config.value)
    runtime.refreshLimits()
    await Promise.all([pool.sync(config.value), requests.retain(config.value.settings.logFiles),
      runtime.events.retain(config.value.settings.logFiles)])
    runtime.event({ type: 'configuration', section })
    res.status(status).json(result ?? { ok: true })
  }

  performanceRoutes(router, runtime, save)
  for (const section of ['routes', 'upstreams']) {
    const base = '/' + section
    router.get(base, (req, res) => res.json(config.value[section]))
    router.post(base, (req, res) => save(res, section, data => {
      const item = { ...req.body, id: randomUUID() }
      data[section].push(item)
      return item
    }, 201))
    router.put(base + '/:id', (req, res) => save(res, section, data => {
      const item = data[section].find(item => item.id === req.params.id)
      requireCondition(item, 'Item not found', 404)
      requireCondition(req.body && !Array.isArray(req.body) && typeof req.body === 'object', 'Invalid body')
      const updated = { ...item, ...req.body, id: item.id }
      data[section][data[section].indexOf(item)] = updated
      return updated
    }))
    router.delete(base + '/:id', (req, res) => save(res, section, data => {
      const index = data[section].findIndex(item => item.id === req.params.id)
      requireCondition(index >= 0, 'Item not found', 404)
      data[section].splice(index, 1)
    }))
  }
  for (const [path, key] of [['/rate-limits', 'rate'], ['/settings', 'settings'], ['/circuit-breakers/settings', 'breaker']]) {
    router.get(path, (req, res) => res.json(config.value[key]))
    router.put(path, (req, res) => save(res, key, data => {
      fields(req.body, Object.keys(data[key]))
      data[key] = { ...data[key], ...req.body }
      return data[key]
    }))
  }
  router.post('/upstreams/:id/simulate', async (req, res) => {
    fields(req.body, ['behavior', 'ms'])
    await pool.simulate(req.params.id, req.body.behavior, req.body.ms ?? 5000)
    res.json({ ok: true })
  })
  router.post('/settings/reset', async (req, res) => {
    requireCondition(req.body?.confirm === true, 'Reset confirmation required')
    await simulator.stop()
    await save(res, 'reset', data => { Object.assign(data, defaults(ports)) })
  })
  router.get('/simulator/status', (req, res) => res.json(simulator.status()))
  router.post('/simulator/start', (req, res) => res.status(202).json(simulator.start(req.body)))
  router.post('/simulator/stop', async (req, res) => res.json(await simulator.stop()))
  return router
}
