import { Cache, Demo, destination } from "./model.mjs";

const $ = (id) => document.getElementById(id);
const storageKey = "voltcache.browser-demo.links.v1";
const seeds = [
  { code: "portfolio", url: "https://nomaanmunshi.github.io/" },
  { code: "source", url: "https://github.com/nomaanmunshi/VoltCache" },
  { code: "cpp", url: "https://isocpp.org/" },
  { code: "example", url: "https://example.com/" },
].map((item) => ({ ...item, created_at: new Date().toISOString() }));
let storageAvailable = true;
function loadLinks() {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (!Array.isArray(data)) return seeds;
    const valid = data
      .slice(0, 100)
      .filter(
        (item) =>
          item &&
          /^[A-Za-z0-9_-]{3,32}$/.test(item.code) &&
          typeof item.created_at === "string",
      )
      .filter((item) => {
        try {
          return destination(item.url) === item.url;
        } catch {
          return false;
        }
      });
    return valid.length ? valid : seeds;
  } catch {
    storageAvailable = false;
    return seeds;
  }
}
const demo = new Demo(loadLinks(), new Cache(3));
let copiedLink = "";
function saveLinks() {
  try {
    localStorage.setItem(storageKey, JSON.stringify([...demo.links.values()]));
  } catch {
    storageAvailable = false;
  }
  if (!storageAvailable)
    $("control-message").textContent =
      "Browser storage is unavailable. Links will last only for this page session.";
}
function demoLink(code) {
  const url = new URL(location.href);
  url.hash = "link=" + encodeURIComponent(code);
  return url.href;
}
function renderStats() {
  const entries = demo.cache.snapshot();
  const attempts = demo.hits + demo.misses;
  const percent = attempts ? Math.round((demo.hits * 100) / attempts) : 0;
  $("hit-rate").textContent = attempts ? percent + "%" : "—";
  $("hit-bar").style.width = percent + "%";
  $("cache-hits").textContent = demo.hits;
  $("db-reads").textContent = demo.reads;
  $("entries").textContent = entries.length;
  $("capacity").textContent = "/ 3";
  $("ttl-note").textContent =
    `TTL ${demo.ttl}s · Evicted ${demo.cache.evictions} · Expired ${demo.cache.expired}`;
  $("status").className = "status " + (demo.enabled ? "online" : "offline");
  $("status-text").textContent = demo.enabled
    ? "Browser simulation"
    : "Fallback simulation";
  const list = $("cache-order");
  list.replaceChildren();
  if (!entries.length) {
    const empty = document.createElement("li");
    empty.className = "cache-empty";
    empty.textContent = "Empty — resolve a link to populate the cache";
    list.append(empty);
  }
  for (const entry of entries) {
    const li = document.createElement("li");
    li.textContent = `${entry.key} · ${entry.seconds}s`;
    list.append(li);
  }
}
function renderLinks() {
  const list = $("link-list");
  list.replaceChildren();
  for (const link of [...demo.links.values()].reverse().slice(0, 12)) {
    const row = document.createElement("tr");
    const short = document.createElement("td");
    const anchor = document.createElement("a");
    anchor.href = demoLink(link.code);
    anchor.textContent = "#link=" + link.code;
    short.append(anchor);
    const target = document.createElement("td");
    target.textContent = link.url;
    target.title = link.url;
    const date = document.createElement("td");
    date.textContent = new Date(link.created_at).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
    const action = document.createElement("td");
    const button = document.createElement("button");
    button.className = "row-button";
    button.type = "button";
    button.textContent = "Resolve";
    button.setAttribute("aria-label", "Resolve " + link.code);
    button.addEventListener("click", () => {
      $("resolve-code").value = link.code;
      resolve(link.code);
    });
    action.append(button);
    row.append(short, target, date, action);
    list.append(row);
  }
}
function trace(title, subtitle, steps, url = null) {
  $("trace-title").textContent = title;
  $("trace-subtitle").textContent = subtitle;
  $("trace-steps").replaceChildren();
  steps.forEach(([text, state], index) => {
    const li = document.createElement("li");
    li.className = state;
    const number = document.createElement("span");
    number.textContent = state === "done" ? "✓" : index + 1;
    li.append(number, document.createTextNode(text));
    $("trace-steps").append(li);
  });
  $("trace-destination").hidden = !url;
  if (url) {
    $("trace-url").href = url;
    $("trace-url").textContent = url;
  }
}
function resolve(code) {
  try {
    const result = demo.resolve(code);
    const hit = result.source === "cache";
    $("request-route").className = "request-route " + (hit ? "hit" : "miss");
    $("trace-symbol").textContent = hit ? "✓" : "→";
    if (hit) {
      trace(
        "Cache hit",
        "Returned by the JavaScript cache model; the link store was skipped.",
        [
          ["Found in the cache model", "done"],
          ["Browser link-store read skipped", "idle"],
          ["Destination ready", "done"],
        ],
        result.url,
      );
    } else {
      trace(
        demo.enabled ? "Cache miss" : "Storage fallback",
        "Read from this browser’s link store, not from a hosted database.",
        [
          [
            demo.enabled
              ? "Key absent or expired in the cache model"
              : "Cache model disabled",
            "idle",
          ],
          ["Destination read from the browser link store", "done"],
          [
            demo.enabled
              ? "Copy cached for " + demo.ttl + " seconds"
              : "Cache population skipped",
            demo.enabled ? "done" : "idle",
          ],
        ],
        result.url,
      );
    }
    $("control-message").textContent = result.evicted
      ? `Evicted ${result.evicted}, the least recently used entry. Its original link still exists.`
      : hit
        ? `Refreshed ${code} to most recently used. Its expiration deadline is unchanged.`
        : demo.enabled
          ? `Cached ${code}. Resolve it again before expiry for a hit.`
          : "Fallback worked with the cache disabled. Original links remain available.";
  } catch (error) {
    $("request-route").className = "request-route";
    $("trace-symbol").textContent = "!";
    trace("Link not found", error.message, [
      ["No destination returned", "error"],
    ]);
  }
  renderStats();
}
$("create-form").addEventListener("submit", (event) => {
  event.preventDefault();
  $("form-message").textContent = "";
  try {
    const code =
      $("alias").value.trim() ||
      Array.from(crypto.getRandomValues(new Uint8Array(5)), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
    const link = demo.create($("destination").value.trim(), code);
    saveLinks();
    copiedLink = demoLink(link.code);
    $("short-url").href = copiedLink;
    $("short-url").textContent = copiedLink;
    $("result").hidden = false;
    $("copy-button").textContent = "Copy";
    $("resolve-code").value = link.code;
    renderLinks();
    renderStats();
  } catch (error) {
    $("form-message").textContent = error.message;
  }
});
$("resolve-form").addEventListener("submit", (event) => {
  event.preventDefault();
  resolve($("resolve-code").value.trim());
});
$("copy-button").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(copiedLink);
    $("copy-button").textContent = "Copied";
  } catch {
    $("copy-button").textContent = "Select link";
    const range = document.createRange();
    range.selectNodeContents($("short-url"));
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }
});
$("cache-enabled").addEventListener("change", (event) => {
  demo.enabled = event.target.checked;
  demo.cache.clear();
  $("control-message").textContent = demo.enabled
    ? "Cache model enabled and empty. The next lookup reads the link store."
    : "Cache model disabled. Resolve a link to demonstrate storage fallback.";
  renderStats();
});
$("demo-ttl").addEventListener("change", (event) => {
  demo.ttl = Number(event.target.value);
  demo.cache.clear();
  $("control-message").textContent =
    `TTL changed to ${demo.ttl} seconds; cached copies cleared. Original links remain.`;
  renderStats();
});
$("clear-cache").addEventListener("click", () => {
  demo.cache.clear();
  $("control-message").textContent =
    "Cached copies cleared. Original links and session counters are preserved.";
  renderStats();
});
$("refresh-button").addEventListener("click", () => {
  renderLinks();
  renderStats();
});
function openHash() {
  const code = new URLSearchParams(location.hash.slice(1)).get("link");
  if (code) {
    $("resolve-code").value = code;
    resolve(code);
    $("trace").scrollIntoView({ block: "center" });
  }
}
renderLinks();
renderStats();
saveLinks();
openHash();
window.addEventListener("hashchange", openHash);
setInterval(() => {
  if (!document.hidden) renderStats();
}, 1000);
