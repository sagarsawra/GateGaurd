import { setTimeout as sleep } from 'node:timers/promises'
import { startMocks } from '../../../mock-services/src/app.js'
import { credentials } from '../storage/seed.js'
import { startGateway } from '../index.js'
import { begin } from './measure.js'

const labels = {
  cache: ['Cache off','Warm cache'], coalescing: ['Independent','Coalesced'],
  connections: ['Reuse off','Keep-alive'], weighted: ['Round Robin','Weighted'],
  least: ['Round Robin','Least connections']
}

export async function fixture(dir, config, signal) {
  const mocks = await startMocks([0,0,0], (await credentials(dir)).mock)
  let gateway
  const close = async () => {
    try { await gateway?.close() } finally { await mocks.close() }
  }
  try {
    gateway = await startGateway(0, { dir, ports: mocks.ports })
    const runtime = gateway.runtime
    const { mode, upstreamMs } = config
    const ids = runtime.config.value.upstreams.map(node => node.id)
    if (upstreamMs) {
      const slow = mode === 'least' ? ids.slice(0,1) : ids
      await Promise.all(slow.map(id => runtime.pool.simulate(id,'delay', upstreamMs)))
    }
    async function run(variant, repetition, tick) {
      const strategy = mode === 'weighted' || mode === 'least'
        ? !variant ? 'ROUND_ROBIN' : mode === 'weighted' ? 'WEIGHTED_ROUND_ROBIN' : 'LEAST_CONNECTIONS'
        : config.strategy
      await runtime.config.update(data => {
        data.rate.enabled = false
        data.balancers[0].strategy = strategy
        data.upstreams.forEach((n,i) => { n.weight = [5,3,2][i] })
        data.cache.enabled = mode === 'coalescing' || (mode === 'cache' && variant)
        data.cache.coalescing = mode === 'coalescing' && variant
        data.routes[0].cache = { enabled: true, ttlMs: 180000 }
        data.connections.keepAlive = mode !== 'connections' || variant
      })
      const data = runtime.config.value
      runtime.refreshLimits()
      runtime.cache.sync(data)
      runtime.cache.clear()
      runtime.connections.sync(data)
      await runtime.pool.sync(data)
      const base = 'http://127.0.0.1:' + gateway.port + '/gateway/products?key='
      const samples = []
      let errors = 0, rejected = 0, responseBytes = 0, hits = 0, coalesced = 0
      async function request(key, warm) {
        signal.throwIfAborted()
        const start = performance.now()
        const response = await fetch(base + key, { signal, redirect: 'error' })
        const bytes = await response.arrayBuffer()
        const elapsed = performance.now() - start
        const payload = JSON.parse(Buffer.from(bytes).toString())
        const correct = response.status === 200 && payload.query?.key === key &&
          ids.includes(payload.server) && payload.items?.[0]?.name === 'USB hub' && payload.items?.[1]?.id === 2
        if (warm) {
          if (!correct) throw new Error('Warm-up validation failed')
          return
        }
        if (response.status === 429) rejected++
        else if (!correct) errors++
        const decision = response.headers.get('x-gateguard-cache')
        if (decision === 'HIT') hits++
        if (decision === 'COALESCED') coalesced++
        responseBytes += bytes.byteLength
        samples.push(elapsed)
        tick()
      }
      const { total, warmup, concurrency, delayMs } = config
      const key = 'r' + repetition
      // Pre-warm sockets at the measured concurrency. Prime the hot key first.
      let warmed = 0
      if (mode === 'cache') { await request(key,true); warmed++ }
      while (warmed < warmup) {
        const chunk = Math.min(warmup-warmed,concurrency)
        await Promise.all(Array.from({length:chunk}, (_,i) => request(mode === 'coalescing' ? 'warm'+(warmed+i) : key,true)))
        warmed += chunk
      }
      const before = { ...mocks.counts }
      const sockets = runtime.connections.stats()
      const finish = begin()
      if (mode === 'coalescing') {
        // Each wave starts cold in both arms. No unbounded stream of duplicate keys.
        for (let i=0; i<total; i+=concurrency) {
          if (i && delayMs) await sleep(delayMs, null, { signal })
          await Promise.all(Array.from({ length: Math.min(concurrency, total-i) }, () => request(key + '-' + i)))
        }
      } else {
        let issued = 0
        async function worker() {
          while (issued < total) {
            issued++
            await request(key)
            if (issued < total && delayMs) await sleep(delayMs, null, { signal })
          }
        }
        await Promise.all(Array.from({length: Math.min(concurrency,total)}, worker))
      }
      const result = finish(samples)
      const distribution = Object.fromEntries(ids.map(id => [id, (mocks.counts[id] || 0) - (before[id] || 0)]))
      const upstream = Object.values(distribution).reduce((sum,n) => sum+n,0)
      const after = runtime.connections.stats()
      return { ...result, label: labels[mode][Number(variant)], group: mode, strategy, distribution, errors,
        errorRate: 100 * (errors + rejected) / total, rejected, upstream, hits, hitRatio: 100 * hits / total,
        coalesced, avoided: hits + coalesced, requestBytes: 0, responseBytes: responseBytes / total,
        opened: after.opened - sockets.opened, reused: after.reused - sockets.reused }
    }
    return { run, close }
  } catch (error) { await close(); throw error }
}
