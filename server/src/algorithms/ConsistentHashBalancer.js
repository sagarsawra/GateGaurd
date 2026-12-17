import { createHash } from 'node:crypto'

export function hashKey(key) {
  return createHash('sha256').update(key).digest().readUInt32BE()
}

export class ConsistentHashBalancer {
  ring = []
  constructor(members, replicas = 100, hash = hashKey) {
    if (!Number.isInteger(replicas) || replicas < 1 || replicas > 500) throw new RangeError('Invalid replica count')
    this.hash = hash
    for (const node of members) {
      for (let i = 0; i < replicas; i++) {
        const label = JSON.stringify([node.id, i])
        this.ring.push({ hash: hash(label), label, node })
      }
    }
    this.ring.sort((a,b) => a.hash - b.hash || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0))
  }
  select(key, eligible = () => true) {
    const target = this.hash(key)
    let low = 0, high = this.ring.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if (this.ring[mid].hash < target) low = mid + 1
      else high = mid
    }
    for (let i = 0; i < this.ring.length; i++) {
      const { node } = this.ring[(low + i) % this.ring.length]
      if (eligible(node)) return node
    }
    return null
  }
}
