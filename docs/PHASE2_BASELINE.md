# Phase 2 baseline

Captured on 2026-12-17 before implementation at clean commit `9773313`. The original measurements remain in [TESTING.md](TESTING.md). The existing development stack was listening on the five default loopback ports during the audit.

* `npm test` passed 21 tests with zero failures in 4.142 s. The three original test files cover the limiter clocks, Round Robin, circuit state machine, authentication, real proxy, cancellation, administration, persistence, charts' data source and rotating journals.
* `npm run build` succeeded in 5.12 s, 2,304 modules. JS chunks were 296.10 and 438.21 kB before gzip.
* `npm run benchmark` used Node 22.18.0, Windows 10.0.26300, i5-11320H, 8 logical processors and 8 GiB RAM. Independent temporary files, three ephemeral listening mocks and a separate gateway in the benchmark process, GET products, ten workers, zero delay, no warm-up, one sample per phase.

| Phase | Passed / 429 / unexpected | Elapsed ms | Requests/s | Mean ms | P95 ms | P99 ms | Assignments |
|---|---|---:|---:|---:|---:|---:|---|
| Unrestricted | 300 / 0 / 0 | 870.12 | 344.78 | 28.78 | 57.75 | 80.71 | 100/100/100 |
| 25 per minute | 25 / 75 / 0 | 162.02 | 617.22 | 15.59 | 22.92 | 31.70 | 9/8/8 |

## Audit

npm workspaces share one lockfile. Installed direct dependencies are Express 5.3.0, bcryptjs 3.0.3, cors 2.8.6, dotenv 17.4.2, helmet 8.3.1, jsonwebtoken 9.0.3, React and React DOM 19.3.1, React Router DOM 7.18.8, Recharts 3.11.3, Lucide React 0.542.0, Vite 7.3.8 and its React plugin 5.2.0. Tests and HTTP use Node built-ins.

One process runs the Vite client, gateway and three Express mocks. The ten React views share session context, responsive CSS, form and table components. Same-origin authenticated SSE delivers one snapshot per second. Dashboard writes require a CSRF header and admin role. Client JWTs and browser sessions have separate audiences.

The gateway validates hosts and paths, chooses the longest segment prefix, enforces method and identity, charges a token bucket or sliding window, buffers up to 256 KiB, selects a healthy circuit-eligible upstream and streams its response once. It stores bounded metrics and redacted rotating JSONL records. Health probes run independently. The traffic simulator uses real authenticated loopback requests.

Configuration is a validated single JSON object with `settings` (timeouts, interval and file count), `rate`, `breaker`, `upstreams` (ID, name, port, pool and enabled) and `routes` (ID, path, upstreamPath, pool, enabled, protected, methods, optional timeout and rate override). Mutations serialize, clone, validate and atomically replace the file. Authentication data and journals are separate.

Potential costs include filtering and sorting the full route list, rebuilding membership arrays per assignment, forwarding duplicate reads, equal shares for servers with unequal capacity, sorting up to 5,000 latencies per snapshot and JSONL writes. Node's installed global HTTP agent enables keep-alive, but `proxy.js` explicitly passes `agent: false`. These are hypotheses for paired measurements. A single run cannot establish causality.
