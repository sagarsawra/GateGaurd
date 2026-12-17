import test from 'node:test'
import assert from 'node:assert/strict'
import { TokenBucket, SlidingWindow } from '../src/algorithms/limits.js'
import { RoundRobinBalancer } from '../src/algorithms/RoundRobinBalancer.js'
import { CircuitBreaker } from '../src/algorithms/CircuitBreaker.js'

test('Token Bucket spends initial capacity, rejects, refills fractionally and isolates keys', () => {
  let now = 0
  const bucket = new TokenBucket({ capacity: 2, refill: 2 }, () => now)
  assert.equal(bucket.consume('a').remaining, 1)
  assert.equal(bucket.consume('a').remaining, 0)
  assert.deepEqual(bucket.consume('a'), { allowed: false, remaining: 0, retryAfter: 1 })
  assert.equal(bucket.consume('b').remaining, 1)
  now = 400
  assert.equal(bucket.consume('a').allowed, false)
  now = 500
  assert.equal(bucket.consume('a').allowed, true)
  now = 5000
  assert.equal(bucket.consume('a').remaining, 1)
  assert.equal(bucket.entries.size, 1)
})

test('Sliding Window expires on the exact boundary and does not count rejected hits', () => {
  let now = 1
  const window = new SlidingWindow({ limit: 2, windowMs: 2500 }, () => now)
  assert.equal(window.consume('a').remaining, 1)
  now = 500
  assert.equal(window.consume('a').remaining, 0)
  assert.equal(window.consume('a').retryAfter, 3)
  assert.equal(window.consume('b').remaining, 1)
  now = 2500
  assert.equal(window.consume('a').allowed, false)
  now++
  assert.equal(window.consume('a').remaining, 0)
  assert.equal(window.consume('a').allowed, false)
  now = 3000
  assert.equal(window.consume('a').allowed, true)
  now += 2500
  window.prune()
  assert.equal(window.entries.size, 0)
})

test('Tracking saturation fails closed without evicting an active client', () => {
  const window = new SlidingWindow({ limit: 1, windowMs: 2000 }, () => 1, 1)
  assert.ok(window.consume('a').allowed)
  assert.ok(window.consume('b').saturated)
  assert.equal(window.consume('a').allowed, false)
  assert.throws(() => new SlidingWindow({ limit: 1, windowMs: 0 }))
  assert.throws(() => new TokenBucket({ capacity: 0, refill: 1 }))
})

test('Round Robin handles independent pools, unhealthy members, removal, addition and exhaustion', () => {
  const rr = new RoundRobinBalancer()
  const members = [1,2,3].map(id => ({ id, healthy: true }))
  const pick = (pool = 'a') => rr.select(pool, members, s => s.healthy)?.id
  assert.deepEqual([pick(), pick(), pick('b'), pick(), pick()], [1,2,1,3,1])
  members[1].healthy = false
  assert.equal(pick(), 3)
  members.pop()
  assert.equal(pick(), 1)
  members[0].healthy = false
  assert.equal(pick(), undefined)
  members.push({ id: 4, healthy: true })
  assert.equal(pick(), 4)
  assert.equal(rr.select('c', []), null)
})

test('Circuit breaker allows one recovery probe, ignores stale completions and recovers', () => {
  let now = 0
  const events = []
  const circuit = new CircuitBreaker({ threshold: 2, cooldownMs: 100 }, e => events.push(e.state), () => now)
  const stale = circuit.acquire()
  circuit.acquire()(false)
  assert.equal(circuit.state, 'CLOSED')
  circuit.acquire()(true)
  assert.equal(circuit.failures, 0)
  circuit.acquire()(false)
  circuit.acquire()(false)
  stale(true)
  assert.equal(circuit.state, 'OPEN')
  now = 99
  assert.equal(circuit.acquire(), null)
  now = 100
  const probe = circuit.acquire()
  assert.equal(circuit.acquire(), null)
  assert.equal(circuit.state, 'HALF_OPEN')
  probe(false)
  assert.equal(circuit.state, 'OPEN')
  now = 200
  circuit.acquire()(null)
  circuit.acquire()(true)
  assert.equal(circuit.failures, 0)
  assert.deepEqual(events, ['OPEN', 'HALF_OPEN', 'OPEN', 'HALF_OPEN', 'CLOSED'])
})
