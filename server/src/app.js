import express from 'express'
import helmet from 'helmet'
import cors from 'cors'
import { dataDir, mockPorts, origins } from './config/env.js'
import { defaults, validateConfig } from './config/schema.js'
import { openConfig } from './storage/files.js'
import { journal, Ring } from './storage/journal.js'
import { Lab } from './benchmarks/lab.js'
import { credentials, seedUsers } from './storage/seed.js'
import { createAuth } from './services/auth.js'
import { CacheService } from './services/cacheService.js'
import { Connections } from './services/connections.js'
import { Pool } from './services/pool.js'
import { liveStream, Metrics, observer } from './services/metrics.js'
import { Simulator } from './services/simulator.js'
import { management } from './routes/management.js'
import { gateway } from './routes/gateway.js'
import { requireCondition } from './utils/validate.js'

export async function createGateway({ dir = dataDir, ports = mockPorts } = {}) {
  const config = await openConfig(dir, () => defaults(ports), data => validateConfig(data, ports))
  const secrets = await credentials(dir)
  const users = await seedUsers(dir)
  const requests = await journal(dir, 'requests', config.value.settings.logFiles, 5000)
  const events = await journal(dir, 'events', config.value.settings.logFiles, 500)
  const metrics = new Metrics()
  function event(entry) {
    if (entry.type === 'circuit') metrics.transitions++
    events.add({ timestamp: new Date().toISOString(), ...entry })
  }
  const auth = createAuth(users, secrets.jwt, event)
  const pool = new Pool(event, secrets.mock)
  await pool.sync(config.value)
  const simulator = new Simulator(config, secrets.jwt)
  const cache = new CacheService(config.value)
  const connections = new Connections(config.value)
  const history = new Ring(60)
  const lab = new Lab()
  let last = cache.stats()
  const sampling = setInterval(() => {
    const stats = cache.stats()
    history.push({ time: Date.now(), hits: stats.hits - last.hits, misses: stats.misses - last.misses,
      bytes: stats.bytes, memory: 100 * stats.bytes / config.value.cache.maxBytes })
    last = stats
  }, 1000)
  function snapshot() {
    const nodes = pool.snapshot()
    return { metrics: metrics.summary(), series: metrics.series(), nodes,
      performance: { cache: cache.stats(), connections: connections.stats(), history: history.list().reverse() },
      benchmark: lab.status,
      events: events.list().filter(e => e.type === 'circuit').slice(0, 30),
      recent: requests.list().slice(0, 6), revision: runtime.revision, simulator: simulator.status(),
      dropped: requests.dropped + events.dropped }
  }
  const stream = liveStream(snapshot)
  const runtime = { config, ports, auth, pool, requests, events, event, metrics, snapshot, stream, simulator,
    cache, connections, history, lab, observe: observer(metrics, requests, secrets.jwt, cache), revision: 0 }

  const app = express()
  app.disable('x-powered-by')
  app.disable('etag')
  app.enable('case sensitive routing')
  app.use(helmet({ strictTransportSecurity: false }))
  app.use((req, res, next) => {
    requireCondition(['localhost', '127.0.0.1'].includes(req.hostname), 'Invalid host', 403)
    const origin = req.get('origin')
    requireCondition(!origin || origins.includes(origin), 'Origin denied', 403)
    next()
  })
  app.use(cors({ origin: origins, credentials: true, preflightContinue: true }))
  app.use('/api', (req, res, next) => req.method === 'OPTIONS' ? res.sendStatus(204) : next(), management(runtime))
  app.use('/gateway', gateway(runtime))
  app.use((req, res) => res.status(404).json({ error: 'Not found' }))
  app.use((error, req, res, next) => {
    if (res.headersSent || res.destroyed) return
    const status = error.status >= 400 && error.status < 600 ? error.status : 500
    if (status === 500) console.error('GateGuard request failed:', error.code || error.name)
    const fallback = status === 500 ? 'Internal server error' : status === 413 ? 'Body too large' : 'Invalid request'
    res.status(status).json({ error: error.publicMessage || fallback })
  })

  const maintenance = setInterval(() => runtime.prune(), 30000)
  return {
    app, runtime,
    async close() {
      clearInterval(maintenance)
      clearInterval(sampling)
      await lab.stop()
      stream.close()
      cache.close()
      connections.close()
      await simulator.stop()
      await config.flush()
      await pool.close()
      await Promise.all([requests.flush(), events.flush()])
    }
  }
}
