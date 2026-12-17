import { RoundRobinBalancer } from '../algorithms/RoundRobinBalancer.js'
import { WeightedRoundRobinBalancer } from '../algorithms/WeightedRoundRobinBalancer.js'
import { LeastConnectionsBalancer } from '../algorithms/LeastConnectionsBalancer.js'
import { ConsistentHashBalancer } from '../algorithms/ConsistentHashBalancer.js'

export const eligible = node => node.enabled && node.health.healthy && node.circuit.eligible()

function strategy({ pool, strategy, virtualNodes }, members) {
  if (strategy === 'LEAST_CONNECTIONS') {
    const least = new LeastConnectionsBalancer()
    for (const member of members) least.update(member, eligible(member))
    return { select: () => least.select(eligible), update: node => least.update(node, eligible(node)) }
  }
  if (strategy === 'CONSISTENT_HASHING') {
    const ring = new ConsistentHashBalancer(members, virtualNodes)
    return { select: key => ring.select(key, eligible) }
  }
  if (strategy === 'WEIGHTED_ROUND_ROBIN') {
    const weighted = new WeightedRoundRobinBalancer()
    return { select: () => weighted.select(members, eligible) }
  }
  const rr = new RoundRobinBalancer()
  return { select: () => rr.select(pool, members, eligible) }
}

export class BalancerManager {
  pools = new Map()
  sync(nodes, policies) {
    const next = new Map()
    for (const policy of policies) {
      const members = [...nodes.values()].filter(n => n.pool === policy.pool)
      const signature = JSON.stringify([policy, members.map(n => [n.id,n.port,n.weight,n.enabled])])
      const existing = this.pools.get(policy.pool)
      next.set(policy.pool, existing?.signature === signature ? existing :
        { signature, ...strategy(policy, members) })
    }
    this.pools = next
  }
  select(pool, key) { return this.pools.get(pool)?.select(key) ?? null }
  update(node) { this.pools.get(node.pool)?.update?.(node) }
}
