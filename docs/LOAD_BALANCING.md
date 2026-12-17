# Upstream scheduling

In **Load balancing**, choose a pool, strategy, weights and virtual node count. The dashboard uses the existing admin session and saves one atomic update. Example PUT to `/api/load-balancers/Core` follows.

```json
{"strategy":"WEIGHTED_ROUND_ROBIN","virtualNodes":100,"weights":{"node-01":5,"node-02":3,"node-03":2}}
```

Each approved server has a weight from 1 to 1,000, default 1. Each named pool owns one policy. Virtual nodes range from 1 to 500 per server. The manager in `server/src/services/balancers.js` builds member lists on configuration changes. An unchanged pool keeps its selection state. The last member leaving removes its policy. A new pool starts with ROUND_ROBIN.

`server/src/services/pool.js` owns the long-lived node records. Enabled status, the latest health probe and circuit eligibility all matter. A half-open node accepts a single recovery probe. Selecting a server reserves its circuit and increments active, assignments and the fair selection sequence synchronously. A guarded completion decrements active once for success, failure, timeout or cancellation. Completed counts include cancelled assignments. Failed counts exclude cancellations and ordinary 4xx. Average assignment latency excludes cancellations. A late completion updates only the original node object and cannot reinsert a removed instance. An empty eligible set yields 503.

## Round Robin

`server/src/algorithms/RoundRobinBalancer.js` cycles through healthy nodes for homogeneous pools. A,B,C,A is the expected order for three available servers. A cursor per pool keeps it deterministic and inexpensive. Slow nodes receive equal shares, which can inflate their queue.

```text
begin after the last assigned ID, or at zero if absent
scan once around the member list
remember and return the first eligible node
```

Worst-case O(n) search, O(1) cursor per pool plus shared O(n) references. See `server/tests/algorithms.test.js` and `server/tests/api.test.js`.

## Smooth Weighted Round Robin

`server/src/algorithms/WeightedRoundRobinBalancer.js` uses accumulated credit. A more capable node earns credit faster. This avoids a repeated-member array and spreads work more evenly than assigning a long block to each server. With 5,3,2 weights, ten uninterrupted assignments allocate 5,3,2. Eligible membership and weights must remain stable for exact cycle shares.

```text
for each eligible node
    score += weight
    total += weight
pick highest score, preserving member order on ties
winner.score -= total
```

Each selection takes O(n) time and O(n) state. Removed and excluded members lose their own credit. Membership and weight edits rebuild the policy. The administrator must choose meaningful weights. Fixed proportions do not respond to current service times.

## Indexed min heap

`server/src/algorithms/IndexedMinHeap.js` answers which node has minimum priority while supporting changes by ID. An array stores a complete binary tree. The Map locates the array slot, avoiding a scan to find a changed node. For example, reducing B's priority from 5 to 0 swaps it above a parent with priority 2.

```text
swap(i,j)       exchange entries and update both Map positions
insert          append and repair
updatePriority  find slot, set priority, repair upward then downward
remove          swap with last, pop, delete ID, repair replacement
extractMin      remove root ID
```

Peek, size and expected membership checks cost O(1). Insert, update, extract and arbitrary removal cost O(log n). Space is O(n). Maintaining the index adds bookkeeping and requires a consistent comparator.

## Least Connections

`server/src/algorithms/LeastConnectionsBalancer.js` uses **active upstream requests** as a load estimate. A node with one active request beats a node with four. Ties favor the least recently selected node, then ID. Snapshots of priorities keep comparisons stable when underlying counters change.

```text
on membership, health, recovery or completion event
    remove ineligible node or update its heap priority
choose minimum eligible node
reserve, increment active and update its priority
```

Normally peek is O(1) and assignment and completion cost O(log n). Defensive removal of k stale roots costs O(k log n). A new heap is initialized with O(n log n) insertions and uses O(n) space. Unequal latencies can move traffic away from busy nodes, but a single expensive request can still dominate CPU. Distribution can differ even for similar nodes.

## Consistent Hashing and binary search

`server/src/algorithms/ConsistentHashBalancer.js` places each server on a sorted circular number line at multiple positions. Each position is the first unsigned 32 bits of SHA-256 over a deterministic JSON label. Equal hashes use lexical label order. A verified client subject supplies the key, falling back to the peer IP. Header-supplied forwarding identities are ignored and raw routing keys stay out of logs.

```text
build     hash each server ID and replica number, then sort
lookup    hash the client identity
          binary search for the first position >= hash
          scan clockwise with wraparound for an eligible node
```

For positions 10,40,90 a key at 42 picks 90. Adding 60 moves that key to 60. A key at 95 wraps to 10. Binary search halves the remaining interval until it finds the lower bound. With v total virtual nodes the build takes O(v log v) time and O(v) space. Lookup costs O(key length + log v + skipped positions), worst case O(v) after hashing. More positions usually smooth placement and increase build and memory cost. Membership changes rebuild only affected pools. Health or circuit recovery reuses the ring.

One repeated identity can concentrate traffic on one node. Loopback IPs and a shared simulator subject illustrate this effect. During failure, a key may move and later return. There is no shared session store or distributed membership agreement.

For comparison, `server/src/benchmarks/algorithmRuns.js` selects `hash(key) % memberCount` from a fixed array. Modulo uses O(1) indexing and O(n) membership storage after hashing, but changing the divisor often moves unrelated keys. For hash 7, three members select index 1 and four select index 3. See [observed remapping](BENCHMARK_RESULTS.md).

The Phase 2 unit tests in `server/tests/performance.test.js` verify smooth shares, heap ordering, Map slots, fair ties, additions, removals, collisions and recovery. The HTTP tests in `server/tests/performance-api.test.js` cover changes while active, cancellation, timeouts, circuit exclusion, persisted weights and isolated comparisons.
