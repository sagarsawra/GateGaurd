import { performance } from 'node:perf_hooks'
import { host } from '../config/env.js'
import { CircuitBreaker } from '../algorithms/CircuitBreaker.js'
import { BalancerManager } from './balancers.js'
import { choice, integer, requireCondition } from '../utils/validate.js'

function address(port) { return 'http://' + host + ':' + port }

export class Pool {
  nodes = new Map()
  balancer = new BalancerManager()
  sequence = 0
  pending = new Set()
  shutdown = new AbortController()

  constructor(event, secret) {
    this.event = event
    this.secret = secret
  }

  sync({ upstreams, settings, breaker, balancers }) {
    const next = new Map()
    for (const item of upstreams) {
      let node = this.nodes.get(item.id)
      if (!node || item.port !== node.port) {
        node = { active: 0, requests: 0, responses: 0, totalMs: 0, mode: 'normal', until: 0,
          health: { healthy: false, status: null, latency: null, failures: 0, checked: null, success: null } }
        Object.assign(node, { failed: 0, completed: 0, lastSelection: 0 })
        node.circuit = new CircuitBreaker(breaker, transition => {
          if (this.nodes.get(node.id) !== node || this.shutdown.signal.aborted) return
          this.event({ type: 'circuit', upstream: node.name, ...transition })
          if (transition.state === 'OPEN') {
            clearTimeout(node.recovery)
            const recheck = () => {
              if (node.circuit.retryAt > Date.now()) {
                node.recovery = setTimeout(recheck, node.circuit.retryAt - Date.now() + 1)
                return
              }
              node.circuit.eligible()
              this.balancer.update(node)
            }
            node.recovery = setTimeout(recheck, node.circuit.settings.cooldownMs + 1)
          }
        })
      }
      Object.assign(node, item)
      node.circuit.settings = breaker
      next.set(item.id, node)
    }
    for (const node of this.nodes.values()) if (next.get(node.id) !== node) clearTimeout(node.recovery)
    this.nodes = next
    this.balancer.sync(next, balancers)
    if (this.settings?.intervalMs !== settings.intervalMs) {
      clearInterval(this.timer)
      this.timer = setInterval(() => this.checkAll(), settings.intervalMs)
    }
    this.settings = settings
    return this.checkAll()
  }

  checkAll() {
    return Promise.all([...this.nodes.values()].map(node => {
      if (node.checking) return node.checking
      const job = this.check(node).finally(() => {
        node.checking = null
        this.pending.delete(job)
      })
      this.pending.add(job)
      node.checking = job
      return job
    }))
  }

  async check(node) {
    const start = performance.now()
    let status = null
    try {
      const response = await fetch(address(node.port) + '/health', {
        signal: AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(this.settings.healthTimeoutMs)]),
        redirect: 'error'
      })
      await response.body?.cancel()
      status = response.status
    } catch { /* A failed probe is independent of request failures. */ }
    const healthy = status >= 200 && status < 300
    const checked = Date.now()
    const previous = node.health
    node.health = { status, healthy, checked, latency: Math.round(performance.now() - start),
      failures: healthy ? 0 : previous.failures + 1, success: healthy ? checked : previous.success }
    if (!this.shutdown.signal.aborted && previous.healthy !== healthy) {
      if (this.nodes.get(node.id) === node) this.balancer.update(node)
      this.event({ type: 'health', upstream: node.name, healthy })
    }
  }

  select(pool, key) {
    const node = this.balancer.select(pool, key)
    if (!node) return null
    const release = node.circuit.acquire()
    const start = performance.now()
    node.active++
    node.requests++
    node.lastSelection = ++this.sequence
    this.balancer.update(node)
    let completed = false
    return { name: node.name, port: node.port, complete: outcome => {
      if (completed) return
      completed = true
      node.active--
      node.completed++
      if (outcome === false) node.failed++
      if (outcome !== null) {
        node.responses++
        node.totalMs += performance.now() - start
      }
      release(outcome)
      if (this.nodes.get(node.id) === node) this.balancer.update(node)
    } }
  }

  snapshot() {
    return [...this.nodes.values()].map(node => {
      const { id, port, name, pool, enabled, health, circuit, requests, active, until } = node
      circuit.eligible()
      if (until && Date.now() >= until) node.mode = 'normal'
      return { id, name, pool, enabled, address: address(port), port, health, requests, active,
        weight: node.weight, completed: node.completed, failed: node.failed, lastSelection: node.lastSelection,
        avgMs: node.responses ? node.totalMs / node.responses : 0, mode: node.mode,
        state: circuit.state, failures: circuit.failures, retryAt: circuit.retryAt, probing: circuit.probing }
    })
  }

  async simulate(id, behavior, ms) {
    choice(behavior, ['offline', 'normal', 'delay', 'error'], 'simulation')
    integer(ms, 1, 60000, 'Duration')
    const node = this.nodes.get(id)
    requireCondition(node, 'Server not found', 404)
    try {
      const response = await fetch(address(node.port) + '/_demo', { method: 'POST', redirect: 'error',
        signal: AbortSignal.timeout(2000), headers: { 'content-type': 'application/json', 'x-mock-control': this.secret },
        body: JSON.stringify({ behavior, ms }) })
      if (!response.ok) throw new Error()
      const data = await response.json()
      node.mode = behavior
      node.until = data.until
    } catch { requireCondition(false, 'Local demo control unavailable', 502) }
    this.event({ type: 'simulation', upstream: node.name, behavior })
    await this.checkAll()
  }

  async close() {
    clearInterval(this.timer)
    for (const node of this.nodes.values()) clearTimeout(node.recovery)
    this.shutdown.abort()
    await Promise.all(this.pending)
  }
}
