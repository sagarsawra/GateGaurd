import http from 'node:http'
import { choice, integer, fields, requireCondition } from '../utils/validate.js'

export const connectionDefaults = {
  keepAlive: true, maxSockets: 64, maxTotalSockets: 192, maxFreeSockets: 8, timeoutMs: 4000
}
export function validateConnections(options) {
  fields(options, Object.keys(connectionDefaults))
  choice(options.keepAlive, [true, false], 'keep-alive')
  integer(options.maxSockets, 1, 256, 'Sockets per upstream')
  integer(options.maxTotalSockets, 3, 768, 'Total sockets')
  integer(options.maxFreeSockets, 1, options.maxSockets, 'Idle sockets per upstream')
  integer(options.timeoutMs, 100, 60000, 'Socket timeout')
  requireCondition(options.maxTotalSockets > options.maxFreeSockets * 2, 'Leave room for all three origins')
}

export class Connections {
  seen = new WeakSet()
  opened = 0
  reused = 0
  agents = new Set()

  constructor(config) { this.sync(config) }
  sync({ connections, upstreams }) {
    const signature = JSON.stringify([connections, upstreams.map(n => [n.id, n.port, n.pool])])
    if (this.signature === signature) return
    if (this.current) this.retire(this.current)
    this.signature = signature
    const { timeoutMs, ...settings } = connections
    this.current = { agent: new http.Agent({ ...settings, timeout: timeoutMs }), count: 0 }
    this.agents.add(this.current)
  }
  retire(item) {
    item.retiring = true
    if (!item.count) {
      item.agent.destroy()
      this.agents.delete(item)
    }
  }
  request(options) {
    const group = this.current
    const request = http.request({ ...options, agent: group.agent })
    group.count++
    request.once('socket', socket => {
      if (this.seen.has(socket)) this.reused++
      else { this.seen.add(socket); this.opened++ }
    })
    request.once('close', () => {
      group.count--
      if (group.retiring) this.retire(group)
    })
    return request
  }
  stats() {
    const count = property => [...this.agents].reduce((total, item) => total +
      Object.values(item.agent[property]).reduce((n, list) => n + list.length, 0), 0)
    return { opened: this.opened, reused: this.reused, active: count('sockets'),
      idle: count('freeSockets'), queued: count('requests') }
  }
  close() {
    for (const group of this.agents) group.agent.destroy()
    this.agents.clear()
  }
}
