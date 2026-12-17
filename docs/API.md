# HTTP API

The [Phase 2 endpoints](PERFORMANCE.md#management-api) extend this reference with cache, load balancer, connection and benchmark operations. [Routing](ROUTING.md) describes named parameters and terminal wildcards in configured patterns. Clients still send concrete path segments.

Base URL is `http://localhost:5000`. Vite proxies the same paths on port 5173. Both services bind only to 127.0.0.1. Use one hostname consistently for your browser session.

## Sessions

Management requests use JSON with a 16 KiB limit. Send `Content-Type: application/json` when providing a body and `X-GateGuard: dashboard` on all writes, including login and logout. Origins outside the configured loopback list are rejected. The custom header requires a browser preflight across origins. The signed HttpOnly, SameSite=Strict session cookie lasts two hours. Dashboard JWTs use HS256, issuer `GateGuard` and audience `dashboard`. The user record supplies the role.

| Method and path | Access | Response |
| --- | --- | --- |
| GET /api/health | Public | Application and status |
| POST /api/auth/login | Public, IP-limited | Send `username` and `password`. Returns username and role. Sets the session cookie |
| GET /api/auth/me | Signed in | Username and role |
| POST /api/auth/logout | Signed in | Expires the cookie |

The following PowerShell example reads the generated local credentials and retains cookies in the shell session. Run from the repository root.

```powershell
$base = 'http://127.0.0.1:5000/api'
$headers = @{ 'X-GateGuard' = 'dashboard' }
$accounts = Get-Content -Raw server/data/demo.local | ConvertFrom-Json
$body = @{ username = 'admin'; password = $accounts.admin } | ConvertTo-Json
Invoke-RestMethod "$base/auth/login" -Method Post -Headers $headers -ContentType 'application/json' -Body $body -SessionVariable session
Invoke-RestMethod "$base/metrics" -WebSession $session
Invoke-RestMethod "$base/auth/logout" -Method Post -Headers $headers -WebSession $session
Remove-Variable accounts,body,session
```

## Gateway requests

Use GET, HEAD, POST, PUT, PATCH, DELETE or OPTIONS according to the matched route's explicit methods. Paths contain letters, digits, hyphens and underscores separated by slashes. A query string is forwarded unchanged. Bodies are limited to 256 KiB. Echo parses JSON. The product, order and user mock resources implement GET and HEAD. An unsupported upstream resource can return 404 even when its gateway method is allowed.

```http
POST /gateway/echo?source=cli HTTP/1.1
Host: localhost:5000
Content-Type: application/json
X-Demo-Trace: order-test

{"order":42}
```

For protected calls use `Authorization: Bearer <client-token>`. Capture a one-hour gateway JWT with `node scripts/token.js`. The issuer is `GateGuard` and the audience is `gateway`. The browser playground instead supplies the custom header and an admin session. Public clients may omit authentication. The gateway never forwards these credentials to a mock.

| Response header | Meaning |
| --- | --- |
| X-Request-Id | Gateway UUID |
| X-Upstream | Selected configured node name, when assigned |
| X-Mock-Server | Mock service identity on upstream responses |
| X-RateLimit-Limit | Capacity or window limit for an enabled rule |
| X-RateLimit-Remaining | Whole allowance after the decision |
| Retry-After | Seconds to wait following a limiter rejection |

## Configuration

All remaining endpoints use the `/api` prefix. Both roles can read. Only admins can write. GET collections return arrays. POST creates a record with a generated ID and returns 201. PUT merges provided fields at the top level and returns the validated record. Replacing a nested rate object requires all its keys. DELETE returns `{"ok":true}`. See the [complete default configuration](config.example.json).

| Resource | Methods | Contents |
| --- | --- | --- |
| /config | GET | All policies, approved ports, paths, methods and revision |
| /routes | GET, POST | At most 64 distinct gateway paths |
| /routes/:id | PUT, DELETE | Edit, disable or remove one route |
| /upstreams | GET, POST | Named loopback servers, one record per approved port |
| /upstreams/:id | PUT, DELETE | Edit, disable or remove one server |
| /rate-limits | GET, PUT | Global budget |
| /settings | GET, PUT | Health interval and timeout, request timeout, retained files |
| /settings/reset | POST | Requires `{"confirm":true}`. Stops the simulator and restores default configuration. Preserves users, logs and active mock behaviors |
| /circuit-breakers | GET | Settings and live node records |
| /circuit-breakers/settings | GET, PUT | Failure threshold and cooldown |

For example, POST to `/api/routes` with an inherited budget and timeout.

```json
{
  "path": "/gateway/catalog",
  "upstreamPath": "/api/products",
  "pool": "Core",
  "enabled": true,
  "protected": false,
  "methods": ["GET", "HEAD"],
  "timeoutMs": null,
  "rate": null
}
```

PUT the following to `/api/routes/products` to give products a separate budget. Send `{"rate":null}` to inherit the global rule again.

```json
{
  "rate": {
    "enabled": true,
    "algorithm": "sliding",
    "by": "client",
    "capacity": 30,
    "refill": 5,
    "limit": 25,
    "windowMs": 60000
  }
}
```

Use `token` or `sliding` and `client` or `ip`. Capacity, refill per second and window limit accept 1–1,000. The window accepts 100–3,600,000 ms. Route and default timeouts accept 50–60,000 ms. Health intervals accept 500–60,000 ms, health timeouts 50–30,000 ms and `logFiles` 1–10. Circuit `threshold` accepts 1–100 and `cooldownMs` 500–300,000. Numeric policy values are integers.

A server creation body looks like `{"name":"node-03","port":4003,"pool":"Core","enabled":true}`. All ports are assigned initially. Free a port by deleting a record before adding a replacement. URLs, arbitrary ports and upstream paths outside the four demo resources are invalid.

## Monitoring and logs

| GET endpoint | Result |
| --- | --- |
| /api/metrics | Summary, time series, live nodes, latest six requests, circuit history, simulator result, configuration revision and dropped log count |
| /api/metrics/timeseries | Sixty one-second buckets |
| /api/metrics/stream | Same-origin authenticated EventSource stream of complete snapshots |
| /api/logs | `total`, `page`, `size` and matching `rows`, newest first |
| /api/logs/export | All matching in-memory rows with `format=csv` or `format=json` |

Both log endpoints accept `q`, `method`, `upstream`, `status` (exact code or class such as `4xx`), and inclusive ISO timestamp bounds `from` and `to`. Page numbers start at 1 and size defaults to 20, maximum 100. Example query `/api/logs?method=GET&status=429&page=1&size=10`. The log stores the matched route template and a keyed client pseudonym. Unmatched paths use a generic marker.

## Local testing controls

* POST `/api/upstreams/:id/simulate` with `{"behavior":"offline","ms":5000}`. Behaviors are `normal`, `error`, `delay` and `offline`. The ms parameter defaults to 5,000 and accepts 1–60,000. Only offline expires automatically. Delay applies that duration on each request. Use normal to recover.
* POST `/api/simulator/start` with `{"routeId":"products","method":"GET","total":100,"concurrency":5,"delayMs":25}`. Returns 202 and an initial snapshot. Limits are 1–1,000 requests, 1–20 workers and 0–2,000 ms between attempts per worker. GET and HEAD are supported when configured. POST is limited to echo. The host, port and token are server-controlled.
* GET `/api/simulator/status` for the latest snapshot. POST `/api/simulator/stop` to abort outstanding requests, join workers and return the partial result.

## Errors

Gateway-generated errors have a short `error` string. A 429 can also include `retryAfter`. Upstream responses retain their own bodies.

| Status | Meaning |
| --- | --- |
| 400 | Invalid shape, path, value or JSON |
| 401 / 403 | Missing or invalid credentials / insufficient access, invalid origin or missing CSRF header |
| 404 / 405 | Unmatched or disabled route / method denied |
| 409 | Duplicate entry or active simulator |
| 413 / 415 | Oversized body / unsupported encoding |
| 429 | Budget or login window exhausted |
| 502 | Transport failure, denied redirect or invalid upstream response |
| 503 | No eligible server or stream capacity reached |
| 504 | Upstream deadline expired before headers |
