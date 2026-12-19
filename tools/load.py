"""Loopback load sweep. A fresh server is started for each warmup + trial (Linux)."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from itertools import product
import hashlib
import json
import math
import os
from pathlib import Path
import platform
import re
import subprocess
import threading
import time

from benchmark import cpu_model
from client import CacheError, Client, stats

MODES = ("get", "set", "mixed", "miss", "evict", "expire")


def usage(pid):
    fields = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
    cpu = (int(fields[11]) + int(fields[12])) / os.sysconf("SC_CLK_TCK")
    status = Path(f"/proc/{pid}/status").read_text()
    peak = int(re.search(r"VmHWM:\s+(\d+)", status)[1])
    return cpu, peak


def percentile(hist, fraction):
    remaining = math.ceil(fraction * hist.total())
    for us in sorted(hist):
        remaining -= hist[us]
        if remaining <= 0:
            return us
    return None


def load(port, mode, count, value, seconds, phase):
    # Release the clients only when each has attempted to connect.
    def start():
        nonlocal start_ns
        start_ns = time.perf_counter_ns()

    start_ns = 0
    gate = threading.Barrier(count, action=start, timeout=15)

    def worker(index):
        hist = Counter()
        events = Counter()
        try:
            client = Client(port=port, timeout=5)
        except OSError:
            events["connection_failures"] += 1
            client = None
        gate.wait()
        if client is None:
            return hist, events
        with client:
            i = 0
            end_ns = start_ns + int(seconds * 1e9)
            while time.perf_counter_ns() < end_ns:
                key = str((index * 17 + i) % 100)
                if mode == "miss":
                    command, expected = ("GET", "missing" + key), [b"NOT_FOUND"]
                elif mode in ("evict", "expire"):
                    command = ("SET", f"{phase}:{index}:{i}", value)
                    if mode == "expire":
                        command += ("EX", "1")
                    expected = [b"OK"]
                elif i % 10 < {"get": 9, "set": 1, "mixed": 5}[mode]:
                    command, expected = ("GET", key), [b"VALUE", value]
                else:
                    command, expected = ("SET", key, value), [b"OK"]
                t = time.perf_counter_ns()
                try:
                    reply = client.command(*command)
                except (CacheError, OSError):
                    events["errors"] += 1
                    break  # Transport or framing errors can desynchronise a socket.
                elapsed = time.perf_counter_ns() - t
                if reply == expected:
                    hist[(elapsed + 999) // 1000] += 1
                    events[command[0]] += 1
                else:
                    events["errors"] += 1
                i += 1
        return hist, events

    hist, events = Counter(), Counter()
    with ThreadPoolExecutor(max_workers=count) as pool:
        results = list(pool.map(worker, range(count)))
    elapsed = (time.perf_counter_ns() - start_ns) / 1e9
    for h, e in results:
        hist.update(h)
        events.update(e)
    success = hist.total()
    n = success + events["errors"]
    return dict(seconds=elapsed, successes=success, rps=round(success / elapsed, 2),
                get=events["GET"], set=events["SET"], errors=events["errors"],
                connection_failures=events["connection_failures"],
                error_fraction=events["errors"] / n if n else None,
                latency_us={f"p{p}": percentile(hist, p/100) for p in (50, 95, 99)})


def trial(args, mode, count, size):
    value = b"x" * size
    capacity = 65536 if mode == "expire" else 8192
    cmd = [args.server, "--port", "0", "--max-entries", str(capacity)]
    server = subprocess.Popen(cmd, stdout=subprocess.PIPE, text=True)
    try:
        port = int(server.stdout.readline().split(":")[1].split()[0])
        with Client(port=port, timeout=5) as control:
            for i in range(100):
                control.command("SET", str(i), value)
        warm = load(port, mode, count, value, args.warmup, "warm")
        with Client(port=port, timeout=5) as control:
            before = stats(control.command("STATS"))
        t0 = time.perf_counter()
        c0 = time.process_time()
        s0, _ = usage(server.pid)
        result = load(port, mode, count, value, args.seconds, "measure")
        s1, peak = usage(server.pid)
        c1 = time.process_time()
        wall = time.perf_counter() - t0
        with Client(port=port, timeout=5) as control:
            after = stats(control.command("STATS"))
        return dict(mode=mode, clients=count, value_bytes=size, warmup=warm, measured=result,
                    server_cpu_pct=round(100*(s1-s0)/wall, 2),
                    generator_cpu_pct=round(100*(c1-c0)/wall, 2),
                    peak_rss_kib=peak, before=before, after=after)
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait()
            raise
        if server.returncode:
            raise RuntimeError(f"server exited with {server.returncode}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", default="build/voltcache-server")
    parser.add_argument("--clients", type=int, nargs="+", default=[1, 4, 16, 32, 64])
    parser.add_argument("--size", type=int, nargs="+", default=[128, 1024, 4096])
    parser.add_argument("--mode", nargs="+", choices=MODES, default=MODES)
    parser.add_argument("--seconds", type=float, default=30)
    parser.add_argument("--warmup", type=float, default=2)
    parser.add_argument("--repeat", type=int, default=3)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if (not all(0 < x <= 256 for x in args.clients)
            or not all(0 < x <= 60000 for x in args.size)
            or not all(0 < x <= 3600 for x in (args.warmup, args.seconds))
            or args.repeat < 1):
        parser.error("invalid client count, payload size, duration or repetition count")
    env = dict(os=platform.platform(), cpu=cpu_model(), cpus=os.cpu_count(),
               python=platform.python_version(), host="127.0.0.1")
    executable = Path(args.server).resolve(strict=True)
    env["server_sha256"] = hashlib.sha256(executable.read_bytes()).hexdigest()
    args.server = str(executable)
    failed = False
    with args.output.open("x") as out:
        for rep, mode, count, size in product(range(1, args.repeat + 1), args.mode, args.clients, args.size):
            if hashlib.sha256(executable.read_bytes()).hexdigest() != env["server_sha256"]:
                raise RuntimeError("Server binary changed between trials. Use a fresh output file.")
            row = trial(args, mode, count, size)
            row.update(repeat=rep, environment=env, utc=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
            print(json.dumps(row), file=out, flush=True)
            print(rep, mode, count, size, row["measured"]["rps"], flush=True)
            for phase in ("warmup", "measured"):
                failed |= bool(row[phase]["errors"] or row[phase]["connection_failures"])
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
