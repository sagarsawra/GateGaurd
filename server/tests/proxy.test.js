import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { root } from '../src/config/env.js'
import { startGateway } from '../src/index.js'
import { listen, closeServer } from '../src/utils/http.js'
import { credentials } from '../src/storage/seed.js'
import { clientToken } from '../src/services/auth.js'

test('Proxy strips credentials and connection headers, denies redirects, handles aborts and never retries writes', async t => {
  const dir = await mkdtemp(join(root, '.test-proxy-'))
  let seen, hits = 0, gateway
  const mock = await listen((req, res) => {
    if (req.url === '/health') return res.end('ok')
    hits++
    seen = req.headers
    if (req.url === '/api/echo/redirect') {
      res.writeHead(302, { Location: '/api/users' })
      return res.end()
    }
    if (req.url === '/api/echo/error') return req.socket.destroy()
    if (req.url === '/api/echo/wait') return
    res.writeHead(201, { 'set-cookie': 'should-not-pass', 'x-service': 'present',
      'connection': 'x-internal', 'x-internal': 'private' })
    res.end('Created')
  }, 0)
  t.after(async () => {
    await gateway?.close()
    await closeServer(mock)
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  gateway = await startGateway(0, { dir, ports: [mock.address().port] })
  const base = 'http://127.0.0.1:' + gateway.port + '/gateway/echo'
  const token = clientToken((await credentials(dir)).jwt, 'test')
  const res = await fetch(base, { method: 'POST', body: 'body', headers: {
    Authorization: 'Bearer ' + token, Cookie: 'sensitive', 'x-demo-trace': 'visible',
    'x-mock-control': 'secret', 'x-forwarded-for': '1.2.3.4', 'x-api-key': 'secret' } })
  assert.equal(res.status, 201)
  assert.equal(await res.text(), 'Created')
  assert.equal(seen['x-demo-trace'], 'visible')
  for (const key of ['authorization','cookie','x-mock-control','x-forwarded-for','x-api-key']) assert.equal(seen[key], undefined)
  assert.equal(res.headers.get('set-cookie'), null)
  assert.equal(res.headers.get('x-internal'), null)
  assert.equal(res.headers.get('x-service'), 'present')
  assert.equal((await fetch(base + '/redirect')).status, 502)
  assert.equal(hits, 2)
  assert.equal((await fetch(base + '/error', { method: 'POST', body: '{}' })).status, 502)
  assert.equal(hits, 3)
  const abort = new AbortController()
  const request = fetch(base + '/wait', { signal: abort.signal })
  for (let i = 0; i < 100 && hits < 4; i++) await sleep(10)
  assert.equal(hits, 4)
  abort.abort()
  await assert.rejects(request, { name: 'AbortError' })
  for (let i = 0; i < 100 && gateway.runtime.metrics.active; i++) await sleep(10)
  assert.equal(gateway.runtime.metrics.active, 0)
  assert.equal(gateway.runtime.pool.snapshot()[0].active, 0)
  assert.equal(gateway.runtime.pool.snapshot()[0].failures, 2)
  assert.equal(gateway.runtime.requests.list()[0].status, 499)
})
