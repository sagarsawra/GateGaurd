# Response cache and request coalescing

Use **Cache management** to enable the global switch, select products, enable its read policy and save. Press **Test public GET** twice. The anonymous requests should show MISS and HIT. The signed-in playground sends a cookie and bypasses the cache.

## Safety contract

Admission occurs after auth, rate decisions and body validation. Both cache switches must be enabled. Only public GET routes to the fixed products or orders resources qualify, with GET and optional HEAD as the allowed methods. HEAD itself bypasses. Protected routes, users, echo, management, authentication, writes, cookies, bearer tokens, range requests, conditional requests, client cache directives, unrecognized headers and requests carrying body framing bypass the cache. Only the controlled local mocks should be marked public.

The key is a SHA-256 digest over a JSON array of route ID, generation, method, exact request target and selected representation header values. Missing values use null. Repeated keys and their order remain distinct. A cacheable response must be a complete 200 JSON representation with a bounded explicit Content-Length, explicit public permission and supported variation. Set-Cookie, Content-Range, transfers with streaming framing, trailers, event streams, private, no-store, no-cache, unsupported directives, unknown Vary names and Vary star are excluded. TTL is capped by max-age, s-maxage and Expires after subtracting current age. No stale response is served intentionally. The approved mocks are trusted to label public data and declare representations honestly.

The dashboard returns only a random entry ID, route template, payload length, creation and access times, remaining TTL and hit count. Neither cached bodies nor sensitive query strings are returned. Cache replays use a response header allowlist, a computed Age and a no-store downstream policy. `X-GateGuard-Cache` reports HIT, MISS, BYPASS or COALESCED. A hit skips upstream selection. A coalesced client receives a completed response produced for a concurrent caller.

## Doubly linked list

A queue with only a next pointer would need a search for an arbitrary predecessor. `server/src/algorithms/DoublyLinkedList.js` stores both neighbors. Empty head and tail sentinels remove special cases at the ends. With the order B,A, reading A detaches A and inserts it just behind the head, yielding A,B.

```text
remove(node)
    node.prev.next = node.next
    node.next.prev = node.prev
    clear both links
promote(node)
    remove node and link it between head and head.next
```

Move, prepend and detach each take O(1) with a known node. Space is O(n). Two links per entry trade memory for predictable movement. The owner must keep list membership consistent with the Map.

## Least recently used eviction

`server/src/algorithms/LRUCache.js` maps a fixed-length key to its list node and keeps a secondary UUID index for safe deletion. The list tracks recency independently of insertion order. At capacity two, set A, set B, get A, set C evicts B. A repeated scan much larger than capacity may evict useful entries.

```text
get(key)
    locate node, expire lazily if stale
    on hit promote node and update access counters
set(key, body, ttl)
    remove previous version and reject invalid sizes
    evict tail entries until count and byte limits fit
    index new node and prepend it
```

Expected O(1) lookup, peek without promotion, insertion, delete and single eviction exclude hashing and payload handling. Inserting a body of b bytes and evicting k entries costs O(b + k) including capture. Key creation costs O(request target and header length). Space is O(entries + payload bytes) with bounded headers. The gateway owns its captured buffer. Clearing releases both indexes and sentinels. Route invalidation scans O(n). A sweep visits at most 64 nodes per second in addition to lazy expiration. Occupancy may briefly include stale, unread entries. The metadata list excludes expired entries.

## Coalescing

`server/src/services/RequestCoalescer.js` coordinates a Map of active fills and one promise per subscriber. The middleware and proxy are in `server/src/middleware/cacheMiddleware.js` and `server/src/services/proxy.js`. With ten concurrent eligible reads of the same cold key, one leader can serve nine waiters. Every caller pays its own rate decision.

```text
miss with no group        reserve leader and forward
miss with a group         subscribe unless full
last subscriber leaves    abort upstream and release group
complete verified fill    deliver shared bytes and forget group
unsafe or failed fill     release group and forward live waiters independently
```

The leader's socket can disappear without cancelling a needed fill. Abort, upstream errors and timeout release the group. Failed groups resolve with no value, avoiding dangling rejected promises. Independent fallback can cause a burst and adds wait time. Joining and detaching take expected O(1). Completing w waiters costs O(w) plus O(w × body length) bytes sent. Pending metadata is O(groups + clients). A full group or key table falls back to ordinary forwarding.

## Policy and bounds

PUT `/api/cache/settings` with a partial object. PUT `/api/routes/products` with `{"cache":{"enabled":true,"ttlMs":30000}}`. Omit the TTL or use null to inherit. PUT `/api/routes/echo` with `{"cache":{"enabled":false,"invalidate":["products"]}}` to invalidate products after a successful 2xx POST, PUT, PATCH or DELETE. Route and global purges advance versions to block stale in-flight insertions. Changing routes, upstream records or global cache settings clears the entire cache conservatively. Individual deletion uses the entry UUID.

| Field | Default | Limits |
|---|---:|---|
| enabled | false | Global and route opt-in required |
| maxEntries | 1000 | 1–10000 |
| maxBytes | 52428800 | 1–268435456 stored body bytes |
| maxResponseBytes | 1048576 | 1–4194304, up to maxBytes |
| ttlMs | 60000 | 1–86400000 |
| coalescing | true | Requires eligible caching |
| maxPending | 64 | 1–256 |
| maxWaiters | 100 | 1–250 per group |
| vary | All three | Subset of accept, accept-language, accept-encoding |

Transient captures have a separate reservation ceiling equal to the payload budget. Stored plus in-flight bodies can therefore approach twice that budget. Metadata, socket queues and outgoing references add overhead. Response copies under backpressure can outlive eviction. Cache counters are process-local. Hit ratio uses HIT divided by HIT plus MISS. Avoided calls count HIT plus COALESCED. Bypasses include requests rejected before lookup. Latencies are mean gateway completion time for each decision. The benchmark separately reports HIT as a fraction of all measured client requests.

`server/tests/performance.test.js` checks list and Map invariants, clock expiry, directives and coordination capacity. `server/tests/performance-api.test.js` holds real HTTP responses behind a controllable gate to verify fan-out, disconnected leaders, fallback, invalidation, auth, metadata redaction and rate limits.
