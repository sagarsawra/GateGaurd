import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import jwt from 'jsonwebtoken'
import { root } from '../src/config/env.js'
import { credentials } from '../src/storage/seed.js'
import { startMocks } from '../../mock-services/src/app.js'
import { startGateway } from '../src/index.js'
import { clientToken } from '../src/services/auth.js'
import { journal } from '../src/storage/journal.js'

async function temp(t) {
  const dir = await mkdtemp(join(root, '.test-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}

test('Real gateway with three independent listening upstreams', async t => {
  const dir = await temp(t)
  const secrets = await credentials(dir)
  const mocks = await startMocks([0,0,0], secrets.mock)
  const options = { dir, ports: mocks.ports }
  let gateway
  t.after(async () => { await gateway?.close(); await mocks.close() })
  gateway = await startGateway(0, options)
  const url = path => 'http://127.0.0.1:' + gateway.port + path
  const get = (path, opts) => fetch(url(path), opts)
  let admin, viewer
  const api = (path, method = 'GET', data, cookie = admin) => get('/api' + path, { method,
    headers: { 'content-type': 'application/json', 'x-gateguard': 'dashboard', cookie: cookie || '' },
    body: data && JSON.stringify(data) })
  async function json(response, status = 200) {
    response = await response
    const body = await response.json()
    assert.equal(response.status, status, JSON.stringify(body))
    return body
  }
  const update = (path, data, status = 200) => json(api(path, 'PUT', data), status)
  const simulate = (behavior, ms = 5000) => json(api('/upstreams/node-01/simulate', 'POST', { behavior, ms }))
  const stats = () => json(api('/metrics'))
  const passwords = JSON.parse(await readFile(join(dir, 'demo.local'), 'utf8'))

  await t.test('Session, invalid credentials, viewer restrictions, origin and CSRF checks', async () => {
    assert.equal((await api('/metrics')).status, 401)
    assert.equal((await api('/metrics/stream')).status, 401)
    assert.equal((await api('/auth/login', 'POST', { username: 'admin', password: 'invalid' })).status, 401)
    async function login(username) {
      const res = await api('/auth/login', 'POST', { username, password: passwords[username] })
      const cookie = res.headers.get('set-cookie')
      assert.match(cookie, /HttpOnly.*SameSite=Strict/)
      assert.deepEqual(await json(res), { username, role: username.toUpperCase() })
      return cookie.split(';')[0]
    }
    admin = await login('admin')
    viewer = await login('viewer')
    assert.equal((await json(api('/auth/me'))).role, 'ADMIN')
    assert.equal((await api('/settings', 'PUT', {}, viewer)).status, 403)
    assert.equal((await get('/api/metrics/stream', { headers: { cookie: admin, origin: 'http://localhost:5173' } })).status, 403)
    assert.equal((await api('/simulator/start', 'POST', {}, viewer)).status, 403)
    assert.equal((await api('/logs', 'GET', null, viewer)).status, 200)
    assert.equal((await get('/api/settings', { method: 'PUT', headers: { cookie: admin } })).status, 403)
    assert.equal((await get('/api/settings', { headers: { cookie: admin, origin: 'http://wrong.invalid' } })).status, 403)
    assert.equal((await fetch('http://127.0.0.1:' + mocks.ports[0] + '/_demo', { method: 'POST' })).status, 403)
    assert.equal((await stats()).metrics.total, 0)
  })
  await t.test('Real Round Robin, query, body, methods, status and headers', async () => {
    const servers = []
    for (let i = 0; i < 4; i++) {
      const res = await get('/gateway/products?page=2&tag=a&tag=b')
      servers.push(res.headers.get('x-upstream'))
      assert.equal(res.headers.get('x-mock-server'), servers[i])
      assert.deepEqual((await json(res)).query, { page: '2', tag: ['a','b'] })
    }
    assert.deepEqual(servers, ['node-01','node-02','node-03','node-01'])
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      const echo = await json(get('/gateway/echo/test?value=hiddenQuery', { method,
        headers: { 'Content-Type': 'application/json', 'X-Demo-Trace': 'trace', cookie: admin },
        body: '{"password":"hiddenBody"}' }))
      assert.equal(echo.method, method)
      assert.equal(echo.trace, 'trace')
      assert.equal(echo.body.password, 'hiddenBody')
      assert.equal(echo.path, '/api/echo/test')
    }
    assert.equal((await get('/gateway/products', { method: 'HEAD' })).status, 200)
    assert.equal((await get('/gateway/products', { method: 'POST' })).status, 405)
    assert.equal((await get('/gateway/echo', { method: 'POST', body: 'x'.repeat(270000) })).status, 413)
  })
  await t.test('Protected route accepts a gateway audience, rejects invalid, expired and dashboard JWTs', async () => {
    const path = '/gateway/users'
    assert.equal((await get(path)).status, 401)
    const bearer = token => get(path, { headers: { authorization: 'Bearer ' + token } })
    assert.equal((await bearer('invalid')).status, 401)
    assert.equal((await bearer(admin.split('=')[1])).status, 401)
    assert.equal((await bearer(jwt.sign({ sub: 'demo', exp: 1, iss: 'GateGuard', aud: 'gateway' }, secrets.jwt))).status, 401)
    assert.equal((await bearer(clientToken(secrets.jwt, 'tester'))).status, 200)
    assert.equal((await get(path, { headers: { cookie: admin, 'x-gateguard': 'dashboard' } })).status, 200)
  })
  await t.test('Validated routes, longest prefix, disabled child, dynamic deletion and concurrent writes', async () => {
    const route = (await json(api('/routes')))[0]
    await json(api('/routes', 'POST', { ...route, path: '/gateway/bad', upstreamPath: 'http://127.0.0.1' }), 400)
    await update('/upstreams/node-01', { port: 80 }, 400)
    await update('/settings', { timeoutMs: -1 }, 400)
    const child = await json(api('/routes', 'POST', { ...route, path: route.path + '/nested', upstreamPath: '/api/echo' }), 201)
    assert.equal((await json(get(child.path))).path, '/api/echo')
    await update('/routes/' + child.id, { enabled: false })
    assert.equal((await get(child.path)).status, 404)
    await json(api('/routes/' + child.id, 'DELETE'))
    await Promise.all([update('/settings', { timeoutMs: 1900 }), update('/settings', { healthTimeoutMs: 1000 })])
    const settings = await json(api('/settings'))
    assert.equal(settings.timeoutMs, 1900)
    assert.equal(settings.healthTimeoutMs, 1000)
  })
  await t.test('Global IP and override limits, spoofed addresses, 429 and independent clients', async () => {
    const rate = await update('/rate-limits', { by: 'ip', capacity: 1, refill: 1 })
    assert.equal((await get('/gateway/products')).status, 200)
    const limited = await get('/gateway/orders', { headers: { 'X-Forwarded-For': '10.0.0.1' } })
    assert.equal(limited.status, 429)
    assert.equal(limited.headers.get('retry-after'), '1')
    assert.equal(limited.headers.get('x-ratelimit-remaining'), '0')
    await update('/routes/orders', { rate: { ...rate, algorithm: 'sliding', by: 'client', limit: 1 } })
    assert.equal((await get('/gateway/orders')).status, 200)
    assert.equal((await get('/gateway/orders')).status, 429)
    assert.equal((await get('/gateway/orders', { headers: { authorization: 'Bearer ' + clientToken(secrets.jwt, 'x') } })).status, 200)
    await update('/routes/orders', { rate: null })
    await update('/rate-limits', { enabled: false })
  })
  await t.test('Health exclusion, upstream timeout and no eligible servers', async () => {
    await simulate('offline')
    assert.equal((await stats()).nodes[0].health.healthy, false)
    for (let i=0;i<5;i++) assert.notEqual((await get('/gateway/products')).headers.get('x-upstream'), 'node-01')
    await update('/upstreams/node-02', { enabled: false })
    await update('/upstreams/node-03', { enabled: false })
    assert.equal((await get('/gateway/products')).status, 503)
    await simulate('normal')
    await update('/routes/products', { timeoutMs: 60 })
    await simulate('delay', 180)
    assert.equal((await get('/gateway/products')).status, 504)
    await simulate('normal')
    await update('/routes/products', { timeoutMs: null })
    assert.equal((await get('/gateway/products')).status, 200)
  })
  await t.test('4xx ignored, HTTP 500 trips circuit independently of health, half-open recovery', async () => {
    await update('/circuit-breakers/settings', { threshold: 1, cooldownMs: 600 })
    assert.equal((await get('/gateway/products/missing')).status, 404)
    assert.equal((await stats()).nodes[0].failures, 0)
    await simulate('error')
    assert.equal((await get('/gateway/products')).status, 500)
    assert.equal((await get('/gateway/products')).status, 503)
    const { nodes } = await stats()
    assert.equal(nodes[0].state, 'OPEN')
    assert.equal(nodes[0].health.healthy, true)
    await simulate('normal')
    await sleep(650)
    assert.equal((await stats()).nodes[0].state, 'HALF_OPEN')
    assert.equal((await get('/gateway/products')).status, 200)
    assert.equal((await stats()).nodes[0].state, 'CLOSED')
  })
  await t.test('A temporary outage expires and periodic health checks automatically rejoin the node', async () => {
    await update('/settings', { intervalMs: 500 })
    await simulate('offline', 350)
    const previous = await stats()
    assert.equal(previous.nodes[0].health.healthy, false)
    assert.equal((await get('/gateway/products')).status, 503)
    let latest = previous
    for (let i = 0; i < 30 && !latest.nodes[0].health.healthy; i++) {
      await sleep(100)
      latest = await stats()
    }
    assert.equal(latest.nodes[0].health.healthy, true)
    assert.equal(latest.nodes[0].health.failures, 0)
    assert.equal(latest.metrics.total, previous.metrics.total + 1)
    assert.equal((await get('/gateway/products')).headers.get('x-upstream'), 'node-01')
  })
  await t.test('Authenticated SSE, request totals, log redaction, filtering and CSV export', async () => {
    const controller = new AbortController()
    const res = await get('/api/metrics/stream', { headers: { cookie: viewer }, signal: controller.signal })
    assert.match(res.headers.get('content-type'), /event-stream/)
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    async function snapshot() {
      while (!buffer.includes('\n\n')) {
        const { value, done } = await reader.read()
        assert.equal(done, false)
        buffer += decoder.decode(value, { stream: true })
      }
      const cut = buffer.indexOf('\n\n')
      const message = buffer.slice(0, cut)
      buffer = buffer.slice(cut + 2)
      return JSON.parse(message.split('data: ')[1])
    }
    const deadline = setTimeout(() => controller.abort(), 5000)
    try {
      const current = await snapshot()
      await get('/gateway/products')
      let next = await snapshot()
      if (next.metrics.total === current.metrics.total) next = await snapshot()
      assert.equal(next.metrics.total, current.metrics.total + 1)
    } finally {
      clearTimeout(deadline)
      controller.abort()
    }
    const before = await stats()
    await get('/gateway/products')
    const after = await stats()
    assert.equal(after.metrics.total, before.metrics.total + 1)
    assert.equal(after.metrics.blocked, 2)
    assert.equal(after.metrics.transitions, 3)
    assert.ok(after.metrics.p95 > 0)
    assert.equal((await json(api('/logs?status=429'))).total, 2)
    const logs = await (await api('/logs/export')).text()
    for (const value of ['hiddenQuery','hiddenBody',admin,passwords.admin,'authorization']) assert.ok(!logs.includes(value))
    const csv = await (await api('/logs/export?format=csv&method=POST')).text()
    assert.match(csv, /"POST"/)
    assert.doesNotMatch(csv, /"GET"/)
  })
  await t.test('Bounded local simulator, exclusion, cancellation and completed run', async () => {
    const run = { method: 'GET', total: 50, delayMs: 80, concurrency: 2, routeId: 'products' }
    const start = data => api('/simulator/start', 'POST', data)
    for (const invalid of [{ total: 1001 }, { concurrency: 21 }, { routeId: 'bad' }, { url: 'external' }])
      assert.equal((await start({ ...run, ...invalid })).status, 400)
    await json(start(run), 202)
    await json(start(run), 409)
    assert.equal((await json(api('/simulator/stop', 'POST'))).state, 'stopped')
    await json(start({ ...run, delayMs: 0, total: 6 }), 202)
    await gateway.runtime.simulator.done
    const status = await json(api('/simulator/status'))
    assert.equal(status.successful, 6)
    assert.equal(status.distribution['node-01'], 6)
  })
  await t.test('Persisted config, accounts and request history survive restart', async () => {
    await gateway.close()
    gateway = await startGateway(0, options)
    assert.equal((await json(api('/settings'))).timeoutMs, 1900)
    assert.equal((await json(api('/upstreams')))[2].enabled, false)
    assert.ok((await json(api('/logs'))).total > 20)
    assert.equal((await stats()).metrics.total, 0)
    assert.equal((await api('/settings/reset','POST',{})).status, 400)
    await json(api('/settings/reset','POST',{confirm:true}))
    assert.equal((await json(api('/upstreams')))[2].enabled, true)
    assert.match((await api('/auth/logout','POST')).headers.get('set-cookie'), /Expires=/)
  })
  await t.test('Login attempts are bounded and ignore forwarded IPs', async () => {
    for (let i = 0; i <= 10; i++) {
      const response = await get('/api/auth/login', {
        method: 'POST', body: '{}',
        headers: { 'x-gateguard': 'dashboard', 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.' + i }
      })
      assert.equal(response.status, i === 10 ? 429 : 400)
    }
  })
})

test('Malformed configuration is preserved and rejected', async t => {
  const dir = await temp(t)
  const path = join(dir, 'config.json')
  await writeFile(path, '{bad')
  await assert.rejects(startGateway(0, { dir }), /Invalid config.json/)
  assert.equal(await readFile(path, 'utf8'), '{bad')
})

test('Bounded journal rotates and reloads only valid recent entries', async t => {
  const dir = await temp(t)
  const log = await journal(dir, 'events', 2, 8)
  for (let i=0;i<400;i++) log.add({ type: 'event', timestamp: new Date().toISOString(), i, text: 'x'.repeat(3000) })
  await log.flush()
  assert.equal(log.list().length, 8)
  const loaded = await journal(dir, 'events', 1, 8)
  assert.equal(loaded.list()[0].i, 399)
  await assert.rejects(readFile(join(dir, 'events.1.jsonl')), { code: 'ENOENT' })
})
