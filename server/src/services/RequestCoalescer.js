// A flight belongs to all its subscribers. Each close removes only that subscription.
export class RequestCoalescer {
  groups = new Map()
  failures = 0

  join(key, client, { maxPending, maxWaiters }) {
    let group = this.groups.get(key)
    const leader = !group
    if (leader) {
      if (this.groups.size >= maxPending) return
      const control = new AbortController()
      const clients = new Map()
      group = { clients, control, waiting: 0, finish: value => {
        if (this.groups.get(key) !== group) return
        this.groups.delete(key)
        for (const resolve of clients.values()) resolve(value)
        clients.clear()
      } }
      this.groups.set(key, group)
    } else if (group.waiting >= maxWaiters) return
    if (!leader) group.waiting++

    const promise = new Promise(resolve => {
      const leave = () => {
        group.clients.delete(client)
        if (!leader) group.waiting--
        resolve(null)
        if (!group.clients.size) {
          group.finish(null)
          group.control.abort()
        }
      }
      client.once('close', leave)
      group.clients.set(client, value => {
        client.off('close', leave)
        if (!leader && !value) this.failures++
        resolve(value)
      })
    })
    return { leader, promise, finish: group.finish, signal: group.control.signal }
  }
  close() {
    for (const group of this.groups.values()) {
      group.finish(null)
      group.control.abort()
    }
  }
}
