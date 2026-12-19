// Isolate admission into a full cache from TCP, request parsing and client load.
#include "voltcache/cache.hpp"
#include <iostream>
using namespace voltcache;
int main() {
    std::cout << "capacity,repeat,operations,elapsed_ns,evictions\n";
    for (auto size : {128, 1024, 8192}) {
        for (int repeat = 1; repeat <= 5; ++repeat) {
            Cache cache(static_cast<std::size_t>(size));
            for (int i = 0; i < size; ++i) cache.set(std::to_string(i), "value");
            auto start = Cache::Clock::now();
            for (int i = size; i < size + 10000; ++i) cache.set(std::to_string(i), "value");
            auto elapsed = std::chrono::duration_cast<std::chrono::nanoseconds>(Cache::Clock::now() - start);
            std::cout << size << ',' << repeat << ",10000," << elapsed.count() << ',' << cache.stats().evictions << '\n';
            if (cache.stats().evictions != 10000) return 1;
        }
    }
}
