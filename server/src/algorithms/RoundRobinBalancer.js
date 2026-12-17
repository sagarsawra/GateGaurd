export class RoundRobinBalancer {
  cursors = new Map()
  select(pool, members, eligible = () => true) {
    if (!members.length) return null
    const last = this.cursors.get(pool)
    const start = members.findIndex(server => server.id === last) + 1
    for (let i = 0; i < members.length; i++) {
      const candidate = members[(start + i) % members.length]
      if (eligible(candidate)) {
        this.cursors.set(pool, candidate.id)
        return candidate
      }
    }
    return null
  }
  retain(pools) {
    for (const pool of this.cursors.keys()) if (!pools.has(pool)) this.cursors.delete(pool)
  }
}
