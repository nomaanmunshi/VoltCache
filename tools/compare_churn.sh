#!/bin/sh
# Run from the repository root. Read both cache versions without changing branches.
set -eu
before=${1:-0bc8746f6542652a911c49c739f1797d38262b4f}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git archive "$before" src/cache.cpp include/voltcache/cache.hpp | tar -xf - -C "$tmp"
for version in before after; do
    src=.
    if [ "$version" = before ]; then src=$tmp; fi
    "${CXX:-c++}" -std=c++17 -O3 -DNDEBUG -I"$src/include" "$src/src/cache.cpp" tools/churn.cpp -o "$tmp/$version"
done
printf 'round,version,capacity,repeat,operations,elapsed_ns,evictions\n'
for round in 1 2; do
    order="before after"
    if [ "$round" = 2 ]; then order="after before"; fi
    for version in $order; do
        "$tmp/$version" > "$tmp/data"
        sed "1d;s/^/$round,$version,/" "$tmp/data"
    done
done
