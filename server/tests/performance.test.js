import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { LRUCache } from '../src/algorithms/LRUCache.js'
import { RequestCoalescer } from '../src/services/RequestCoalescer.js'
import { WeightedRoundRobinBalancer } from '../src/algorithms/WeightedRoundRobinBalancer.js'
import { IndexedMinHeap } from '../src/algorithms/IndexedMinHeap.js'
import { LeastConnectionsBalancer } from '../src/algorithms/LeastConnectionsBalancer.js'
import { ConsistentHashBalancer } from '../src/algorithms/ConsistentHashBalancer.js'
import { RouteTrie, originalMatch } from '../src/algorithms/RouteTrie.js'
import { freshness } from '../src/services/cacheService.js'
import { defaults, validateConfig } from '../src/config/schema.js'
import { Lab, options } from '../src/benchmarks/lab.js'

test('LRU insert, update, peek without promotion, promote and evict with linked sentinel invariants', () => {
  const cache = new LRUCache({ maxEntries: 2 })
  cache.set('a','A')
  cache.set('b','B')
  assert.equal(cache.get('a'),'A')
  cache.peek('b')
  const detached = cache.list.last()
  cache.set('c','C')
  assert.equal(detached.value,null)
  assert.equal(detached.next,null)
  assert.equal(cache.has('b'),false)
  cache.set('a','new')
  assert.equal(cache.list.head.next.key,'a')
  assert.equal(cache.list.tail.prev.key,'c')
  for (const n of cache.entries.values()) {
    assert.equal(n.next.prev,n)
    assert.equal(n.prev.next,n)
  }
  assert.equal(cache.bytes,4)
  assert.equal(cache.delete('a'),true)
  cache.clear()
  assert.equal(cache.size(),0)
  assert.equal(cache.list.head.next,cache.list.tail)
  assert.equal(cache.bytes,0)
})
test('LRU expires at the boundary, sweeps within budget, bounds bytes and invalidates a route', () => {
  let now = 0
  const cache = new LRUCache({maxBytes:5,maxResponseBytes:4},()=>now)
  for (const key of ['a','b','c']) cache.set(key,'x',10)
  now = 10
  cache.removeExpiredEntries(1)
  assert.equal(cache.size(),2)
  for (const key of ['a','b','c']) assert.equal(cache.get(key),undefined)
  assert.equal(cache.getStatistics().expirations,3)
  assert.equal(cache.set('large',Buffer.alloc(5)),false)
  cache.set('a','ab')
  cache.set('b','ab')
  cache.set('c',{routeId:'r',body:Buffer.alloc(4)})
  assert.equal(cache.getStatistics().evictions,2)
  cache.invalidateRoute('r')
  assert.equal(cache.bytes,0)
})
test('Freshness rejects unsafe public directives, streams, partials, cookies and unrepresented variation', () => {
  const headers = { 'cache-control':'public', 'content-type':'application/json', 'content-length':'20' }
  const check = extra => freshness({...headers,...extra}, 32,60000,['accept'])
  assert.ok(check({ vary:'Accept' }))
  for (const extra of [{vary:'*'}, {vary:'Cookie'}, {'set-cookie':['a']}, {'content-range':'bytes 0-1/2'},
    {'content-length':'100'}, {'content-type':'text/event-stream'}, {'transfer-encoding':'chunked'},
    ...['no-cache','no-store','private','max-age=0','s-maxage=0'].map(d => ({'cache-control':'public, '+d}))])
    assert.equal(check(extra),undefined)
  assert.equal(check({'cache-control':'public, max-age=15',age:'16'}),undefined)
})
test('Coalescer enforces capacity, drops disconnected waiters and cleans up rejected groups', async () => {
  const flights = new RequestCoalescer()
  const join = (key, client = new EventEmitter()) => flights.join(key, client,{maxPending:1,maxWaiters:1})
  const first = join('a')
  const client = new EventEmitter()
  const second = join('a',client)
  assert.equal(join('b'),undefined)
  assert.equal(join('a'),undefined)
  client.emit('close')
  assert.equal(await second.promise,null)
  const third = join('a')
  first.finish(null)
  assert.equal(await third.promise,null)
  assert.equal(flights.failures,1)
  assert.equal(flights.groups.size,0)
  const last = new EventEmitter()
  const ticket = join('b',last)
  last.emit('close')
  assert.ok(ticket.signal.aborted)
  assert.equal(flights.groups.size,0)
})

