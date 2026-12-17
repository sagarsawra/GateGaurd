# Testing GateGuard

## Automated checks

Run from the workspace root after `npm install`.

```sh
npm test
npm run build
npm run benchmark
```

The test runner is Node's built-in `node:test`. The suite uses temporary `.test-*` folders under the repository and ephemeral loopback ports. It never writes the normal development accounts or configuration. Existing OS-level environment overrides still apply. Tests use controlled clocks for the algorithms and real timers for HTTP deadlines, cooldown integration and cancellation.

| Test file | Coverage |
| --- | --- |
| `server/tests/algorithms.test.js` | Token refill, independent identities, retry values, queue expiration boundaries, saturation, pool mutations, probe exclusion, stale results and every circuit transition |
| `server/tests/api.test.js` | Sessions, invalid login, CSRF, roles, auth throttling, JWT audiences, forwarding, route precedence, concurrent writes, both limits, 429, health exclusion, timeout, 503, failure and recovery, SSE, redaction, filters, simulation, restart, rotation and corrupt files |
| `server/tests/proxy.test.js` | Capturing upstream checks request and response header filtering, original status, redirect denial, connection loss, no POST retries and client cancellation |

The build compiles the actual React application to `client/dist`. An optional Chrome smoke check uses Node's WebSocket client and a temporary Chrome profile. Run `npm run dev` first, then `node scripts/browser-check.js` in a second terminal. It expects the default routes, available mock services and generated credentials. Set `CHROME_PATH` if Chrome is elsewhere. Pass `--screenshots` to capture ignored `.tmp-*.png` review files. It visits all admin pages, checks desktop and mobile overview widths, opens the route editor, switches themes, sends a playground request, runs 42 simulator requests, inspects logs, signs out and verifies viewer restrictions. This optional browser check adds genuine development traffic. The automated server suite and benchmark remain isolated.

## Local benchmark

`npm run benchmark` starts its own gateway and three mocks on ephemeral IPv4 loopback ports. All listeners and the load generator run in the same Node process. The benchmark uses the built-in simulator with one client identity, GET `/gateway/products`, 10 workers and zero added delay. It first runs 300 unrestricted requests, then 100 with a fresh sliding window of 25 requests per 60 seconds. There is no separate warmup. It does not accept a URL, use the running dashboard or alter development data.

Measurements below are one local run on Windows 10.0.26300, Node v22.18.0, Intel Core i5-11320H at 3.20 GHz, 8 logical processors and 8 GiB RAM. The development stack was also running in a separate process.

| Policy | Completed | OK / 429 / other failures | Requests/s | Mean ms | P95 ms | P99 ms | Error rate including 429 | Node 1 / 2 / 3 |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | --- |
| Disabled | 300 | 300 / 0 / 0 | 370.70 | 26.76 | 39.54 | 54.68 | 0% | 100 / 100 / 100 |
| Sliding window | 100 | 25 / 75 / 0 | 620.23 | 15.64 | 24.62 | 29.27 | 75% | 9 / 8 / 8 |

Expected and observed blocks matched in both phases. The reported decision accuracy is 100 × (1 − absolute difference in block counts / total). It measures aggregate counts. Algorithm unit tests additionally verify individual decisions. The benchmark returns a failing exit code for unexpected failures, incomplete runs, mismatched block counts or a phase that reaches 60 seconds. Requests per second includes fast local rejections. In the second row only 25 requests reached the upstreams.

These short runs are sensitive to startup overhead, CPU load, local disk speed and the shared event loop. They provide a reproducible functional baseline, with no production throughput guarantee.

## Interview walkthrough

Start with default demo configuration and all mocks in normal mode. Use the admin account. If preserving existing custom settings, take note of any values you change and restore them afterward.

1. Open **Overview**. Show how the previous complete second differs from the process-wide totals. Health probes do not raise request counts.
2. In **API playground**, send GET products four times. Follow the assigned upstream header around the pool. Switch to echo, POST a JSON object with a query parameter and inspect the returned data and headers.
3. In **Rate limiting**, select products, enable a separate rule and choose Sliding Window. Set 5 requests per 60,000 ms and save. Run 12 products requests with concurrency 2 and zero delay before that window expires. With no competing simulator calls, five reach servers and seven receive 429. In **Request logs** filter by 429 and export the rows. Restore inheritance for products.
4. In **Circuit breakers**, apply HTTP 500 to node-01. With the default threshold of three, send nine products requests through the simulator. The affected node opens while its health check stays green. Send three more requests to demonstrate exclusion. Choose Recover, wait until the ten-second cooldown ends, then send three more. A successful half-open request closes the circuit. Inspect the recorded transitions.
5. Set node-02 offline for 10,000 ms. Watch **Upstreams** mark it unavailable. After expiry and the next successful check it becomes eligible again. For a timeout, use a short route timeout and a delay shorter than the health deadline. Restore both values after the test.
6. Add `/gateway/catalog` pointing to `/api/products` in Core. Restart the development process and verify the route is still there. Check that live totals have reset and previous request history remains. Delete the temporary route.
7. Sign out and sign in as viewer. Verify read access to metrics, health and logs with no mutation or traffic tools.

For troubleshooting, verify the five ports, check the `/api/health` endpoint, review the browser's selected hostname and ensure the mock allowlist matches stored configuration. An open circuit needs a real successful request after cooldown. A healthy probe alone cannot close it.
