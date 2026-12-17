import { randomUUID } from 'node:crypto'
import { DoublyLinkedList } from './DoublyLinkedList.js'

export class LRUCache {
  list = new DoublyLinkedList()
  entries = new Map()
  ids = new Map()
  bytes = 0
  counters = { hits: 0, misses: 0, evictions: 0, expirations: 0 }

  constructor({ maxEntries = 1000, maxBytes = 52428800, maxResponseBytes = 1048576,
    ttlMs = 60000 } = {}, clock = Date.now) {
    if (![maxEntries, maxBytes, maxResponseBytes, ttlMs].every(n => Number.isSafeInteger(n) && n > 0))
      throw new RangeError('Invalid cache limits')
    Object.assign(this, { maxEntries, maxBytes, maxResponseBytes, ttlMs, clock })
  }
  size() { return this.entries.size }
  getStatistics() { return { ...this.counters, entries: this.size(), bytes: this.bytes } }
  lookup(key, touch) {
    const node = this.entries.get(key)
    const now = this.clock()
    if (node && node.expires <= now) this.delete(key, 'expirations')
    else if (node) {
      if (touch) {
        this.list.promote(node)
        this.counters.hits++
        node.hits++
        node.accessed = now
      }
      return node
    }
    if (touch) this.counters.misses++
  }
  get(key) { return this.lookup(key, true)?.value }
  peek(key) { return this.lookup(key, false)?.value }
  has(key) { return Boolean(this.lookup(key, false)) }
  set(key, value, ttl = this.ttlMs) {
    const body = value?.body ?? value
    const bytes = Buffer.isBuffer(body) ? body.length : Buffer.byteLength(typeof body === 'string' ? body : JSON.stringify(body))
    this.delete(key)
    if (bytes > Math.min(this.maxBytes, this.maxResponseBytes) || !Number.isSafeInteger(ttl) || ttl <= 0) return false
    while (this.size() >= this.maxEntries || this.bytes + bytes > this.maxBytes)
      this.delete(this.list.last().key, 'evictions')
    const now = this.clock()
    const node = { id: randomUUID(), key, value, bytes, created: now, accessed: now, expires: now + ttl, hits: 0 }
    this.entries.set(key, node)
    this.ids.set(node.id, key)
    this.list.prepend(node)
    this.bytes += bytes
    return true
  }
  delete(key, reason) {
    const node = this.entries.get(key)
    if (!node) return false
    if (this.cursor === node) this.cursor = node.next
    this.list.remove(node)
    this.entries.delete(key)
    this.ids.delete(node.id)
    this.bytes -= node.bytes
    if (reason) this.counters[reason]++
    node.value = null
    return true
  }
  clear() {
    this.entries.clear()
    this.ids.clear()
    this.list = new DoublyLinkedList()
    this.cursor = null
    this.bytes = 0
  }
  invalidateRoute(id) {
    for (const [key, node] of this.entries) if (node.value.routeId === id) this.delete(key)
  }
  removeExpiredEntries(limit = 64) {
    const now = this.clock()
    let count = Math.min(limit, this.size())
    while (count-- > 0) {
      if (!this.cursor || this.cursor === this.list.tail) this.cursor = this.list.head.next
      const node = this.cursor
      this.cursor = node.next
      if (node.expires <= now) this.delete(node.key, 'expirations')
    }
  }
}
