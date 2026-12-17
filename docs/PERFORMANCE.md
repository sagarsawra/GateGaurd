# GateGuard 2.0 performance engineering

[Baseline](PHASE2_BASELINE.md) · [Measurements](BENCHMARK_RESULTS.md) · [Caching](CACHING.md) · [Load balancing](LOAD_BALANCING.md) · [Routing](ROUTING.md) · [Interview guide](INTERVIEW_GUIDE.md)

## Request lifecycle

```mermaid
flowchart TD
  Input[Validate host, origin and path] --> Match[Segment trie]
  Match --> Auth[Enabled, method and JWT checks]
  Auth --> Limit[Per-client or IP rule]
  Limit --> Body[Bounded raw body]
  Body --> Cache{Public GET and fresh entry?}
  Cache -->|Hit| Emit[Response with decision and request ID]
  Cache -->|Eligible miss| Flight{Pending identical request?}
  Flight -->|Yes| Wait[Wait for verified representation]
  Wait -->|Reusable| Emit
  Wait -->|Unsafe or failed| Choose
  Flight -->|Leader or capacity reached| Choose[Pool strategy]
  Cache -->|Bypass| Choose
  Choose --> Circuit[Reserve eligible node and circuit probe]
  Circuit --> Agent[HTTP agent and absolute deadline]
  Agent --> Mock[Approved loopback listener]
  Mock --> Response[Inspect raw headers and stream response]
  Response --> Store[Cache eligible complete body or invalidate related reads]
  Store --> Emit
  Emit --> Observe[Bounded metrics and redacted JSONL]
  Observe --> SSE[Authenticated one-second SSE]
  Lab[Admin Performance Lab] --> Worker[Worker thread]
  Worker --> Fixture[Separate gateway and mocks or algorithm instances]
  Fixture --> Results[Trial data and medians]
```

Invalid paths, credentials, exhausted limits and unavailable pools return the existing error codes and enter the request log. Successful replays preserve the new client's own request ID and limiter headers. Assignment counters measure only actual upstream selections. The browser dashboard still uses a same-origin session and existing Vite proxy. Health probes remain independent.

The live configuration stays bounded to 64 routes and the three allowlisted ports. The 10,000-route test constructs an independent tree. Missing cache, agent, weight and strategy fields are initialized in memory on validation and written with the next atomic edit. The [sample file](config.example.json) shows the new defaults. The original API and seed script accept the older shape.

## HTTP sockets

The previous proxy explicitly requested a fresh socket. Opening many short connections costs handshake and OS socket resources. `server/src/services/connections.js` owns a bounded HTTP agent. All approved upstreams speak HTTP on IPv4 loopback. There are no HTTPS destinations in the allowlist. Health and control traffic use independent fetch clients.

```text
on configuration change
    retire previous agent after its last request closes
    construct agent with validated limits
on assignment
    issue a single request to the validated host and port
    if socket is in a WeakSet then count reuse
    else remember socket and count open
    enforce route timeout across queue, connect and response
on shutdown
    destroy remaining agents
```

For example, three successive requests to one server can use one connection. The WeakSet observes socket identity even when a queued request takes over an active socket. Storing a weak reference permits garbage collection. Instrumentation is expected O(1) per assignment, plus O(sockets + queued requests) for the agent. Node controls the internal scheduling cost. Statistics count the active, idle and queued lists across currently retained agent generations. Changing pool addresses or socket settings drains old generations. Concurrent generations may briefly exceed a single generation's limits. Socket errors never trigger automatic replay. The existing route deadline also protects writes that are waiting for a socket.

| Settings field | Default | Accepted |
|---|---:|---|
| keepAlive | true | Boolean |
| maxSockets | 64 | 1–256 per origin |
| maxTotalSockets | 192 | 3–768 and greater than twice maxFreeSockets |
| maxFreeSockets | 8 | 1 to maxSockets per origin |
| timeoutMs | 4000 | 100–60000 ms idle timeout. Active requests use their route deadline |

See `server/tests/performance-api.test.js` for measured reuse with both switches and `server/tests/proxy.test.js` for failure, abort, filtering and redirect behavior.

## Management API

All endpoints below require the existing session. Both roles may read. The server requires ADMIN and `X-GateGuard: dashboard` for writes. JSON errors and status handling follow [API.md](API.md). The UI requests confirmation before purging cache data.

