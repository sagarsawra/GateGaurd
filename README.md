# GateGuard 2.0

GateGuard is a local HTTP reverse proxy with a React console for experimenting with traffic limits, routing, caching and failure recovery. The overview records gateway traffic including playground and simulator calls. Performance Lab runs separate HTTP fixtures and algorithm experiments.

## Performance engineering

* [Cache management](http://localhost:5173/cache) lets admins enable the global cache, opt in a public route, and press **Test public GET** twice to see a miss followed by a hit. Caching starts off. [Cache safety and invalidation](docs/CACHING.md) explains the restrictions.
* [Load balancing](http://localhost:5173/balancing) switches a pool between Round Robin, smooth weighted scheduling, Least Connections and Consistent Hashing. Change server weights, virtual node counts or socket limits without a restart. See [strategies](docs/LOAD_BALANCING.md) and [trie routing](docs/ROUTING.md).
* [Performance lab](http://localhost:5173/lab) compares seven scenarios on isolated fixtures. Select a scenario, run the benchmark and export the results. See the [fresh baseline](docs/PHASE2_BASELINE.md), [architecture and methodology](docs/PERFORMANCE.md), [measured results](docs/BENCHMARK_RESULTS.md) and [interview guide](docs/INTERVIEW_GUIDE.md).

Existing JSON loads with default weights of 1, Round Robin, caching disabled and bounded HTTP keep-alive. Defaults are materialized on the next saved edit. The original benchmark and its historical measurements remain available.

## Quick start

Use Node.js 22.12 or later and npm 10 or later. Run these commands at the repository root in PowerShell or a Unix shell.

```sh
npm install
npm run seed
npm run dev
```

Open [GateGuard](http://localhost:5173). Find the generated local credentials in [server/data/demo.local](server/data/demo.local). Each JSON key is a username and its value is the password. Use **admin** for configuration, testing and monitoring or **viewer** for read-only access. The seed command preserves existing records. Development startup also seeds missing files automatically. On Windows, `npm.cmd` works if PowerShell blocks the `npm.ps1` shim.

| Process | Local address | Purpose |
| --- | --- | --- |
| Vite | [localhost:5173](http://localhost:5173) | Dashboard and same-origin API proxy |
| Express | [localhost:5000/api/health](http://localhost:5000/api/health) | Management API and gateway |
| Mock 1 | [localhost:4001/health](http://localhost:4001/health) | node-01 |
| Mock 2 | [localhost:4002/health](http://localhost:4002/health) | node-02 |
| Mock 3 | [localhost:4003/health](http://localhost:4003/health) | node-03 |

Stop the stack with Ctrl+C in its terminal. Restart after editing server code. Vite reloads the React client automatically. No database, cloud account or external service is required at runtime.

## First requests

Open [the public products route](http://localhost:5000/gateway/products?page=1) several times and compare the `server` field. The initial routes map `/gateway/products`, `/gateway/orders`, `/gateway/users` and `/gateway/echo` to the corresponding `/api/*` resource in the Core pool. The users route requires authentication. Echo accepts all seven configured verbs and returns the method, path, query, JSON body and optional trace header.

In PowerShell, a local client can call the protected endpoint using a separate one-hour token.

```powershell
$token = node scripts/token.js
Invoke-RestMethod -Uri 'http://127.0.0.1:5000/gateway/users' -Headers @{ Authorization = "Bearer $token" }
Remove-Variable token
```

Keep that token private. The CLI writes it to standard output for capture by your client. The playground uses the admin session instead. See the [API reference](docs/API.md) for payloads, limits and error handling.

## System design

```mermaid
flowchart LR
  UI[React and Vite] -->|/api| M[Management API]
  UI -->|/gateway| G[Gateway]
  Client[HTTP client] --> G
  M -->|Start bounded run| S[Simulator]
  S -->|Loopback HTTP| G
  M --> C[(Local JSON)]
  C --> G
  G --> K[Cache and pending reads]
  K --> P[Pool strategy and HTTP agent]
  P --> A[Mock 1]
  P --> B[Mock 2]
  P --> D[Mock 3]
  G --> T[Metrics and journals]
  T -->|SSE| UI
  T --> J[(Rotating JSONL)]
```

### Request lifecycle

```mermaid
flowchart TD
  I[Request ID and timer] --> R[Longest path match and method]
  R --> A[Check identity and route access]
  A --> L{Rate limit}
  L -->|Rejected| E[429 and Retry-After]
  L -->|Accepted or disabled| B[Read bounded body]
  B --> C{Reusable representation}
  C -->|Hit or shared| O
  C -->|Miss or bypass| P{Eligible upstream}
  P -->|None| N[503 unavailable]
  P -->|Selected| H[Forward once over HTTP]
  H --> F[Update circuit and connection counters]
  F --> O[Record completion and latency]
  N --> O
  E --> O
  R -->|404 or 405| O
  A -->|401 or 403| O
```

* **Token Bucket** refills credits as time elapses. Each admitted request consumes one credit. Capacity controls the initial burst.
* **Sliding Window** keeps accepted timestamps in a queue. It expires timestamps at the left boundary, then tests the count.
* **Round Robin** advances past the last selected member of each pool. Disabled, unhealthy, open and occupied recovery probes are skipped.
* **Circuit breakers** open after consecutive upstream failures. Once cooldown ends a single half-open request can restore service. Background health probes remain independent.

A route can inherit the global budget or replace it with its own rule, including an explicitly disabled rule. See [algorithms and complexity](docs/ALGORITHMS.md) and [architecture and metric definitions](docs/ARCHITECTURE.md).

### Repository

```text
client/            React, JSX, React Router, Recharts, Lucide, CSS and Vite
  src/             Components, pages, session context and API helpers
server/
  src/             Express app, routes, middleware, services, algorithms and storage
  tests/           Node test runner, HTTP integration and algorithm tests
  data/            Ignored runtime configuration, credentials and journals
mock-services/     Three Express listeners with local failure controls
scripts/           Development, seeding, token, benchmark and Chrome checks
docs/              Reference, examples and walkthrough
```

The gateway uses Node HTTP, fetch, crypto and filesystem APIs. Express, bcryptjs, jsonwebtoken, Helmet, CORS and dotenv provide routing, authentication and configuration support. The Vite React plugin handles JSX development and refresh. npm workspaces share a lockfile. No separate test runner or process manager is needed.

## Configuration

Copy [.env.example](.env.example) to `.env` only if changing defaults. Services bind to IPv4 loopback. Ports must be distinct integers from 1024 to 65535.

| Variable | Default | Effect |
| --- | --- | --- |
| `CLIENT_PORT` | 5173 | Vite port and allowed origins |
| `GATEWAY_PORT` | 5000 | Gateway port and Vite proxy target |
| `MOCK_PORTS` | 4001,4002,4003 | Exactly three approved loopback ports |
| `JWT_SECRET` | Generated | JWT signing and client pseudonyms |
| `MOCK_SECRET` | Generated | Private mock control requests |

Optional secrets must be distinct strings of 32–256 letters, digits, periods, underscores or hyphens. See [example configuration](docs/config.example.json). Select new ports before first startup if any are occupied. When changing mock ports later, stop the stack, back up `server/data/config.json` and align its upstream ports with the new allowlist. On invalid persisted configuration the service stops with a diagnostic, preserving the file. Move the invalid file aside to seed defaults or restore your backup.

## Checks and demonstration

| Command | What it runs |
| --- | --- |
| `npm test` | Deterministic algorithm tests and isolated local HTTP tests |
| `npm run build` | Production frontend assets in `client/dist` |
| `npm run benchmark` | Independent loopback benchmark on ephemeral ports |
| `npm run benchmark:all` | All seven paired comparisons, including 10 to 10,000 synthetic routes |
| `npm run benchmark:cache` and `npm run benchmark:coalescing` | Warm reads and concurrent cold misses |
| `npm run benchmark:balancers` | Weight, active request and hash remapping comparisons |
| `npm run benchmark:routing` and `npm run benchmark:connections` | Trie and socket reuse measurements |
| `node scripts/browser-check.js` | Optional Chrome smoke test against a running, default local stack |
| `node scripts/browser-check.js --isolated` | Extended Chrome check including writes in temporary fixtures. Stop the normal stack first or select unused client and gateway ports |

For a short technical demo, send a playground request, run 100 requests with five workers, filter the logs for 429, then simulate HTTP 500 on one upstream. Compare its green health check with its open circuit. Recover the upstream, wait for cooldown and send more requests to close the circuit. The [testing guide](docs/TESTING.md) includes reproducible steps and local measurements.

## Security and scope

Use a trusted local workstation. Accounts use bcrypt hashes, expiring signed JWTs, HttpOnly SameSite cookies, a custom CSRF header and origin checks. Reads require authentication except for service health and public gateway routes. Management writes and testing controls require an administrator, apart from sign-in and sign-out. The proxy validates its destination, discards credentials and rejects upstream redirects. Logs omit raw headers, bodies, query values and unknown path suffixes.

This educational build uses local HTTP. Other local processes with filesystem access can read the demo passwords and keys. The browser cookie has no Secure flag on loopback, and sign-out clears the cookie without revoking previously copied tokens. Keep the ignored `server/data` directory private. Never expose these development services publicly.

One gateway owns configuration, counters and algorithm state. Restarting resets live metrics, budgets, breaker state, simulator results and pool cursors. Persisted logs can therefore show older activity alongside zero new requests. There is no distributed locking or shared quota enforcement. Future work could add TLS termination, session revocation, per-tenant policy storage and cross-instance coordination with explicit consistency guarantees.
