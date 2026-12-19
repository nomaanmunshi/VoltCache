"""Generate a scaling figure from one Linux load.py series using optional Matplotlib."""
import json
from collections import defaultdict
from pathlib import Path
from statistics import median
import argparse

import matplotlib.pyplot as plt


def panel(ax, groups, metric, label, colour):
    x = sorted(groups)
    medians, lower, upper = [], [], []
    for clients in x:
        samples = [metric(row) for row in groups[clients]]
        centre = median(samples)
        medians.append(centre)
        lower.append(centre - min(samples))
        upper.append(max(samples) - centre)
    ax.errorbar(range(len(x)), medians, yerr=[lower, upper], color=colour,
                marker="o", linewidth=2, capsize=5, elinewidth=1.2)
    ax.set_xticks(range(len(x)), x)
    ax.set_ylim(bottom=0)
    ax.set_title(label, loc="left", fontsize=11, weight="bold", color=colour)
    ax.set_xlabel("Persistent clients")
    ax.grid(axis="y", alpha=.22)
    ax.spines[["top", "right"]].set_visible(False)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    groups = defaultdict(list)
    configs = set()
    with args.input.open() as f:
        for line in f:
            row = json.loads(line)
            configs.add((row["mode"], row["value_bytes"]))
            groups[row["clients"]].append(row["measured"])
    if len(configs) != 1:
        parser.error("Provide one workload mode and value size per figure.")
    mode, size = configs.pop()
    mode = {"get": "90% GET", "set": "90% SET", "mixed": "50% GET"}.get(mode, mode)
    fig, axes = plt.subplots(1, 2, figsize=(10, 4))
    fig.subplots_adjust(left=.085, right=.97, top=.74, bottom=.22, wspace=.23)
    fig.suptitle(f"VoltCache on loopback   /   {mode} workload, {size}-byte values",
                 x=.055, y=.96, ha="left", weight="bold", color="#16324b")
    panel(axes[0], groups, lambda trial: trial["rps"], "Successful requests per second", "#166776")
    panel(axes[1], groups, lambda trial: trial["latency_us"]["p95"]/1000,
          "p95 round trip (ms)", "#a84d24")
    fig.text(.055, .025, "Points show trial medians. Bars span the smallest and largest observations.",
             fontsize=9, color="#45576a")
    fig.savefig(args.output, dpi=160)


if __name__ == "__main__":
    main()
