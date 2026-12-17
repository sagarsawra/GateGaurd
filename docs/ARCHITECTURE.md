# Architecture

See [Phase 2 architecture](PERFORMANCE.md) for the current cache, pool, agent and worker lifecycles. The original storage and metric definitions below still apply. Live performance history and benchmark results are process-local.

## Process boundaries

`scripts/dev.js` starts three independent mock HTTP listeners, one Express gateway and Vite in one Node process. Launching them together ensures an occupied port produces a clear failure and closes listeners started by that invocation. All use 127.0.0.1. Vite forwards `/api` and `/gateway` and restricts its file roots to the client and installed packages. The production build emits static frontend assets. Deploying or serving those assets independently requires a same-origin reverse proxy and an SPA history fallback.

The admin API owns mutations. An administrator selects a port from the allowlist controlled by `MOCK_PORTS` and assigns the server a pool name. Each port can appear once. Routes use the pool name as a join key. An empty or missing pool yields 503, so administrators can stage changes without having to delete the associated routes.

## Trust and forwarding

1. Helmet sets response protections. The gateway validates Host and Origin, disables Express trust proxy and uses the socket address. Vite and loopback clients therefore share one IP budget when IP mode is selected.
2. The management router enforces a 16 KiB JSON limit. State-changing calls require `X-GateGuard: dashboard` and browser requests must come from a configured origin. Login attempts share a 10-per-minute IP window. Only authenticated admins can change configuration or control tests.
3. The gateway router creates a UUID and starts a monotonic timer. A case-sensitive segment prefix must match before the method and identity checks. The matched route owns its descendants. A protected route accepts a client JWT or an authenticated admin playground request. A supplied invalid bearer credential fails even on a public route.
4. An enabled limiter charges before body parsing, cache lookup, coalescing and upstream selection. A 413 or 503 can therefore consume allowance. The proxy buffers at most 256 KiB per request, rejects compressed request bodies, preserves the query string and appends only validated path segments. It uses a literal loopback host and configured numeric port. There is no user-selected hostname or outbound redirect handling.
5. Connection-specific headers, cookies, bearer credentials, control headers, forwarded addresses and reserved gateway metadata are filtered. The HTTP response streams back with its original status except for denied redirects, upgrades and transport errors. No request is retried. An expired deadline before response headers returns 504. After headers have been sent the gateway terminates the response on failure.
6. The selected node gets one completion callback. A downstream abort releases the connection and any reserved recovery probe without charging the breaker a failure. A single finish/close guard records one log row.

Each Express listener caps connections at 512. Slow clients and expensive requests still share one event loop. This is an HTTP/1.1 demonstration with no WebSocket proxy, distributed backpressure or TLS boundary.

## Health and circuits

Every configured server has an independent health record, circuit and request counters. An immediate probe runs at initialization and after configuration writes. Periodic checks use `GET /health`, a bounded timeout and no redirect following. Overlapping checks on the same node share the pending promise. A 2xx response marks it healthy and all other outcomes exclude it until a successful check. The health record tracks HTTP status, elapsed milliseconds, last check, last success and consecutive failures.

The failure controller is separate from public proxy resources. HTTP 500 affects application requests while health stays green. Delay applies to both health and application requests. Offline returns 503 for both until its duration ends. Recover restores normal responses. Health changes alone never close a circuit. For the full state machine see [algorithms](ALGORITHMS.md).

## State and durability

| Location | Lifetime and bounds |
| --- | --- |
| `server/data/config.json` | Complete validated configuration, maximum 64 routes and three unique approved upstreams |
| `users.json` and `demo.local` | Two bcrypt user records and separately generated development passwords |
| `secrets.json` | Random signing and mock keys generated at first initialization |
| `requests.N.jsonl` and `events.N.jsonl` | Separate rotating journals with 1–10 files each, default four, 512 KiB rotation threshold per file |
| Request and event rings | Latest 5,000 requests and 500 operational events loaded from retained files on startup |
| Limiter and breaker maps | Process lifetime, reset on restart |
| Simulator | Only the current or most recent run, at most 1,000 latency samples |

Writes enter a promise queue. Each configuration change clones the latest committed snapshot, applies the edit, validates the whole document, writes a sibling temporary file and renames it before publishing the new snapshot. Failed edits leave the previous configuration in place. Only one process should write to a data directory. Atomic replacement avoids partial JSON reads but offers no power-loss durability guarantee. Missing files initialize automatically. Invalid configuration, account or secret files stop startup safely. Malformed journal lines are skipped.

Log insertion writes to a ring immediately and queues disk work asynchronously. Each journal holds up to 2,000 queued entries with batches of 50. A saturated queue or disk failure increments a dropped-entry counter displayed in the dashboard. Rotation discards the oldest retained segment. Reducing retention prunes disk segments while the memory ring ages independently. A crash can lose unflushed rows. Normal shutdown stops listeners, cancels simulator workers and probes, closes streams and flushes writes.

Memory gives inexpensive local lookups and avoids network coordination. The cost is volatile counters and per-process enforcement. A transactional database could improve concurrent configuration updates and historical queries. A multi-gateway deployment would also need atomic shared quota decisions, a defined clock model, configuration versioning and a partition policy.

## Metric definitions

Only requests entering the gateway router count. The dashboard, health checks, management API and direct mock calls are excluded. The playground and simulator use the actual gateway.

| Field | Scope and denominator |
| --- | --- |
| Total, active | Completed gateway requests since startup, and currently unfinished requests respectively |
| Successful, failed, blocked | Status below 400, status at least 400, and the 429 subset of failed responses. Client aborts are recorded as 499 |
| Error rate | 100 × failed / completed, including rate limits |
| Accepted, rejected | Decisions of enabled limiters since startup, excluding bypasses and failures before limiting |
| Remaining | Allowance immediately after the most recent decision in that scope across all identities. No projection of idle refill |
| Average | Sum of gateway completion times divided by completed requests since startup, including local errors |
| P50, P95, P99 | Nearest-rank quantiles of the latest 5,000 completed latencies in milliseconds |
| RPS | Number of completions in the previous whole wall-clock second |
| Timeline | 60 one-second buckets ending with the current partial second. Latency is the per-bucket mean. A gap means no completions |
| HTTP codes and methods | Counts among all completed requests since startup |
| Node distribution | Assignments to each current node divided by assignments to all current nodes. Local rejections have no node |
| Node latency | Mean assignment-to-completion duration excluding downstream cancellations. Probe latency is tracked separately |
| Availability | Enabled nodes passing the latest health check over all configured nodes. A circuit can still exclude a healthy node |
| Breaker transitions | Count since startup. History shows up to 30 recent transitions from the event ring |
| Simulator | Client-observed completed requests per elapsed second, including worker delays. Latencies cover each fetch and response read. Success, 429 and other failures are mutually exclusive. Cancelled unfinished work is omitted |

Empty aggregate values are zero. The authenticated SSE stream sends an immediate snapshot followed by one per second. Slow consumers skip updates. Up to 32 streams are accepted. Expiry ends the stream and browser EventSource reconnects automatically while the session remains valid.
