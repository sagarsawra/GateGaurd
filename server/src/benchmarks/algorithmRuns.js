import { ConsistentHashBalancer, hashKey } from '../algorithms/ConsistentHashBalancer.js'
import { RouteTrie, originalMatch } from '../algorithms/RouteTrie.js'
import { begin } from './measure.js'

export function hashRun(config, variant) {
  const nodes = ['A','B','C','D'].map(id => ({ id }))
  const keys = Array.from({ length: 1000 }, (_, i) => 'local-key-' + i)
  function build(members) {
    if (!variant) return key => members[hashKey(key) % members.length].id
    const ring = new ConsistentHashBalancer(members, 100)
    return key => ring.select(key).id
  }
  const before = build(nodes.slice(0,3)), added = build(nodes)
  const removed = build(nodes.filter(n => n.id !== 'B'))
  for (const key of keys.slice(0,config.warmup)) before(key)
  const times = []
  let add = 0, remove = 0
  const distribution = { A: 0, B: 0, C: 0 }
  const finish = begin()
  for (const key of keys) {
    const start = performance.now()
    const first = before(key)
    const four = added(key)
    const three = removed(key)
    times.push(performance.now() - start)
    distribution[first]++
    add += Number(first !== four)
    remove += Number(four !== three)
  }
  return finish(times, { group: '1000 keys', label: variant ? 'Hash ring' : 'Modulo', distribution,
    addPct: add / 10, removePct: remove / 10, errors: 0 })
}

export function routingRun(config, variant, size) {
  const source = Array.from({ length: size }, (_, i) => ({ id: i, path: '/gateway/r' + i, methods: ['GET'] }))
  const workload = Array.from({ length: config.total }, (_, i) => {
    const id = (i * 137) % size
    return i % 5 === 4 ? ['/gateway/missing' + i, undefined] :
      [source[id].path + (i % 2 ? '/child' : ''), id]
  })
  const memory = process.memoryUsage().heapUsed
  const start = performance.now()
  const routes = variant ? new RouteTrie(source) : source.slice()
  const constructionMs = performance.now() - start
  const constructionBytes = process.memoryUsage().heapUsed - memory
  const lookup = variant ? path => routes.match(path, 'GET')?.route : path => originalMatch(routes, path)
  for (let i=0; i<config.warmup; i++) lookup(workload[i % workload.length][0])
  let matched = 0, errors = 0
  const times = []
  const finish = begin()
  for (const [path,id] of workload) {
    const mark = performance.now()
    const result = lookup(path)
    times.push(performance.now() - mark)
    if (result) matched++
    if (result?.id !== id) errors++
  }
  return finish(times, { group: size + ' routes', label: variant ? 'Trie' : 'Original',
    matched, unmatched: times.length - matched, errors, constructionMs, constructionBytes })
}
