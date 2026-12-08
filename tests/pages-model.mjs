import assert from "node:assert/strict";
import { Cache, Demo, destination } from "../docs/site/model.mjs";

let now = 0;
const cache = new Cache(2, () => now);
cache.set("a", "A", 1);
cache.set("b", "B", 1);
assert.equal(cache.get("a"), "A");
assert.equal(cache.set("c", "C", 1), "b");
assert.equal(cache.get("b"), undefined);
assert.equal(cache.evictions, 1);
now = 999;
assert.equal(cache.get("a"), "A");
now = 1000;
assert.equal(cache.get("a"), undefined);
assert.equal(cache.snapshot().length, 0);
assert.equal(cache.expired, 2);
assert.throws(() => new Cache(0));
assert.throws(() => cache.set("x", "v", 0));
const demo = new Demo([], cache);
demo.create("https://example.com", "test");
assert.equal(demo.resolve("test").source, "storage");
assert.equal(demo.resolve("test").source, "cache");
assert.equal(demo.reads, 1);
demo.enabled = false;
assert.equal(demo.resolve("test").source, "storage");
assert.equal(demo.reads, 2);
assert.throws(() => demo.create("https://example.com", "test"));
assert.throws(() => demo.resolve("missing"));
assert.throws(() => destination("javascript:alert(1)"));
assert.throws(() => destination("https://user:pass@example.com/"));
assert.throws(() => destination("https://example.com/\nX"));
console.log(
  "Pages model checks passed: LRU, exact expiry, counters, fallback, validation.",
);
