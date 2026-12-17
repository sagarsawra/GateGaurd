import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as yieldTurn } from 'node:timers/promises'
import { join } from 'node:path'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { listen, closeServer } from '../src/utils/http.js'
import { root } from '../src/config/env.js'
import { startGateway } from '../src/index.js'
import { credentials } from '../src/storage/seed.js'
import { clientToken } from '../src/services/auth.js'

async function until(check) {
  const deadline = performance.now()+5000
  while (!check()) {
    if (performance.now()>deadline) assert.fail('Condition not reached')
    await yieldTurn()
  }
}

test('Performance HTTP integration', {timeout:45000}, async t => {
  const dir = await mkdtemp(join(root,'.test-performance-'))
  let count = 0, gate, gateway
  const mock = await listen(async (req,res) => {
    if (req.url === '/health') return res.end()
    count++
    if (gate) await gate.promise
    if (res.destroyed) return
    const mode = new URL(req.url,'http://localhost').searchParams.get('mode')
    const text = JSON.stringify({url:req.url, count})
    res.setHeader('content-type','application/json')
    res.setHeader('cache-control',mode==='private' ? 'private' : 'public, max-age=60')
    if (mode==='cookie') res.setHeader('set-cookie','private=1')
    if (mode==='vary') res.setHeader('vary','X-Private')
    if (mode==='lang') res.setHeader('vary','Accept-Language')
    if (mode==='error') res.statusCode=500
    if (mode==='stream') { res.setHeader('content-type','text/event-stream'); res.write('event') }
    res.end(text)
  },0)
  const options = {dir, ports:[mock.address().port]}
  t.after(async () => {
    gate?.resolve()
    await gateway?.close()
    await closeServer(mock)
    await rm(dir,{recursive:true,force:true,maxRetries:3})
  })
  gateway = await startGateway(0,options)
  const passwords = JSON.parse(await readFile(join(dir,'demo.local'),'utf8'))
  const get = (path,opts) => fetch('http://127.0.0.1:'+gateway.port+path,opts)
  let admin, viewer
  const api = (path,method='GET',value,cookie=admin) => get('/api'+path,{method,headers:{
    'x-gateguard':'dashboard','content-type':'application/json',cookie:cookie||''},body:value && JSON.stringify(value)})
  const save = async (path,value) => {
    const res = await api(path,'PUT',value)
    const data = await res.json()
    assert.equal(res.status,200,JSON.stringify(data))
  }
  const products = (query='',opts) => get('/gateway/products'+query,opts)
  const decision = async request => (await request).headers.get('x-gateguard-cache')
  const login = async username => (await api('/auth/login','POST',{username,password:passwords[username]}))
    .headers.get('set-cookie').split(';')[0]
  admin = await login('admin')
  viewer = await login('viewer')
  await save('/rate-limits',{enabled:false})
  await save('/cache/settings',{enabled:true})
  await save('/routes/products',{cache:{enabled:true}})

  await t.test('Cache keys preserve raw repeated query order, safe Vary values and entry privacy', async () => {
    const path = '?secret=not-for-dashboard&a=1&a=2'
    const first = await products(path)
    assert.equal(await decision(first),'MISS')
    const second = await products(path)
    assert.equal(await decision(second),'HIT')
    assert.ok(second.headers.has('age'))
    assert.deepEqual(await first.json(),await second.json())
    assert.equal(await decision(products('?secret=not-for-dashboard&a=2&a=1')),'MISS')
    for (const lang of ['en','fr']) {
      const headers = {'accept-language':lang}
      assert.equal(await decision(products('?mode=lang',{headers})),'MISS')
      assert.equal(await decision(products('?mode=lang',{headers})),'HIT')
    }
    const metadata = await (await api('/cache/entries','GET',null,viewer)).json()
    assert.equal(metadata.length,4)
    assert.doesNotMatch(JSON.stringify(metadata),/not-for-dashboard|headers|body/)
    assert.equal((await api('/cache/entries/'+metadata[0].id,'DELETE')).status,200)
    assert.equal((await api('/cache/routes/products','DELETE')).status,200)
    assert.equal((await (await api('/cache/entries')).json()).length,0)
  })
  await t.test('Auth and IP limits run before cache hits and personal requests bypass sharing',async () => {
    const token = clientToken((await credentials(dir)).jwt,'demo')
    assert.equal(await decision(products()),'MISS')
    for (const headers of [{cookie:admin},{authorization:'Bearer '+token},{range:'bytes=1-10'},{'cache-control':'no-cache'}])
      assert.equal(await decision(products('',{headers})),'BYPASS')
    assert.equal((await products('',{headers:{authorization:'Bearer bad'}})).status,401)
    await save('/rate-limits',{enabled:true,algorithm:'sliding',limit:1})
    assert.equal(await decision(products()),'HIT')
    assert.equal((await products()).status,429)
    await save('/rate-limits',{enabled:false})
    await save('/routes/products',{protected:true})
    assert.equal((await products()).status,401)
    await save('/routes/products',{protected:false})
    assert.equal(await decision(products()),'MISS')
  })
  await t.test('Only public bounded 200 JSON qualifies and configured successful writes invalidate entries', async () => {
    for (const mode of ['private','cookie','vary','stream','error']) {
      for (let i=0;i<2;i++) assert.equal(await decision(products('?mode='+mode)),'BYPASS')
    }
    await save('/routes/echo',{cache:{enabled:false,invalidate:['products']}})
    await products()
    assert.equal(await decision(products()),'HIT')
    await get('/gateway/echo',{method:'POST'})
    assert.equal(await decision(products()),'MISS')
    await save('/cache/settings',{maxResponseBytes:5})
    assert.equal(await decision(products()),'BYPASS')
    await save('/cache/settings',{maxResponseBytes:1048576})
  })
  const groupSize = () => [...gateway.runtime.cache.flights.groups.values()].reduce((n,g)=>n+g.clients.size,0)
  await t.test('Concurrent cold misses share one request per key even after the leader disconnects', async () => {
    gate = Promise.withResolvers()
    const before = count
    const controller = new AbortController()
    const leader = products('?slow=A',{signal:controller.signal})
    await until(()=>count===before+1)
    const followers = Array.from({length:8},()=>products('?slow=A'))
    const another = products('?slow=B')
    await until(()=>groupSize()===10 && count===before+2)
    controller.abort()
    await assert.rejects(leader,{name:'AbortError'})
    await until(()=>groupSize()===9)
    gate.resolve()
    const values = await Promise.all(followers.map(decision))
    assert.ok(values.every(v=>v==='COALESCED'))
    assert.equal(await decision(another),'MISS')
    assert.equal(count,before+2)
    assert.equal(gateway.runtime.cache.flights.groups.size,0)
  })
  await t.test('Ineligible and failed responses release followers to independent forwarding', async () => {
    for (const mode of ['private','error']) {
      gate = Promise.withResolvers()
      const before = count
      const requests = [products('?mode='+mode),products('?mode='+mode)]
      await until(()=>groupSize()===2)
      gate.resolve()
      await Promise.all(requests)
      assert.equal(count,before+2)
      assert.equal(groupSize(),0)
      await products('?reset='+mode)
    }
  })
  await t.test('Pool changes preserve active reservations, prevent stale cache fills and track completions once', async () => {
    gate = Promise.withResolvers()
    const request = products('?active=1')
    await until(()=>groupSize()===1)
    await save('/load-balancers/Core',{strategy:'LEAST_CONNECTIONS',weights:{'node-01':5}})
    const {pool} = gateway.runtime
    assert.equal(pool.snapshot()[0].active,1)
    const selected = pool.select('Core','client')
    selected.complete(true)
    selected.complete(false)
    assert.equal(pool.snapshot()[0].active,1)
    await api('/cache/routes/products','DELETE')
    gate.resolve()
    await request
    assert.equal(pool.snapshot()[0].active,0)
    assert.equal(await decision(products('?active=1')),'MISS')
  })
  await t.test('Least connections releases timeout and cancelled reservations, breaker excludes open nodes',async () => {
    await save('/routes/products',{timeoutMs:120})
    await save('/circuit-breakers/settings',{threshold:1})
    gate = Promise.withResolvers()
    const controller = new AbortController()
    const pending = products('?aborted',{signal:controller.signal})
    await until(()=>groupSize()===1)
    controller.abort()
    await assert.rejects(pending)
    await until(()=>gateway.runtime.pool.snapshot()[0].active===0)
    assert.equal((await products('?timeout')).status,504)
    assert.equal((await products('?timeout')).status,503)
    assert.equal(gateway.runtime.pool.snapshot()[0].active,0)
    gate.resolve()
    await gateway.close()
    gateway = await startGateway(0,options)
    const policies = await (await api('/load-balancers')).json()
    assert.equal(policies[0].strategy,'LEAST_CONNECTIONS')
    assert.equal(gateway.runtime.pool.snapshot()[0].weight,5)
    assert.equal(gateway.runtime.config.value.cache.enabled,true)
  })
  await t.test('Verified sockets are reused only when enabled',async () => {
    for (let i=0;i<3;i++) await products('?socket='+i)
    const first = gateway.runtime.connections.stats()
    assert.ok(first.reused>=2)
    await save('/performance/connections/settings',{keepAlive:false})
    for (let i=0;i<3;i++) await products('?off='+i)
    const next = gateway.runtime.connections.stats()
    assert.equal(next.reused,first.reused)
    assert.equal(next.opened-first.opened,3)
  })
  await t.test('Live parameter routing preserves query and cannot fall through to less restrictive paths',async () => {
    const route = {...gateway.runtime.config.value.routes.find(r=>r.id==='echo'),path:'/gateway/echo/:id/events'}
    assert.equal((await api('/routes','POST',route)).status,201)
    const res = await get('/gateway/echo/abc/events/sub?x=2')
    assert.equal((await res.json()).url,'/api/echo/abc/sub?x=2')
    assert.equal((await get('/gateway/echo/a%2Fb')).status,400)
    assert.equal((await api('/routes','POST',{...route,path:'/gateway/echo/:other/events'})).status,409)
  })
  await t.test('API rejects viewer changes and invalid controls, supports cancellation and isolated HTTP runs',async () => {
    for (const [path, method] of [['/cache','DELETE'],['/cache/settings','PUT'],['/load-balancers/Core','PUT'],
      ['/benchmarks/start','POST'],['/benchmarks/stop','POST'],['/performance/connections/settings','PUT']])
      assert.equal((await api(path,method,{},viewer)).status,403)
    assert.equal((await api('/cache/settings','PUT',{maxBytes:-1})).status,400)
    assert.equal((await api('/load-balancers/Core','PUT',{strategy:'fake'})).status,400)
    assert.equal((await api('/benchmarks/start','POST',{url:'external'})).status,400)
    const before = gateway.runtime.metrics.total
    const start = input => api('/benchmarks/start','POST',input)
    assert.equal((await start({mode:'cache',upstreamMs:100})).status,202)
    assert.equal((await start({mode:'least'})).status,409)
    await api('/benchmarks/stop','POST')
    assert.equal(gateway.runtime.lab.status.state,'cancelled')
    for (const mode of ['cache','weighted','least','connections','coalescing']) {
      await start({mode,total:10,concurrency:5,repetitions:1,warmup:2})
      await gateway.runtime.lab.done
      assert.equal(gateway.runtime.lab.status.state,'completed')
      const result = await (await api('/benchmarks/results')).json()
      assert.ok(result.rows.every(r=>!r.invalid))
      if (mode==='cache') assert.equal(result.rows[1].hits,10)
      if (mode==='coalescing') assert.ok(result.rows[1].coalesced>0)
    }
    assert.equal(gateway.runtime.metrics.total,before)
  })
})