const nodes = () => ['A','B','C'].map(id => ({id,weight:1,active:0,lastSelection:0,enabled:true,healthy:true}))
test('Smooth scheduling has fair equal cycles and produces exactly 50/30/20 over 100', () => {
  const b = new WeightedRoundRobinBalancer()
  const members = nodes()
  const pick = () => b.select(members).id
  assert.deepEqual([pick(),pick(),pick()],['A','B','C'])
  members.forEach((n,i) => {n.weight = [5,3,2][i]})
  const ids = Array.from({length:100},pick)
  assert.deepEqual(members.map(n => ids.filter(id=>n.id===id).length),[50,30,20])
  members[0].weight = 0
  assert.throws(pick,RangeError)
})
test('Weighted membership changes, exclusions, recovery and empty pools', () => {
  const b = new WeightedRoundRobinBalancer(), members = nodes()
  const pick = () => b.select(members,n=>n.healthy && n.enabled)
  members[0].enabled = members[1].healthy = false
  assert.equal(pick().id,'C')
  members.pop()
  assert.equal(pick(),null)
  members[1].healthy = true
  assert.equal(pick().id,'B')
  members.push({id:'X',enabled:true,healthy:true,weight:10})
  assert.equal(pick().id,'X')
})
test('Indexed heap maintains priority invariant and exact indices across arbitrary updates and removals', () => {
  const heap = new IndexedMinHeap()
  const check = () => {
    assert.equal(heap.indices.size,heap.size())
    heap.items.forEach((n,i) => {
      assert.equal(heap.indices.get(n.id),i)
      if (i) assert.ok(heap.items[(i-1)>>1].priority <= n.priority)
    })
  }
  for (let i=0;i<80;i++) { heap.insert(i,(37*i)%101); check() }
  for (let i=0;i<80;i+=3) { heap.updatePriority(i,i-5); check() }
  for (let i=0;i<80;i+=4) { heap.remove(i); assert.ok(!heap.contains(i)); check() }
  let previous = -Infinity
  while (heap.size()) {
    const {priority} = heap.extractMin()
    assert.ok(priority >= previous)
    previous = priority
    check()
  }
  heap.insert(1,0)
  heap.clear()
  assert.equal(heap.peek(),null)
})
test('Least connections honors active requests, fair ties and removals', () => {
  const least = new LeastConnectionsBalancer(), members = nodes()
  for (const n of members) least.update(n,true)
  const order = []
  for (let i=1;i<=6;i++) {
    const node = least.select()
    order.push(node.id)
    node.lastSelection = i
    least.update(node,true)
  }
  assert.equal(order.join(''),'ABCABC')
  members[0].active = 4
  least.update(members[0],true)
  least.update(members[1],false)
  assert.equal(least.select().id,'C')
})
test('Hash ring is stable across ordering and recovery, handles wraparound, collisions and empty membership', () => {
  const members = nodes()
  const ring = new ConsistentHashBalancer(members)
  const reversed = new ConsistentHashBalancer([...members].reverse())
  assert.equal(ring.ring.length,300)
  const original = ring.select('user')
  assert.equal(reversed.select('user'),original)
  assert.notEqual(ring.select('user',n => n !== original),original)
  assert.equal(ring.select('user'),original)
  assert.equal(new ConsistentHashBalancer([]).select('user'),null)
  const collision = new ConsistentHashBalancer(members,2,k => k === 'wrap' ? 10 : 1)
  assert.equal(collision.select('wrap').id,'A')
  assert.equal(collision.select('equal').id,'A')
})
test('Hashing moves only keys whose successor changes when adding or removing nodes', () => {
  const members = nodes()
  const smaller = new ConsistentHashBalancer(members.slice(0,2))
  const larger = new ConsistentHashBalancer(members)
  for (let i=0;i<1000;i++) {
    const key = String(i)
    if (larger.select(key).id !== 'C') assert.equal(smaller.select(key),larger.select(key))
  }
})
const route = path => ({id:path, path:'/gateway/'+path,methods:['GET']})
test('Trie validates patterns, resolves literal over named over wildcard, forwards captures and respects methods', () => {
  const trie = new RouteTrie(['user','user/:id','user/settings','user/:id/orders','user/*'].map(route))
  assert.equal(trie.match('/gateway/username'),null)
  assert.equal(trie.match('/gateway/user%2F1'),null)
  assert.equal(trie.match('/gateway/user/../test'),null)
  assert.equal(trie.match('/gateway/user/settings').route.id,'user/settings')
  assert.equal(trie.match('/gateway/user/23').params.id,'23')
  assert.equal(trie.match('/gateway/user/23/orders/x').suffix,'/23/x')
  assert.equal(trie.match('/gateway/user/23','POST').allowed,false)
  assert.throws(()=>trie.insert(route('user/:other')),/Ambiguous/)
  assert.throws(()=>trie.insert(route('user/*/x')))
  assert.throws(()=>trie.insert(route('user/:id/:id')))
  trie.delete('user/:id')
  assert.equal(trie.match('/gateway/user/23/x').params['*'],'23/x')
  trie.update({...route('staff'),id:'user'})
  assert.equal(trie.match('/gateway/user'),null)
  assert.equal(trie.match('/gateway/staff').route.id,'user')
})
test('Trie and literal reference agree for 1000 generated routes, prefixes, trailing slashes and misses', () => {
  const routes = Array.from({length:1000},(_,i)=>route('resource'+i))
  const trie = new RouteTrie(routes)
  for (let i=0;i<1050;i++) {
    const path = '/gateway/resource'+i+['','/','/sub'][i%3]
    assert.equal(trie.match(path)?.route,originalMatch(routes,path))
  }
})
test('Legacy configuration migrates in memory and invalid performance limits fail validation', () => {
  const data = defaults([4001])
  delete data.cache
  delete data.balancers
  delete data.connections
  delete data.upstreams[0].weight
  validateConfig(data,[4001])
  assert.equal(data.cache.enabled,false)
  assert.equal(data.upstreams[0].weight,1)
  assert.equal(data.balancers[0].strategy,'ROUND_ROBIN')
  data.upstreams[0].weight = -1
  assert.throws(()=>validateConfig(data,[4001]))
  for (const input of [{url:'invalid'},{mode:'unknown'},{total:1001},{repetitions:6},{concurrency:21}])
    assert.throws(()=>options(input))
})
test('Lab finishes both algorithm comparisons without mismatches', async () => {
  const lab = new Lab()
  for (const mode of ['hash','routing']) {
    await lab.start({mode,total:20,repetitions:1})
    await lab.done
    assert.equal(lab.status.state,'completed')
    assert.ok(lab.history[0].rows.every(r=>!r.invalid))
  }
})
