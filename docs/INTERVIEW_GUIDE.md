# GateGuard interview guide

Start with the [request diagram](PERFORMANCE.md), perform a cold and warm GET, compare the balancing cards, then run an isolated lab experiment. Use the [measured tables](BENCHMARK_RESULTS.md) when discussing trade-offs.

## Request lifecycle and caching

1. **Why put a gateway in front of the mocks?** It centralizes routing, authentication, rate limits, failure handling and telemetry.
2. **Why authenticate before cache lookup?** A hit could otherwise disclose a protected representation to an unauthorized caller.
3. **Why charge a rate token for a hit?** The client still consumes gateway capacity. Cache state must not change its quota.
4. **What does LRU mean?** When space runs out, discard the entry that has gone longest without a read or write.
5. **Why combine a Map and a linked list?** The Map locates the exact node. Two links move it without searching for its predecessor.
6. **What are sentinel nodes?** Permanent empty endpoints let insertion and removal use the same pointer rewrites at either end.
7. **How is peek different from get?** Peek checks freshness without promoting or counting a hit. Get changes recency.
8. **Is insertion always constant time?** Index and pointer work usually is. Copying b bytes and evicting k entries adds O(b + k).
9. **How does lazy expiration work?** A lookup compares the deadline with a clock and removes stale entries immediately. A bounded sweep also visits idle entries.
10. **Why preserve raw query ordering?** Two occurrences of the same key can have order-sensitive meaning. Sorting or collapsing them can change the response.
11. **What does Vary mean?** It identifies request headers that affect a representation. Unrepresented variations cause a bypass.
12. **How does a write prevent stale data?** A successful configured write advances related route versions and deletes their entries. An earlier in-flight fill cannot publish under the new version.
13. **What does coalescing save?** A single eligible upstream result can answer several concurrent cold reads. In the measured waves 120 requests required 12 upstream calls.
14. **What if the leader disconnects?** Its subscription is removed. The upstream continues while another client needs the result.
15. **What if the response sets a cookie?** Inspect raw headers before filtering. Do not cache or share it. Forward connected waiters separately.
16. **Why is the cache budget smaller than process memory?** It counts resident body bytes. Headers, maps, temporary captures, sockets and journals also occupy memory.

## Scheduling

17. **What is smooth weighting?** Add each eligible weight to its score, choose the largest score and subtract the total from the winner.
18. **Does weighting make a homogeneous cluster faster?** The measured benefit was a precise 60/36/24 split. Throughput declined slightly.
19. **What load does Least Connections measure?** Active forwarded HTTP requests. Keep-alive socket counts would include idle capacity.
20. **Why index a heap?** A Map locates a changed node directly so repair takes logarithmic time.
21. **How can a tie stay fair?** Prefer the node with the oldest assignment sequence and then compare stable IDs.
22. **What prevents a double decrement?** A guarded completion callback owns each reservation, including aborts and timeouts.
23. **How can an algorithm change during traffic?** Nodes own active counts independently. The replacement strategy indexes the current node records.
24. **How is health different from circuit state?** Health tests a probe endpoint. A circuit measures actual forwarded failures. A server can pass health and still have an open circuit.
25. **Why limit half-open traffic?** A single reserved recovery request tests the service without flooding it.
26. **What problem does a hash ring solve?** It reduces reassignment when pool membership changes. In the addition test 21.9% moved versus 75.2% under modulo.
27. **Why virtual nodes?** Multiple positions per server improve the chance of balanced coverage. They increase build time and memory.
28. **Why binary search?** Sorted positions allow each comparison to discard roughly half the remaining candidates.
29. **How do you handle a hash collision?** Sort equal positions by deterministic replica label. Walk clockwise to skip unavailable nodes.
30. **Can one key overwhelm a server?** Yes. Stable affinity deliberately routes a repeated identity to the same eligible node.

## Routing, transport and measurement

31. **How does the trie protect segment boundaries?** Each edge is one complete path segment, so user and username occupy different edges.
32. **How are ambiguous routes handled?** Equivalent terminals are rejected. Otherwise deepest wins, with literal then parameter then wildcard precedence at equal depth.
33. **Why can a small array beat a trie?** A short linear scan has low overhead. Traversal, validation and match objects add fixed costs.
34. **Why use persistent HTTP connections?** Existing sockets avoid repeated connection setup. Count actual socket assignments to verify reuse.
35. **Why avoid automatically retrying a POST?** An upstream may have applied the write before the connection failed. A replay could duplicate it.
36. **Why use a worker?** CPU-heavy synthetic loops could delay live requests and SSE. The worker also gets isolated policy state.
37. **Why record P95 and P99?** A low mean can hide a small number of very slow requests. The tails capture that risk.
38. **Why repeat and alternate the arms?** Initialization and changing machine load can favor one position. Medians and ranges make variability visible.
39. **What does a 100% hit ratio demonstrate here?** One primed key stayed valid for every measured read. That says little about workloads with distinct or private keys.
40. **What breaks across multiple gateways?** Each instance owns its cache, quota and breaker state. Scaling out requires explicit shared-policy, invalidation and coordination semantics.