| Method | Path under /api | Result or input |
|---|---|---|
| GET | /cache/stats | Occupancy, decisions, latency, evictions, pending groups and fallbacks |
| GET | /cache/entries | UUIDs, template paths, byte counts, timestamps, TTL and hits only |
| GET, PUT | /cache/settings | Global cache limits and switches, partial update |
| PUT | /routes/:id | Replace nested `cache` object with policy and invalidation IDs |
| DELETE | /cache/entries/:id | Remove a metadata UUID |
| DELETE | /cache/routes/:id | Purge a route by configured ID |
| DELETE | /cache | Clear all entries |
| GET | /load-balancers | Pool names, strategies and replica counts |
| GET, PUT | /load-balancers/:pool | Select strategy and optionally save weights and virtualNodes atomically |
| GET | /performance/metrics | Cache stats, connections and sample history |
| GET | /performance/history | Last 60 one-second cache samples |
| GET | /performance/connections | Actual opens, reuses and current occupancy |
| GET, PUT | /performance/connections/settings | Agent limits and keepAlive |
| GET | /benchmarks | Latest ten completed comparisons, newest first |
| GET | /benchmarks/results | Latest completed comparison or null |
| GET | /benchmarks/status | Current state, progress and selected configuration |
| POST | /benchmarks/start | Validated settings, 202 on start, 409 if already running |
| POST | /benchmarks/stop | Empty object, cancels and joins the worker |

The main SSE event includes `performance`, `benchmark` and the expanded node counters. No response buffers, cache keys or raw client identities are emitted. Entry metadata refreshes separately.

## Reproducing the experiments

Run `npm run benchmark` for the original throttled and unrestricted checks. Run `npm run benchmark:all` for the seven comparisons, or use `benchmark:cache`, `benchmark:balancers`, `benchmark:routing`, `benchmark:connections` and `benchmark:coalescing`. The CLI writes raw samples and summaries to ignored `.tmp-<scenario>.json` files. These files are replaced by subsequent runs. No live stack is needed.

The following settings can also be posted to the start endpoint.

```json
{"mode":"connections","total":600,"concurrency":10,"delayMs":0,"warmup":60,"repetitions":5,"upstreamMs":0,"strategy":"ROUND_ROBIN"}
```

* Modes are `cache`, `weighted`, `least`, `hash`, `routing`, `connections` and `coalescing`. Arbitrary URLs and unknown fields are rejected.
* Each measured HTTP arm allows 1–1,000 requests, 1–20 workers, 0–500 ms between requests per worker, 0–100 excluded warm-up requests and 1–5 repetitions. Cache mode requires at least one warm-up. An experiment runs two arms for each repetition. Warm-up and repetitions add to the total work.
* Mock delay is 0–500 ms. Least Connections slows only server one. Other HTTP scenarios apply the configured delay to all mocks. The selectable strategy applies to cache, socket and coalescing modes. The scheduler pairs explicitly select their two policies. Synthetic routing runs each size separately. Hashing always uses 1,000 deterministic keys. CPU experiments run serially in a worker.
* `server/src/benchmarks/lab.js` permits one worker per gateway. It requests cooperative abort on cancellation with a two-second termination fallback. A 120-second hard deadline bounds each scenario. Workers use fresh directories, ephemeral ports and independent configuration. The parent removes the directory after exit. Live limits and ordinary metrics are untouched. Multiple separate CLI processes still compete for machine resources.
* `worker.js` alternates the order of the two arms each repetition. `httpRuns.js` disables limiting only in the fixture, issues the same GET workload, validates status, mock identity, query value and product data, and independently counts calls inside mock handlers. HTTP errors, content mismatches and unexpected 429s invalidate comparisons. Warm reads use a primed key. Coalescing uses cold, distinct waves of identical concurrent requests. Both sides can cache. Warm-up samples are excluded from durations, sockets and mock counts.
* `measure.js` measures elapsed time and per-operation latency with performance.now. Throughput divides operations by elapsed seconds, including scheduling delays. Percentiles use nearest rank. Each numeric metric is the median of its trial values. Distribution comes from the trial closest to median throughput so its counts sum correctly. The dashboard reports throughput change relative to the first arm only for valid comparisons.
* CPU is process user plus system time divided by wall time. Multiple cores can exceed 100%, and short samples can fall below the accounting resolution. RSS is process-wide. Heap snapshots cover the worker and may include retained previous samples, garbage collection or temporary allocations. Sampled changes are approximate, with no claim of peak or retained memory. The built-in simulator and browser are separate from the benchmark workload.

Experiments share the physical CPU, disk and loopback network with the host. This remains a single-node development gateway. A worker isolates state and moves computation off the dashboard event loop, without providing production workload isolation.
