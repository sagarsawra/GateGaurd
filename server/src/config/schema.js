import { choice, fields, integer, requireCondition } from '../utils/validate.js'
import { cacheDefaults, validateCache, validatePolicy } from './cache.js'
import { validateBalancers } from './balancers.js'
import { RouteTrie } from '../algorithms/RouteTrie.js'
import { connectionDefaults, validateConnections } from '../services/connections.js'

export const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']
export const destinations = ['/api/products', '/api/orders', '/api/users', '/api/echo']
export const defaultRate = { enabled: true, algorithm: 'token', by: 'client',
  capacity: 30, refill: 5, limit: 60, windowMs: 60000 }
export function defaults(ports) {
  return {
    cache: structuredClone(cacheDefaults),
    connections: { ...connectionDefaults },
    balancers: [{ pool: 'Core', strategy: 'ROUND_ROBIN', virtualNodes: 100 }],
    settings: { intervalMs: 5000, healthTimeoutMs: 1200, timeoutMs: 3000, logFiles: 4 },
    breaker: { threshold: 3, cooldownMs: 10000 },
    rate: { ...defaultRate },
    upstreams: ports.map((port, i) => ({ id: 'node-0' + (i + 1), port, name: 'node-0' + (i + 1),
      enabled: true, pool: 'Core', weight: 1 })),
    routes: destinations.map(path => ({
      id: path.slice(5), path: '/gateway/' + path.slice(5), upstreamPath: path,
      enabled: true, pool: 'Core', protected: path === '/api/users', rate: null, timeoutMs: null,
      methods: path === '/api/echo' ? [...methods] : ['GET', 'HEAD']
    }))
  }
}

export function validateRate(rate) {
  fields(rate, Object.keys(defaultRate))
  choice(rate.enabled, [true, false], 'enabled flag')
  choice(rate.algorithm, ['token', 'sliding'], 'algorithm')
  choice(rate.by, ['ip', 'client'], 'client grouping')
  integer(rate.capacity, 1, 1000, 'Capacity')
  integer(rate.refill, 1, 1000, 'Refill per second')
  integer(rate.limit, 1, 1000, 'Window limit')
  integer(rate.windowMs, 100, 3600000, 'Window (ms)')
}

function unique(items, key) {
  requireCondition(new Set(items.map(item => item[key])).size === items.length, 'Duplicate ' + key, 409)
}
function common(item) {
  for (const key of ['id', 'pool']) requireCondition(typeof item[key] === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,39}$/.test(item[key]) && item[key].trim() === item[key], 'Invalid ' + key)
  choice(item.enabled, [true, false], 'enabled flag')
}

export function validateConfig(config, ports) {
  fields(config, ['routes', 'upstreams', 'rate', 'settings', 'breaker', 'cache', 'balancers', 'connections'])
  if (config.connections === undefined) config.connections = { ...connectionDefaults }
  validateConnections(config.connections)
  if (config.cache === undefined) config.cache = structuredClone(cacheDefaults)
  validateCache(config.cache)
  const { settings, breaker, routes, upstreams, rate } = config
  fields(settings, ['intervalMs', 'healthTimeoutMs', 'timeoutMs', 'logFiles'])
  integer(settings.intervalMs, 500, 60000, 'Check interval')
  integer(settings.healthTimeoutMs, 50, 30000, 'Health timeout')
  integer(settings.timeoutMs, 50, 60000, 'Request timeout')
  integer(settings.logFiles, 1, 10, 'Log files')
  fields(breaker, ['threshold', 'cooldownMs'])
  integer(breaker.threshold, 1, 100, 'Failure threshold')
  integer(breaker.cooldownMs, 500, 300000, 'Cooldown')
  validateRate(rate)
  requireCondition(Array.isArray(upstreams) && upstreams.length <= ports.length, 'Invalid server list')
  for (const item of upstreams) {
    fields(item, ['id', 'name', 'pool', 'port', 'enabled', 'weight'])
    if (item.weight === undefined) item.weight = 1
    integer(item.weight, 1, 1000, 'Server weight')
    common(item)
    requireCondition(typeof item.name === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/.test(item.name),
      'Use a simple server name (letters, numbers, hyphens or underscores)')
    requireCondition(ports.includes(item.port), 'Unapproved mock port. Check MOCK_PORTS against server/data/config.json')
  }
  unique(upstreams, 'port')
  unique(upstreams, 'name')
  unique(upstreams, 'id')
  validateBalancers(config)
  requireCondition(Array.isArray(routes) && routes.length <= 64, 'At most 64 routes')
  for (const item of routes) {
    fields(item, ['id', 'path', 'upstreamPath', 'pool', 'methods', 'protected', 'enabled', 'timeoutMs', 'rate', 'cache'])
    validatePolicy(item)
    common(item)
    choice(item.upstreamPath, destinations, 'destination')
    choice(item.protected, [true, false], 'authentication flag')
    requireCondition(Array.isArray(item.methods) && item.methods.length > 0 &&
      item.methods.length === new Set(item.methods).size, 'Choose at least one unique method')
    for (const method of item.methods) choice(method, methods, 'HTTP method')
    if (item.timeoutMs !== null) integer(item.timeoutMs, 50, 60000, 'Request timeout')
    if (item.rate !== null) validateRate(item.rate)
  }
  unique(routes, 'id')
  unique(routes, 'path')
  new RouteTrie(routes)
}
