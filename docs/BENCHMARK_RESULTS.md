# GateGuard 2.0 measurements

Measured 2026-12-17 on Windows 10.0.26300, Intel Core i5-11320H at 3.20 GHz, eight logical CPUs, 8 GiB RAM and Node v22.18.0. The development stack was also listening in the background. [Raw trials](benchmark-trials.json) include the full combined run, separate connection run and longer follow-up. See [methodology](PERFORMANCE.md#reproducing-the-experiments) for timing, validation and limits.

## Original workload before and after

The unchanged `npm run benchmark` uses 300 requests, ten workers, no warm-up, one loopback GET workload and no cache. Its second phase enables a fresh window of 25 admissions per minute. These are single observations. The [fresh baseline](PHASE2_BASELINE.md) is separate from the preserved [Phase 1 reference](TESTING.md).

| Workload | Requests/s | Mean ms | P95 ms | P99 ms | OK / 429 / unexpected | Upstreams |
|---|---:|---:|---:|---:|---|---|
| Before, unrestricted | 344.78 | 28.78 | 57.75 | 80.71 | 300/0/0 | 100/100/100 |
| After, unrestricted | 376.99 | 26.26 | 51.64 | 62.47 | 300/0/0 | 100/100/100 |
| Before, limited | 617.22 | 15.59 | 22.92 | 31.70 | 25/75/0 | 9/8/8 |
| After, limited | 635.75 | 15.25 | 18.26 | 30.68 | 25/75/0 | 9/8/8 |

The unrestricted observation changed by +9.34% throughput, −8.75% mean, −10.58% P95 and −22.60% P99. The limited run rejected exactly the expected 75 of 100 in both versions. A previous intermediate Phase 2 check recorded 354.40 requests/s and 95.46 ms P99, illustrating sensitivity to warm-up and local scheduling.

## Paired HTTP comparisons

`npm run benchmark:all` ran three alternating repetitions per comparison, with 120 measured requests per arm, ten warm-up requests, ten concurrent workers, zero worker delay and no gateway rate limit. GET products sent zero body bytes. Mean response body size was 104 B, or 107.08 B in the cold waves with longer query keys. Each row reports independent medians. Ranges span the three observed rates. All paired HTTP trials had zero unexpected responses and zero 429s.

| Scenario and variant | Requests/s (min–max) | Mean ms | P50 ms | P95 ms | P99 ms | Upstream calls | Assignment split |
|---|---:|---:|---:|---:|---:|---:|---|
| Cache off | 699.65 (511–726) | 14.10 | 14.19 | 28.08 | 28.66 | 120 | 40/40/40 |
| Warm cache | 1244.67 (932–1423) | 7.85 | 8.25 | 10.78 | 11.70 | 0 | 0/0/0 |
| Round Robin, equal delay | 805.73 (619–810) | 12.27 | 11.92 | 18.80 | 18.83 | 120 | 40/40/40 |
| Smooth weighted | 779.69 (712–798) | 12.67 | 12.43 | 17.00 | 17.50 | 120 | 60/36/24 |
| Round Robin, slow node | 564.29 (479–595) | 16.52 | 8.56 | 37.47 | 42.11 | 120 | 40/40/40 |
| Least Connections | 569.81 (557–663) | 15.62 | 11.90 | 38.57 | 44.34 | 120 | 17/52/51 |
| Reuse off | 459.58 (198–467) | 21.58 | 20.97 | 33.01 | 34.77 | 120 | 40/40/40 |
| Keep-alive | 398.58 (306–601) | 24.94 | 24.67 | 36.86 | 37.39 | 120 | 40/40/40 |
| Cold waves, independent | 200.43 (185–206) | 48.16 | 48.43 | 51.42 | 52.41 | 120 | 40/40/40 |
| Cold waves, coalesced | 212.17 (163–250) | 45.10 | 47.17 | 49.02 | 50.84 | 12 | 4/4/4 |

* **Warm cache** gave 120/120 hits for a single primed public key, avoided 120 calls, raised throughput 77.90% and reduced mean latency 44.32%. P95 and P99 dropped 61.59% and 59.17%. Real workloads can have lower locality.
* **Coalescing** used twelve distinct cold keys with ten callers each and 25 ms delay on all three servers. There were zero stored hits and 108 shared replies. Upstream work fell 90%. Throughput rose 5.85% and latency fell 6.37%. All workers still wait for each wave's leader.
* **Weighted scheduling** achieved exactly 5:3:2. Throughput fell 3.23% and mean latency rose 3.29%, although P95 improved 9.56%. All healthy nodes must be scored on every selection. After observing overhead in the first run we reused the score Map across requests. The two throughput ranges still overlap.
* **Least Connections** reduced slow-node assignments from 40 to 17 with 25 ms added only on node one. Mean latency fell 5.46%, while P95 and P99 grew 2.92% and 5.30%. The busiest ten-request window still contained slow requests. A 0.98% throughput change is small relative to run variability.

## Connection reuse investigation

The combined comparison recorded 0/120 reuses when disabled and a median 118/120 when enabled. The enabled arm ran 13.27% slower despite the socket savings. Trial rates ranged from 306 to 601 requests/s with reuse and 198 to 467 without. Socket IDs confirmed actual reuse, and order and runtime effects were large. In the standalone `npm run benchmark:connections` with the same settings the median instead rose from 488.08 to 750.35 requests/s.

A follow-up used the same lab, 600 requests per arm, 60 warm-up requests, ten workers and five alternating repetitions. See the [POST example](PERFORMANCE.md#reproducing-the-experiments). No rates or errors were omitted from the raw trials.

| Mode | Median requests/s (range) | Mean ms | P95 ms | P99 ms | Opens / reuses | RSS MiB |
|---|---:|---:|---:|---:|---:|---:|
| Disabled | 568.65 (435–729) | 17.54 | 24.47 | 33.21 | 600 / 0 | 162.59 |
| Enabled | 1052.98 (804–1118) | 9.46 | 15.57 | 16.84 | 0 / 600 | 162.88 |

The longer run measured +85.17% throughput and −46.06% mean latency. It supports reuse under this workload, while the shorter reversal rules out a uniform speedup claim.

## Stable routing experiment

Each trial used 1,000 fixed synthetic keys and SHA-256, first adding D to A,B,C and then removing B from A,B,C,D. One timed operation contains all three assignments. The ring used 100 virtual nodes per server.

| Method | A/B/C assignments | Changed on add | Changed on remove | Keys/s |
|---|---|---:|---:|---:|
| Modulo | 320/339/341 | 752 (75.2%) | 739 (73.9%) | 185563 |
| Hash ring | 371/316/313 | 219 (21.9%) | 238 (23.8%) | 169837 |

Hash ring throughput was 8.47% lower. The binary searches add work to the shared hash calculation. The benefit was 533 fewer moved assignments on addition and 501 fewer on removal. Virtual positions did not produce perfectly equal shares.

## Routing microbenchmark

Each trial performed 1,000 literal-prefix lookups with 800 hits and 200 misses. The original matcher and trie agreed on all IDs. The original builds a shallow array from prepared records. The trie builds a validated index. Both receive the same records. Lookup times exclude construction. Heap changes are noisy allocation observations in bytes.

| Routes | Original / trie mean µs | Original / trie lookups per second | Original / trie build ms | Original / trie heap delta B |
|---:|---:|---:|---:|---:|
| 10 | 0.47 / 0.64 | 1548467 / 1175917 | 0.0010 / 0.0495 | 432 / 11104 |
| 100 | 8.27 / 0.66 | 117193 / 1147710 | 0.0008 / 0.0712 | 1152 / 98280 |
| 1,000 | 62.64 / 1.18 | 15888 / 663482 | 0.0015 / 1.0229 | 8352 / 999048 |
| 10,000 | 624.04 / 0.99 | 1599 / 804570 | 0.0069 / 13.0726 | 80352 / 10541520 |

The initial comparison exposed extra capture and path-splitting work on literal trees. A dedicated literal traversal now avoids it. At ten routes the final trie still lost 24.06% throughput. Tiny arrays are cheap to scan and the trie benchmark also validates concrete paths and constructs a match result. The original helper assumes a validated path. The crossover in these samples lies between 10 and 100 routes. The larger synthetic sizes exceed the configured live limit. Sub-microsecond measurements include clock and loop overhead.

## Resource interpretation

Across the combined HTTP arms, median worker heap ranged from 21.75 to 37.40 MiB. Median process RSS ranged from 108.21 to 118.39 MiB. For cache off versus warm reads, median process CPU changed from 160.2% to 111.5% and elapsed time from 171.51 to 96.41 ms. Garbage collection, other threads, previous trials and disk writes influence those numbers. Short algorithm trials sometimes recorded 0 CPU ticks. Memory deltas are neither retained-size measurements nor a hard bound on process memory. These local samples do not establish production capacity.
