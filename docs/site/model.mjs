// This models the cache policy in JavaScript. The C++ TCP server is separate.
export function destination(value) {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    /[\s\u0000-\u001f\u007f\\]/.test(value)
  ) {
    throw new Error("Enter an HTTP or HTTPS URL without spaces.");
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Enter a complete URL, starting with https://.");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password
  ) {
    throw new Error("Use an HTTP or HTTPS URL without a username or password.");
  }
  return url.href;
}

export class Cache {
  constructor(capacity = 3, clock = () => performance.now()) {
    if (!Number.isInteger(capacity) || capacity < 1)
      throw new Error("Capacity must be positive.");
    this.capacity = capacity;
    this.clock = clock;
    this.entries = new Map(); // Oldest entry first, most recently used last.
    this.evictions = 0;
    this.expired = 0;
  }
  cleanup() {
    const now = this.clock();
    for (const [key, entry] of this.entries) {
      if (entry.expires <= now) {
        this.entries.delete(key);
        this.expired++;
      }
    }
  }
  get(key) {
    this.cleanup();
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }
  set(key, value, seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0)
      throw new Error("TTL must be positive.");
    this.cleanup();
    this.entries.delete(key);
    let evicted = null;
    if (this.entries.size >= this.capacity) {
      evicted = this.entries.keys().next().value;
      this.entries.delete(evicted);
      this.evictions++;
    }
    this.entries.set(key, { value, expires: this.clock() + seconds * 1000 });
    return evicted;
  }
  clear() {
    this.entries.clear();
  }
  snapshot() {
    this.cleanup();
    const now = this.clock();
    return [...this.entries].map(([key, entry]) => ({
      key,
      seconds: Math.max(0, Math.ceil((entry.expires - now) / 1000)),
    }));
  }
}

export class Demo {
  constructor(links = [], cache = new Cache()) {
    this.links = new Map(links.map((link) => [link.code, link]));
    this.cache = cache;
    this.enabled = true;
    this.ttl = 15;
    this.hits = 0;
    this.misses = 0;
    this.reads = 0;
  }
  create(url, code) {
    const target = destination(url);
    if (!/^[A-Za-z0-9_-]{3,32}$/.test(code))
      throw new Error("Use 3–32 letters, numbers, hyphens, or underscores.");
    if (this.links.has(code)) throw new Error("That code is already taken.");
    if (this.links.size >= 100)
      throw new Error("This browser demo is limited to 100 links.");
    const link = { code, url: target, created_at: new Date().toISOString() };
    this.links.set(code, link);
    return link;
  }
  resolve(code) {
    if (this.enabled) {
      const cached = this.cache.get(code);
      if (cached !== undefined) {
        this.hits++;
        return { url: cached, source: "cache" };
      }
      this.misses++;
    }
    this.reads++;
    const link = this.links.get(code);
    if (!link)
      throw new Error("No link with that code exists in this browser.");
    const evicted = this.enabled
      ? this.cache.set(code, link.url, this.ttl)
      : null;
    return { url: link.url, source: "storage", evicted };
  }
}
