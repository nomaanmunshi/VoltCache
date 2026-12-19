# What affects throughput in VoltCache?

These experiments isolate two questions. Does the cache scan unnecessary entries during admission? How do client-observed latencies change as more sockets share a single event loop? A change in one measurement need not predict a change in the other.

## Admission into a full cache

The first [baseline profile](results/churn-before.csv) showed insertion time increasing with capacity. Inspection of `Cache::set` found a full expiry traversal on every new key at capacity. The [first run after the change](results/churn-after.csv) used the same harness. The table uses a follow-up [paired series](results/paired.csv) to check run order effects.

Each timed repetition adds 10,000 fresh keys to a full cache with no TTLs. The driver requires exactly 10,000 evictions. It excludes TCP, warmup inserts and teardown. Two rounds ran the old and new implementations in opposite order, with five repetitions per version per capacity in each round.

| Capacity | Original median (range), ms | Deadline guard median (range), ms |
|---:|---:|---:|
| 128 | 37.10 (10.86–91.27) | 3.07 (1.92–15.94) |
| 1,024 | 512.66 (165.19–1,207.09) | 3.74 (1.96–26.31) |
| 8,192 | 3,412.92 (1,382.19–11,414.82) | 14.24 (2.30–30.97) |

A single deadline lets cleanup return immediately when no expiration can be due. [The invariant](architecture.md#lru-and-expiration) permits an occasional early scan but never defers an expiry. When the bound is due, a scan still costs O(n). Host contention varied substantially, even between repetitions of the same version. The experiment demonstrates the no-TTL admission path only.

## Short GET reproduction

The [earlier result](benchmark-sample.json) was 23,600 GET/s with p95 353 µs. A repeat on a different shared CPU used four persistent clients, 2,000 GETs each, 100 keys, 128-byte values, seed 1729 and an 80% target hit ratio. All six reruns completed with 6,360 hits, 1,640 misses and zero errors.

| Version | Throughput of each run, GET/s | Median of trial p95s, µs |
|---|---:|---:|
| [Before 1](results/short0.json) · [2](results/short1.json) · [3](results/short2.json) | 6,331 / 8,340 / 20,132 | 1,869 |
| [After 1](results/after0.json) · [2](results/after1.json) · [3](results/after2.json) | 3,337 / 3,147 / 10,139 | 4,347 |

**The earlier throughput was not reproduced.** The new short-run median fell. The changes target admission into a full cache, which these GETs never exercise. The short unpaired samples on a shared host do not establish the cause of the slowdown.

## Sustained client scaling

[Raw scaling observations](results/scaling.jsonl) cover 15 trials and 3,486,263 successful commands. The clients used a repeating 90% GET and 10% SET mix over 100 keys with 128-byte values. There were no measured command errors, connection failures, BUSY replies or rejected clients. Peak observed queue depth was 64 of 1,024 slots.

![Throughput and tail latency against simultaneous clients, with observed ranges](results/scaling.png)

Each cell below is the median of three per-trial values. Latency percentiles are not pooled across trials. CPU percentages express process CPU seconds per wall second × 100. Peak RSS includes server warmup. Queue peaks include the prefill and warmup.

| Clients | Commands/s | p50 µs | p95 µs | p99 µs | Server CPU % | Generator CPU % | Peak KiB |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 10,098 | 20 | 136 | 1,521 | 16.71 | 27.49 | 1,912 |
| 4 | 10,157 | 118 | 1,023 | 3,434 | 19.42 | 116.61 | 1,912 |
| 16 | 5,240 | 2,304 | 8,093 | 12,208 | 14.75 | 152.71 | 1,936 |
| 32 | 5,868 | 4,185 | 14,163 | 21,001 | 12.85 | 159.59 | 1,964 |
| 64 | 5,872 | 8,502 | 28,930 | 43,963 | 13.53 | 163.08 | 2,024 |

At 64 clients the median throughput was about 42% lower than at four clients, while median trial p95 increased from 1.02 ms to 28.93 ms. The Python process consumed more CPU than the server. Generator overhead and host contention are plausible limiting factors. No evidence here isolates server capacity. A native generator or dedicated load host would help test that hypothesis before changing the event-loop architecture.

## Additional workloads

[Workload data](results/workloads.jsonl) and [4 KiB data](results/payload.jsonl) use independent server processes. Some trials overlapped other measurements and builds on the same host. Treat them as functional load observations, not a controlled payload-size comparison.

## Method and reproduction

Runs used GCC 14.2, C++17 Release (`-O3 -DNDEBUG`), vendored standalone Asio, Python 3.12.16 and Linux x86-64 on a shared host. Every JSONL row includes its own CPU model, logical CPU count, kernel, timestamps and Python version. The host allocation and competing processes were uncontrolled. The baseline was `0bc8746`. The updated short GET, 15-trial scaling series and 4 KiB tests used the cache and server code at `63106c9`. During the supplemental 1 KiB series the default executable was rebuilt at 18:32:15 UTC. The first seven trials had already started with the earlier build. Trials 8–15 used the updated server at `0a31772`, including clock arithmetic and callback cleanups. Keep the two groups separate for comparisons. The revised driver records the binary digest and refuses changes between trials. A [three-run check](results/final-check.jsonl) uses a dedicated build of `0a31772` and the new guard.

Each trial launches a new loopback server and preloads 100 keys. It runs a two-second warmup and then opens new persistent sockets for a 30-second measurement, one Python thread per socket, one request in flight per thread. The timer starts after connection attempts and includes final response completion and thread cleanup. Successful response latencies round up to microseconds and use nearest-rank percentiles. A failed connection is separate from the error fraction among attempted commands. Transport or protocol errors stop that worker. This closed-loop workload can understate delays compared with an open arrival stream.

The set-heavy mode uses 90% writes. Mixed alternates groups of five reads and five writes. Miss queries absent keys, so configured value size affects only preloading. Eviction uses new keys and capacity 8,192. Expiration uses new keys, a one-second TTL and capacity 65,536. The before/after STATS snapshots show whether those mechanisms actually fired. STATS itself can trigger an expiry scan.

From the repository root with Git history available for the admission comparison, use a fresh output directory. The load driver requires Linux and Python 3.10+.

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --parallel 2
mkdir -p benchmark-results
sh tools/compare_churn.sh > benchmark-results/paired.csv
python3 tools/load.py --mode get --size 128 --output benchmark-results/scaling.jsonl
python3 tools/load.py --mode set mixed miss evict expire --clients 4 --size 1024 --output benchmark-results/workloads.jsonl
python3 tools/load.py --mode mixed --clients 4 --size 4096 --output benchmark-results/payload.jsonl
```

For the short reproduction, run a fresh `./build/voltcache-server` for each trial, then run `python3 tools/benchmark.py --clients 4 --requests 2000 --keys 100 --value-size 128 --hit-ratio 0.8` in another terminal. Repeat on each revision. Use a disposable service because preloading may displace entries.

Optional plotting needs Matplotlib 3.6+. Run `python3 tools/plot_load.py benchmark-results/scaling.jsonl benchmark-results/scaling.png`. To expand to all 90 configurations, run `python3 tools/load.py --output benchmark-results/full.jsonl`. Three repetitions take at least 144 minutes including warmup. The complete Cartesian product has not been run.

A final [paired admission check](results/final-paired.csv) rebuilds the baseline and the completed cache implementation in opposite orders. It is an in-process comparison of the no-TTL path. All 30 sustained observations in the scaling and supplemental workload files completed without command or connection errors. The three 4 KiB observations and three final fixed-binary checks also completed without errors. These runs cover representative configurations, with no assertion that the full matrix was executed.
