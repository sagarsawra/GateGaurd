import { setTimeout as sleep } from 'node:timers/promises'
import { host } from '../config/env.js'
import { choice, fields, integer, requireCondition } from '../utils/validate.js'
import { clientToken } from './auth.js'
import { percentile } from './metrics.js'

export class Simulator {
  constructor(config, secret) {
    this.config = config
    this.secret = secret
  }
  status() {
    if (!this.run) return { state: 'idle' }
    const { started, ended, durations, ...result } = this.run
    const elapsed = (ended || performance.now()) - started
    const sorted = durations.slice().sort((a,b) => a - b)
    return { ...result, elapsed, completed: durations.length, rps: 1000 * durations.length / (elapsed || 1),
      average: durations.reduce((a,b) => a+b, 0) / (durations.length || 1),
      p95: percentile(sorted, .95), p99: percentile(sorted, .99) }
  }
  start(input) {
    requireCondition(this.port, 'Local gateway is not listening', 503)
    requireCondition(this.run?.state !== 'running', 'A test is already running', 409)
    fields(input, ['routeId', 'method', 'total', 'concurrency', 'delayMs'])
    const { routeId, method, total, concurrency, delayMs } = input
    const route = this.config.value.routes.find(r => r.id === routeId && r.enabled)
    requireCondition(route, 'Select an enabled route')
    choice(method, route.methods, 'route method')
    choice(method, route.upstreamPath === '/api/echo' ? ['GET', 'HEAD', 'POST'] : ['GET', 'HEAD'], 'test method')
    integer(total, 1, 1000, 'Requests')
    integer(concurrency, 1, 20, 'Concurrency')
    integer(delayMs, 0, 2000, 'Delay')
    const run = this.run = { ...input, path: route.path, state: 'running', started: performance.now(),
      durations: [], successful: 0, failed: 0, blocked: 0, distribution: Object.create(null) }
    this.controller = new AbortController()
    const { signal } = this.controller
    const path = route.path.replace(/:[\w]+|\*/g, 'example')
    const url = 'http://' + host + ':' + this.port + path
    const authorization = 'Bearer ' + clientToken(this.secret, 'simulator')
    let issued = 0
    const worker = async () => {
      while (!signal.aborted && issued < total) {
        issued++
        const start = performance.now()
        try {
          const response = await fetch(url, { method, headers: { authorization, 'content-type': 'application/json' },
            body: method === 'POST' ? '{"demo":true}' : undefined, signal, redirect: 'error' })
          await response.arrayBuffer()
          const name = response.headers.get('x-upstream')
          if (name) run.distribution[name] = (run.distribution[name] || 0) + 1
          if (response.status === 429) run.blocked++
          else if (response.ok) run.successful++
          else run.failed++
        } catch {
          if (signal.aborted) return
          run.failed++
        }
        run.durations.push(performance.now() - start)
        if (delayMs && issued < total) await sleep(delayMs, null, { signal }).catch(() => {})
      }
    }
    this.done = Promise.all(Array.from({ length: Math.min(total, concurrency) }, worker)).then(() => {
      run.state = signal.aborted ? 'stopped' : 'completed'
      run.ended = performance.now()
    })
    return this.status()
  }
  async stop() {
    this.controller?.abort()
    await this.done
    return this.status()
  }
}
