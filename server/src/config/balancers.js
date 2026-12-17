import { choice, fields, integer, requireCondition } from '../utils/validate.js'

export const strategies = ['ROUND_ROBIN','WEIGHTED_ROUND_ROBIN','LEAST_CONNECTIONS','CONSISTENT_HASHING']

export function validateBalancers(config) {
  const pools = new Set(config.upstreams.map(node => node.pool))
  const list = config.balancers === undefined ? [] : config.balancers
  requireCondition(Array.isArray(list) && new Set(list.map(p => p?.pool)).size === list.length, 'Invalid pool policies')
  for (const policy of list) {
    fields(policy, ['pool','strategy','virtualNodes'])
    choice(policy.strategy, strategies, 'balancing strategy')
    integer(policy.virtualNodes, 1, 500, 'Virtual nodes')
  }
  config.balancers = [...pools].map(pool => list.find(policy => policy.pool === pool) ??
    { pool, strategy: 'ROUND_ROBIN', virtualNodes: 100 })
}
