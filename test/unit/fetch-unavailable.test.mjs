// fetchRetrying waits out an API that is down for a restart (502/503/504, a
// refused connection) for AMIRA_FETCH_UNAVAILABLE_SECONDS, while every other
// transient failure keeps the four-attempt limit. Its own file: the window is
// read from the environment when server/lib.js is imported.

import test from "node:test";
import assert from "node:assert/strict";
import { hermeticEnv } from "../helpers/env.mjs";

hermeticEnv();
// After four failures (~4.2–5.1 s of backoff) the window is still open, so a
// fifth attempt runs (~9–10.5 s); after that it has closed.
process.env.AMIRA_FETCH_UNAVAILABLE_SECONDS = "6";
const { fetchJSON } = await import("../../server/lib.js");

const refused = (code) => new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });

test("a restart-shaped outage is retried past four attempts until the window closes; other errors are not", { timeout: 30_000 }, async (t) => {
  const counts = {};
  const original = Object.getOwnPropertyDescriptor(globalThis, "fetch");
  t.after(() => (original ? Object.defineProperty(globalThis, "fetch", original) : delete globalThis.fetch));
  Object.defineProperty(globalThis, "fetch", {
    configurable: true, writable: true,
    value: async (url) => {
      const name = new URL(url).pathname.slice(1);
      counts[name] = (counts[name] ?? 0) + 1;
      const n = counts[name];
      switch (name) {
        case "recovers": return n <= 4 ? new Response("{}", { status: 502 }) : new Response("[1]");
        case "refused": if (n <= 4) throw refused("ECONNREFUSED"); return new Response("[2]");
        case "stays-down": return new Response("{}", { status: 503 });
        case "server-error": return new Response("{}", { status: 500 });
        case "no-such-host": throw refused("ENOTFOUND");
        case "not-found": return new Response("{}", { status: 404 });
        default: throw new Error(`unexpected ${name}`);
      }
    },
  });
  const get = (name) => fetchJSON(`https://example.test/${name}`);
  await Promise.all([
    get("recovers").then((r) => assert.deepEqual(r.body, [1])),
    get("refused").then((r) => assert.deepEqual(r.body, [2])),
    assert.rejects(get("stays-down"), /HTTP 503/),
    assert.rejects(get("server-error"), /HTTP 500/),
    assert.rejects(get("no-such-host"), /fetch failed/),
    assert.rejects(get("not-found"), /HTTP 404/),
  ]);
  assert.deepEqual(counts, {
    recovers: 5, refused: 5,
    "stays-down": 5, // four, then one more inside the window, then it closed
    "server-error": 4, "no-such-host": 4, // the short limit
    "not-found": 1, // permanent
  });
});
