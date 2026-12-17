import { choice, fields, integer, requireCondition } from '../utils/validate.js'

export const cacheDefaults = {
  enabled: false, maxEntries: 1000, maxBytes: 52428800, maxResponseBytes: 1048576, ttlMs: 60000,
  coalescing: true, maxPending: 64, maxWaiters: 100, vary: ['accept', 'accept-encoding', 'accept-language']
}

export function validateCache(c) {
  fields(c, Object.keys(cacheDefaults))
  choice(c.enabled, [true, false], 'cache switch')
  choice(c.coalescing, [true, false], 'coalescing switch')
  integer(c.maxEntries, 1, 10000, 'Entry limit')
  integer(c.maxBytes, 1, 268435456, 'Byte budget')
  integer(c.maxResponseBytes, 1, Math.min(c.maxBytes, 4194304), 'Maximum response bytes')
  integer(c.ttlMs, 1, 86400000, 'TTL')
  integer(c.maxPending, 1, 256, 'Pending groups')
  integer(c.maxWaiters, 1, 250, 'Waiting clients')
  requireCondition(Array.isArray(c.vary) && c.vary.length <= 3 && new Set(c.vary).size === c.vary.length &&
    c.vary.every(name => cacheDefaults.vary.includes(name)), 'Invalid variation headers')
}

export function validatePolicy(route) {
  const policy = route.cache
  if (policy === undefined) return
  fields(policy, ['enabled','ttlMs','invalidate'])
  choice(policy.enabled, [true, false], 'route cache switch')
  if (policy.ttlMs != null) integer(policy.ttlMs, 1, 86400000, 'Route TTL')
  if (policy.invalidate !== undefined) requireCondition(Array.isArray(policy.invalidate) &&
    policy.invalidate.length <= 64 && policy.invalidate.every(id => typeof id === 'string' && /^[\w -]{1,40}$/.test(id)),
    'Invalid route invalidation list')
}

export function publicRead(route) {
  return !route.protected && ['/api/products', '/api/orders'].includes(route.upstreamPath) &&
    route.methods.includes('GET') && route.methods.every(method => ['GET','HEAD'].includes(method))
}
