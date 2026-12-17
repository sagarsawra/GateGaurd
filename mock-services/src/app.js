import express from 'express'
import { timingSafeEqual } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { listen, closeServer } from '../../server/src/utils/http.js'

export function createMock(name, secret, onRequest = () => {}) {
  const app = express()
  app.disable('x-powered-by')
  let mode = 'normal'
  let delayMs = 0
  let until = 0
  app.use((req, res, next) => {
    res.set('X-Mock-Server', name)
    next()
  })
  app.post('/_demo', express.json({ limit: '1kb' }), (req, res) => {
    const auth = Buffer.from(req.get('x-mock-control') || '')
    const expected = Buffer.from(secret)
    if (!expected.length || auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
      return res.sendStatus(403)
    }
    const { behavior, ms } = req.body || {}
    if (!['normal', 'delay', 'error', 'offline'].includes(behavior) ||
        !Number.isInteger(ms) || ms < 1 || ms > 60000) return res.sendStatus(400)
    mode = behavior
    delayMs = ms
    until = mode === 'offline' ? Date.now() + ms : 0
    res.json({ server: name, mode, until, delayMs })
  })
  app.use(async (req, res, next) => {
    if (req.path.startsWith('/api/')) onRequest(name)
    if (until && Date.now() >= until) { mode = 'normal'; until = 0 }
    if (mode === 'offline') return res.status(503).json({ server: name, error: 'Unavailable' })
    if (mode === 'delay') {
      const controller = new AbortController()
      const abort = () => controller.abort()
      res.once('close', abort)
      try { await delay(delayMs, null, { signal: controller.signal }) }
      catch (error) { if (error.name !== 'AbortError') throw error }
      finally { res.off('close', abort) }
    }
    if (res.destroyed) return
    // Application errors can trip a circuit while the health endpoint stays green.
    if (req.path === '/health') return res.json({ server: name, status: 'ok' })
    if (mode === 'error') return res.status(500).json({ server: name, error: 'Demo failure' })
    next()
  })
  const resources = {
    products: [{ id: 1, name: 'USB hub' }, { id: 2, name: 'Keyboard' }],
    users: [{ id: 1, name: 'Alex' }, { id: 2, name: 'Sam' }],
    orders: [{ id: 1, product: 2, quantity: 3 }]
  }
  for (const [resource, items] of Object.entries(resources)) {
    app.get('/api/' + resource, (req, res) => {
      if (resource !== 'users') res.set('Cache-Control', 'public')
      res.json({ server: name, query: req.query, items })
    })
  }
  app.all(/^\/api\/echo(?:\/.*)?$/, express.json({ limit: '256kb', strict: false }), (req, res) => {
    res.json({ server: name, method: req.method, path: req.path, query: req.query,
      trace: req.get('x-demo-trace'), body: req.body })
  })
  app.use((req, res) => res.status(404).json({ server: name, error: 'Unknown resource' }))
  app.use((err, req, res, next) => res.status(400).json({ server: name, error: 'Invalid body' }))
  return app
}

export async function startMocks(ports, secret) {
  const servers = []
  const counts = {}
  const count = name => { counts[name] = (counts[name] || 0) + 1 }
  const close = () => Promise.all(servers.map(closeServer))
  try {
    for (const [i, port] of ports.entries()) servers.push(await listen(createMock('node-0' + (i + 1), secret, count), port))
    return { ports: servers.map(server => server.address().port), close, counts }
  } catch (error) { await close(); throw error }
}
