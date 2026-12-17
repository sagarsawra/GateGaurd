// Insertion order doubles as an inactivity queue. Never evict an active client's debt.
class Clients {
  constructor(ttl, clock = Date.now, maxClients = 2000) {
    this.entries = new Map()
    this.ttl = ttl
    this.clock = clock
    this.maxClients = maxClients
  }
  prune(now = this.clock()) {
    for (const [id, entry] of this.entries) {
      if (now - entry.last < this.ttl) break
      this.entries.delete(id)
    }
  }
  consume(id) {
    const now = this.clock()
    this.prune(now)
    const entry = this.entries.get(id)
    if (!entry && this.entries.size >= this.maxClients) {
      return { allowed: false, remaining: 0, retryAfter: Math.ceil(this.ttl / 1000), saturated: true }
    }
    const state = entry || this.initial(now)
    const result = this.take(state, now)
    this.entries.delete(id)
    state.last = now
    this.entries.set(id, state)
    return result
  }
}

export class TokenBucket extends Clients {
  constructor({ capacity, refill }, clock, maxClients) {
    if (!Number.isInteger(capacity) || capacity < 1 || !Number.isFinite(refill) || refill <= 0)
      throw new RangeError('Invalid token bucket')
    super(Math.ceil(1000 * capacity / refill), clock, maxClients)
    this.capacity = capacity
    this.refill = refill
  }
  initial(now) { return { tokens: this.capacity, last: now } }
  take(state, now) {
    state.tokens = Math.min(this.capacity, state.tokens + Math.max(0, now - state.last) * this.refill / 1000)
    const allowed = state.tokens >= 1
    if (allowed) state.tokens--
    return { allowed, remaining: Math.floor(state.tokens),
      retryAfter: allowed ? 0 : Math.ceil((1 - state.tokens) / this.refill) }
  }
}

export class SlidingWindow extends Clients {
  constructor({ limit, windowMs }, clock, maxClients) {
    if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(windowMs) || windowMs < 1)
      throw new RangeError('Invalid sliding window')
    super(windowMs, clock, maxClients)
    this.limit = limit
  }
  initial() { return { times: [], head: 0 } }
  take(state, now) {
    while (state.head < state.times.length && state.times[state.head] <= now - this.ttl) state.head++
    // Compact only after the consumed prefix is at least as large as the live suffix.
    if (state.head && state.head * 2 >= state.times.length) {
      state.times = state.times.slice(state.head)
      state.head = 0
    }
    const count = state.times.length - state.head
    const allowed = count < this.limit
    if (allowed) state.times.push(now)
    return { allowed, remaining: this.limit - count - Number(allowed),
      retryAfter: allowed ? 0 : Math.ceil((state.times[state.head] + this.ttl - now) / 1000) }
  }
}
