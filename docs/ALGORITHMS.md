# Algorithms

For Phase 2 see [cache and request coalescing](CACHING.md), [balancing and heap operations](LOAD_BALANCING.md) and [segment trie](ROUTING.md).

The classes in `server/src/algorithms` have no Express dependency. Unit tests inject a millisecond clock and advance it without sleeping.

## Scope and identity

Choose the longest case-sensitive path matching the entire request path or its prefix at a segment boundary. Methods and enabled flags are checked after selection. For example, disabling `/gateway/orders/private` blocks that subtree even if `/gateway/orders` is public. Equal paths are rejected. A route with `rate: null` shares one global budget across all inheriting routes. An explicit rule replaces the global policy, including the enabled flag. Replacing a rule clears its previous tracked debt.

IP mode always keys by the peer socket. Client mode uses an authenticated subject if present, otherwise the peer IP. The dashboard, CLI demo client and traffic simulator can have independent subjects. Arbitrary forwarded headers are ignored.

## Token Bucket

Let capacity be C and the refill rate R tokens per second. A new client starts full. At time t, replenish with `min(C, balance + max(0, t - last) × R / 1000)`. Preserve fractional tokens. Admit if the balance is at least one and deduct one on admission. Report the floor of the balance. On rejection the retry delay in seconds is `ceil((1 - balance) / R)`.

With capacity 10 and rate 2, a burst of ten passes immediately. A request after 250 ms sees half a token and is rejected. Another after 500 ms can spend one. An idle entry can be forgotten after a full bucket refill time.

## Sliding Window

For window W and limit L, retain admitted timestamps in the half-open interval `(t - W, t]`. Advance the queue head past expired timestamps. Append an admission only if fewer than L valid entries remain. Otherwise the delay in seconds is `ceil((oldest + W - t) / 1000)`. Rejections never extend the window. Compact by slicing the live suffix only when the consumed prefix is at least as long. Each accepted timestamp is appended and expired once.

## Tracking bounds

Each rule maintains an insertion-ordered Map. Access moves an entry to the end. Entries within one rule share a time-to-idle so pruning stops at the first live entry. The request path performs amortized pruning and a 30-second timer reclaims inactive keys. Each traffic rule allows 256 clients. New keys are rejected when saturated instead of evicting active debt. The login limiter uses a separate 2,000-key ceiling.

## Round Robin

A pool stores its last selected ID. Start immediately after that member and scan at most once around the current list. On removal of the cursor member, resume at the first eligible node. An empty or exhausted list returns no selection. Pool names have independent cursors. A selection increments assignments and active connections. The completion callback releases the active connection exactly once.

## Circuit breaker

```mermaid
stateDiagram-v2
  [*] --> CLOSED
  CLOSED --> OPEN: consecutive failures reach threshold
  OPEN --> HALF_OPEN: cooldown elapsed
  HALF_OPEN --> CLOSED: probe succeeds
  HALF_OPEN --> OPEN: probe fails
```

A server admits normal traffic while closed. A completed 4xx is a functioning upstream response and resets the consecutive failure streak. Upstream 5xx, transport errors, denied redirects and timeouts count as failures. After the configured cooldown the next eligibility evaluation enters half-open. The first selection reserves one probe synchronously. No other selection can claim it concurrently. Success clears failures. Failure starts another cooldown. Client cancellation releases the reservation. Each transition advances an epoch so responses from an older generation cannot undo a newer decision.

## Complexity

Let K be the number of tracked clients in a rule, L its window limit, R the configured route count, S the number of upstreams, and P the number of pool names.

| Operation | Time | Space |
| --- | --- | --- |
| Token admission | Expected amortized O(1) including pruning | O(K) |
| Sliding admission | Expected amortized O(1), up to O(L) for a single queue cleanup | O(K × L) |
| Idle pruning | O(expired + 1), worst case O(K) | O(1) auxiliary |
| Original route filter and specificity sort, retained as benchmark reference | O(R log R) worst case, bounded path lengths | O(R) |
| Literal-only trie search | O(path length) expected | O(1) auxiliary excluding string slices and result |
| Round Robin selection with cached membership | O(S) | O(P) cursor state and O(S) member references |
| Breaker check or completion | O(1) | O(1) per upstream |
| Latency snapshot | O(N log N) with N ≤ 5,000 | O(N) |
| Log filter and export | O(N) bounded records, plus output size | O(N) plus output |

The trie replaces full route scans. Larger deployments could explore fixed-memory histograms and a searchable log store.
