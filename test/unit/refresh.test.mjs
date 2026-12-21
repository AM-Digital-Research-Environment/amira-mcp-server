// Background refresh (src/storeLifecycle.ts): probe → crawl → atomic publish → hot swap,
// against a local node:http stub standing in for the Omeka S REST API.
//
// Config (live refresh, site base, intervals) is read ONCE at module load, so
// every scenario runs in its own child process with its own environment and a
// fresh stub. AMIRA_REFRESH_INTERVAL_HOURS=0 makes each child refresh exactly
// once, at startup, so no scenario depends on timer races. The child reports
// what it saw (store identity before/after, refresh status through the
// get_collection_overview tool) as one JSON line.
//
// stopBackgroundRefresh() is not exported from server/lib.js; the stdio entry
// (server/index.js) calls it when stdin ends, so the abort scenario drives that.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { buildFixture } from "../fixtures/fixture-data.mjs";
import { childEnv, hermeticEnv, LIB_URL, REPO_ROOT, SERVER_STDIO, tempDir } from "../helpers/env.mjs";

hermeticEnv();
const lib = await import("../../server/lib.js");
const SCHEMA = lib.SNAPSHOT_SCHEMA_VERSION;

const FIXTURE_MAX_MODIFIED = buildFixture(SCHEMA).manifest.maxModified; // 2026-07-01
const REMOTE_MODIFIED = "2026-09-01T00:00:00+00:00";
const SETS_MODIFIED = "2026-08-15T00:00:00+00:00";

/** The /items queries crawlSnapshot issues, one per corpus (src/snapshot.ts). */
const CORPUS_QUERIES = ["resource_template_id=4", "resource_template_id=2", "resource_template_id=3", "resource_template_id=5",
  "resource_template_id=7", "resource_template_id=10", "item_set_id=29918", "resource_template_id=23", "resource_template_id=21",
  "resource_template_id=22", "item_set_id=39193", "item_set_id=19", "item_set_id=1852", "item_set_id=50105"];
/** What the stub serves per corpus query; everything else is empty. */
const CORPUS_ITEMS = {
  "resource_template_id=4": [{ "o:id": 7001, "o:title": "Refreshed, Person" }],
  "resource_template_id=10": [{ "o:id": 7002, "o:title": "Refreshed Item", "dcterms:type": [{ type: "literal", "@value": "Text" }] }],
};

/**
 * A minimal Omeka S API. `state.maxModified`/`state.total` drive the freshness
 * probe; `state.fail` answers that path with 404 (a permanent error, so no
 * retries); `state.hang` never answers that path and resolves `hung`.
 */
async function startStub(state) {
  const requests = [];
  let onHang;
  const hung = new Promise((resolve) => (onHang = resolve));
  const aborted = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://stub");
    const entry = { path: url.pathname, params: url.searchParams };
    requests.push(entry);
    const reply = (body, total) => {
      res.writeHead(200, { "Content-Type": "application/json", Connection: "close",
        ...(total !== undefined ? { "Omeka-S-Total-Results": String(total) } : {}) });
      res.end(JSON.stringify(body));
    };
    if (state.hang === url.pathname) {
      res.on("close", () => { if (!res.writableEnded) aborted.push(entry); });
      onHang(entry);
      return; // never answered: only the client can end this exchange
    }
    if (state.fail === url.pathname) {
      res.writeHead(404, { "Content-Type": "application/json", Connection: "close" });
      res.end("{}");
      return;
    }
    const page = Number(url.searchParams.get("page") ?? 1);
    const probe = url.searchParams.get("sort_by") === "modified";
    switch (url.pathname) {
      case "/api/items": {
        if (probe) return reply([{ "o:id": 1, "o:modified": { "@value": state.maxModified } }], state.total);
        const query = CORPUS_QUERIES.find((q) => { const [k, v] = q.split("="); return url.searchParams.get(k) === v; });
        const items = page === 1 ? CORPUS_ITEMS[query] ?? [] : [];
        return reply(items, (CORPUS_ITEMS[query] ?? []).length);
      }
      case "/api/item_sets": {
        // `state.extraSets` adds sets of another site (the ICDL bibliography).
        const sets = [{ "o:id": 8001, "o:title": "Refreshed Set" }, ...(state.extraSets ?? [])];
        if (probe) return reply([{ "o:id": 8001, "o:modified": { "@value": SETS_MODIFIED } }], sets.length);
        return reply(page === 1 ? sets : [], sets.length);
      }
      case "/api/media":
        return reply([], 0);
      case "/api/properties":
        return reply(page === 1 ? [{ "o:term": "dcterms:title", "o:label": "Title" }] : []);
      case "/api/sites/1":
        // `state.siteUrl` is the public base DRE Site URLs publishes; unset, the module is absent.
        return reply({ "o:id": 1, "o:slug": "amira", ...(state.siteUrl !== undefined ? { "o-module-dre-site-urls:url": state.siteUrl } : {}) });
      default:
        res.writeHead(404, { Connection: "close" });
        res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base, api: `${base}/api`, state, requests, hung, aborted,
    paths: () => requests.map((r) => r.path),
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

/** A fixture snapshot that belongs to the stub's instance (the cache and the
 * bundled dir are partitioned by API base; a foreign snapshot is refused). */
async function writeFixture(stub, manifest = {}, extra = {}) {
  const dir = tempDir("refresh-data");
  const fx = buildFixture(SCHEMA);
  Object.assign(fx.manifest, { apiBase: stub.api, fetchedAt: new Date().toISOString() }, manifest);
  await lib.writeSnapshot(dir, { ...fx, ...extra });
  return dir;
}

/** Stored neighbours over the fixture's records, as a crawl would have written them. */
const SEMANTIC = {
  source: { repository: "AM-Digital-Research-Environment/DRE-Visualizations", tag: "semantic-embeddings-v1-7",
    model: "google/embeddinggemma-2", model_revision: "r1", dimensions: 768, generated_at: "2026-11-01T00:00:00Z",
    vectors_sha256: "0".repeat(64), neighbours_per_type: 10 },
  low_signal: [],
  neighbours: { 500: [501, 9000], 501: [500, 9000] },
};

// The GitHub-hosted enrichments (full-text map, corpus vectors) come from the
// stub too, which answers 404: no scenario reaches the network.
const refreshEnv = (stub, dataDir, cacheDir, extra = {}) => childEnv({
  AMIRA_LIVE_REFRESH: "1", AMIRA_SITE_BASE: stub.base, AMIRA_DATA_DIR: dataDir, AMIRA_CACHE_DIR: cacheDir,
  AMIRA_REFRESH_INTERVAL_HOURS: "0", AMIRA_ENRICHMENT_BASE: `${stub.base}/github`, ...extra,
});

// The child: load, wait for the one startup refresh to settle, report.
const CHILD = `
const lib = await import(process.env.T_LIB);
const { connectInMemory } = await import(process.env.T_MCP);
const before = await lib.ensureStore();
const conn = await connectInMemory(lib);
let refresh;
for (const deadline = Date.now() + 8000; Date.now() < deadline;) {
  refresh = (await conn.call("get_collection_overview")).refresh;
  if (refresh.last_attempt && !refresh.in_flight) break;
  await new Promise((r) => setTimeout(r, 20));
}
const after = lib.currentStore();
const overview = await conn.call("get_collection_overview");
const summary = (s) => ({ source: s.source, maxModified: s.manifest.maxModified, apiBase: s.manifest.apiBase,
  items: s.items.map((i) => i.title), persons: s.persons.map((p) => p.name), ...(s.semantic ? { semantic: s.semantic.source.tag } : {}),
  ...(s.manifest.siteUrl ? { siteUrl: s.manifest.siteUrl } : {}) });
const out = { refresh, swapped: after !== before, warm: after.isBuilt("entity-graph"), ensureReturnsCurrent: (await lib.ensureStore()) === after,
  before: summary(before), after: summary(after), counts: overview.counts, data_snapshot: overview.data_snapshot,
  amira_url: (await conn.call("search_research_items", { limit: 1 })).results[0]?.amira_url,
  dataset_url: JSON.parse((await conn.client.readResource({ uri: "amira://dataset" })).contents[0].text).url };
await conn.close();
process.stdout.write(JSON.stringify(out) + "\\n"); // then exit naturally: nothing may be left running
`;

/** Run CHILD against `stub` and resolve its report plus its stderr log. */
async function runChild(stub, { manifest, env, extra, script = CHILD, nodeArgs = [] } = {}) {
  const dataDir = await writeFixture(stub, manifest, extra);
  const cacheDir = tempDir("refresh-cache");
  const child = spawn(process.execPath, [...nodeArgs, "--input-type=module", "-e", script], {
    cwd: REPO_ROOT, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    env: refreshEnv(stub, dataDir, cacheDir, {
      T_LIB: LIB_URL, T_MCP: pathToFileURL(path.join(REPO_ROOT, "test", "helpers", "mcp.mjs")).href, ...env,
    }),
  });
  let stdout = "", stderr = "";
  child.stdout.on("data", (c) => (stdout += c));
  child.stderr.on("data", (c) => (stderr += c));
  const code = await new Promise((resolve) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 12_000);
    child.once("exit", (c) => { clearTimeout(timer); resolve(c); });
  });
  assert.equal(code, 0, `child failed (${code}):\n${stderr}`);
  return { report: JSON.parse(stdout), stderr, cacheDir, cacheSnapshotDir: lib.snapshotCacheDir(cacheDir, stub.api) };
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

test("a stale probe triggers a crawl that is published to the cache and hot-swapped in", { timeout: 20_000 }, async (t) => {
  const stub = await startStub({ maxModified: REMOTE_MODIFIED, total: 3 });
  t.after(() => stub.close());
  const { report, stderr, cacheSnapshotDir } = await runChild(stub);

  assert.equal(report.swapped, true, `currentStore() must be a new store:\n${stderr}`);
  assert.equal(report.ensureReturnsCurrent, true, "ensureStore() serves the swapped store");
  assert.deepEqual(report.before, { source: "bundled", maxModified: FIXTURE_MAX_MODIFIED, apiBase: stub.api,
    items: ["Yoruba Architecture Study", "Mosque Photograph Series", "Radio Interview Recording", "Cote d'Ivoire Field Notes"],
    persons: ["Beier, Ulli", "Fendler, Ute"] });
  assert.deepEqual(report.after, { source: "cache", maxModified: REMOTE_MODIFIED, apiBase: stub.api,
    items: ["Refreshed Item"], persons: ["Refreshed, Person"] });
  assert.equal(report.refresh.enabled, true);
  assert.equal(report.refresh.in_flight, false);
  assert.equal(report.refresh.error_class, null);
  assert.match(report.refresh.last_attempt, ISO);
  assert.match(report.refresh.last_success, ISO);
  assert.ok(report.refresh.last_success >= report.refresh.last_attempt);
  // Tools read the swapped store, not a reference captured before the swap.
  assert.equal(report.counts.research_items, 1);
  assert.equal(report.counts.persons, 1);
  assert.equal(report.data_snapshot.source, "cache");
  assert.equal(report.data_snapshot.max_modified, REMOTE_MODIFIED);
  assert.match(stderr, /snapshot stale \(local 2026-07-01T00:00:00\+00:00 < remote 2026-09-01T00:00:00\+00:00\)/);
  assert.match(stderr, /refreshed snapshot \(fetchedAt=.*, 1 research items\)/);

  // Every corpus was crawled in id order, scoped to site 1, plus sets, media and property labels.
  const crawled = stub.requests.filter((r) => r.path === "/api/items" && r.params.get("sort_by") === "id");
  assert.deepEqual(crawled.map((r) => CORPUS_QUERIES.find((q) => { const [k, v] = q.split("="); return r.params.get(k) === v; })).sort(),
    [...CORPUS_QUERIES].sort());
  assert.ok(crawled.every((r) => r.params.get("site_id") === "1"), "every corpus crawl is scoped to site 1");
  for (const p of ["/api/properties", "/api/media", "/api/item_sets"]) assert.ok(stub.paths().includes(p), p);
  assert.ok(stub.requests.filter((r) => r.path === "/api/media" || r.path === "/api/item_sets").every((r) => r.params.get("site_id") === "1"),
    "media and item_sets reads are scoped to site 1");
  // The probe ran before and after the crawl, plus the startup probe.
  assert.equal(stub.requests.filter((r) => r.path === "/api/items" && r.params.get("sort_by") === "modified").length, 3);

  // The published generation is what was swapped in.
  assert.ok(await lib.readSnapshotPointer(cacheSnapshotDir), "an active generation pointer was written");
  const published = await lib.loadSnapshot(cacheSnapshotDir);
  assert.equal(published.manifest.maxModified, REMOTE_MODIFIED);
  assert.equal(published.manifest.siteId, 1);
  assert.equal(published.manifest.totalItemsOnInstance, 3);
  assert.equal(published.manifest.itemSetsSignature, JSON.stringify([1, SETS_MODIFIED]));
  assert.equal(published.manifest.apiBase, stub.api);
  assert.equal(published.data.research_items[0].title, "Refreshed Item");
  assert.equal(published.data.item_sets[0].title, "Refreshed Set");
});

test("item sets of another site (AMIRA_EXCLUDE_ITEM_SET_IDS) are crawled for the count but never kept", { timeout: 20_000 }, async (t) => {
  const stub = await startStub({ maxModified: REMOTE_MODIFIED, total: 3, extraSets: [{ "o:id": 8002, "o:title": "ICDL Bibliographic Database" }] });
  t.after(() => stub.close());
  const { stderr, cacheSnapshotDir } = await runChild(stub, { env: { AMIRA_EXCLUDE_ITEM_SET_IDS: "8002, 9999" } });
  const published = await lib.loadSnapshot(cacheSnapshotDir);
  assert.deepEqual(published.data.item_sets.map((s) => s.title), ["Refreshed Set"], stderr);
  assert.equal(published.manifest.counts.item_sets, 1);
  assert.match(stderr, /crawled item_sets: 1 \(1 excluded\)/);
});

test("a refreshed snapshot is swapped in with its indexes already built", { timeout: 20_000 }, async (t) => {
  const stub = await startStub({ maxModified: REMOTE_MODIFIED, total: 3 });
  t.after(stub.close);
  const { report, stderr } = await runChild(stub);
  assert.equal(report.swapped, true, stderr);
  // Built before the swap (src/warm.ts): no request on the new snapshot pays for it.
  assert.equal(report.warm, true);
});

// Nothing may keep the startup store alive once a refresh has replaced it (#46).
const GC_CHILD = `
const lib = await import(process.env.T_LIB);
let first = await lib.ensureStore();
const firstRef = new WeakRef(first);
first = null;
for (const deadline = Date.now() + 8000; Date.now() < deadline;) {
  const r = lib.refreshStatus();
  if (r.last_attempt && !r.in_flight) break;
  await new Promise((r) => setTimeout(r, 20));
}
const swapped = lib.currentStore() !== firstRef.deref();
for (let i = 0; i < 5 && firstRef.deref(); i++) { await new Promise((r) => setTimeout(r, 20)); globalThis.gc(); }
process.stdout.write(JSON.stringify({ swapped, firstCollected: firstRef.deref() === undefined }) + "\\n");
`;

test("the startup store is collected once a refresh has replaced it", { timeout: 20_000 }, async (t) => {
  const stub = await startStub({ maxModified: REMOTE_MODIFIED, total: 3 });
  t.after(stub.close);
  const { report, stderr } = await runChild(stub, { script: GC_CHILD, nodeArgs: ["--expose-gc"] });
  assert.equal(report.swapped, true, stderr);
  assert.equal(report.firstCollected, true, "the settled initial load must not retain the first store");
});

test("an unreachable vector release keeps the neighbours already served; AMIRA_SEMANTIC_RELEASE=off drops them", { timeout: 30_000 }, async (t) => {
  const stub = await startStub({ maxModified: REMOTE_MODIFIED, total: 3 });
  t.after(stub.close);
  const kept = await runChild(stub, { extra: { semantic: SEMANTIC } });
  assert.equal(kept.report.swapped, true, kept.stderr);
  assert.deepEqual([kept.report.before.semantic, kept.report.after.semantic], ["semantic-embeddings-v1-7", "semantic-embeddings-v1-7"]);
  assert.match(kept.stderr, /semantic neighbours skipped/);
  // Offline by construction: every GitHub request went to the stub.
  assert.ok(stub.paths().some((p) => p.startsWith("/github/api/repos/")), "the release listing was asked of the stub");
  const off = await runChild(stub, { extra: { semantic: SEMANTIC }, env: { AMIRA_SEMANTIC_RELEASE: "off" } });
  // Off is honoured from the first load, not only after a refresh: the stored neighbours are never served.
  assert.deepEqual([off.report.before.semantic, off.report.after.semantic], [undefined, undefined]);
});

test("a failing crawl keeps serving the old store and records error_class", { timeout: 20_000 }, async (t) => {
  const stub = await startStub({ maxModified: REMOTE_MODIFIED, total: 3, fail: "/api/media" });
  t.after(() => stub.close());
  const { report, stderr, cacheSnapshotDir } = await runChild(stub);

  assert.equal(report.swapped, false, "the loaded store is kept");
  assert.deepEqual(report.after, report.before);
  assert.equal(report.after.source, "bundled");
  assert.deepEqual(report.refresh, { last_attempt: report.refresh.last_attempt, last_success: null,
    error_class: "refresh_failed", in_flight: false, enabled: true });
  assert.match(report.refresh.last_attempt, ISO);
  assert.equal(report.counts.research_items, 4);
  assert.match(stderr, /live refresh skipped: HTTP 404/);
  assert.doesNotMatch(stderr, /refreshed snapshot/);
  assert.ok(stub.paths().includes("/api/media"), "the crawl reached the failing endpoint");
  assert.equal(await lib.readSnapshotPointer(cacheSnapshotDir), null, "nothing was published");
});

test("a fresh probe skips the crawl and still records a success", { timeout: 20_000 }, async (t) => {
  const stub = await startStub({ maxModified: FIXTURE_MAX_MODIFIED, total: 25 });
  t.after(() => stub.close());
  const { report } = await runChild(stub, { manifest: { itemSetsSignature: JSON.stringify([1, SETS_MODIFIED]) } });

  assert.equal(report.swapped, false);
  assert.equal(report.after.source, "bundled");
  assert.equal(report.refresh.error_class, null);
  assert.match(report.refresh.last_success, ISO);
  // Probe only: the items and item-set freshness requests and the site's URL, nothing else.
  assert.deepEqual(stub.paths(), ["/api/items", "/api/item_sets", "/api/sites/1"]);
  // No site URL published (DRE Site URLs absent): pages keep core's /s/<slug> form.
  assert.ok(report.amira_url.startsWith(`${stub.base}/s/amira/item/`), report.amira_url);
  assert.equal(report.dataset_url, `${stub.base}/s/amira`);
});

test("a site that moved is recrawled, and every page URL follows the address Omeka publishes", { timeout: 40_000 }, async (t) => {
  // Every freshness signal matches the bundled snapshot; only the site's public
  // base differs, so the refresh must recrawl to record the new one.
  const fresh = { itemSetsSignature: JSON.stringify([1, SETS_MODIFIED]) };
  for (const [published, base] of [
    ["{BASE}/amira", "{BASE}/amira"], // /s/ dropped: data.…/amira/item/5
    ["{BASE}/", "{BASE}"], // the root of the primary host: data.…/item/5
    ["https://wm2w.example/", "https://wm2w.example"], // a host of its own
  ]) {
    await t.test(published, async () => {
      const stub = await startStub({ maxModified: FIXTURE_MAX_MODIFIED, total: 25 });
      t.after(() => stub.close());
      stub.state.siteUrl = published.replace("{BASE}", stub.base);
      const expected = base.replace("{BASE}", stub.base);
      const { report, stderr, cacheSnapshotDir } = await runChild(stub, { manifest: fresh });
      assert.equal(report.swapped, true, `a moved site is stale:\n${stderr}`);
      assert.equal(report.before.siteUrl, undefined, "the bundled snapshot predates the module");
      assert.equal(report.after.siteUrl, expected, "recorded without a trailing slash");
      assert.equal((await lib.loadSnapshot(cacheSnapshotDir)).manifest.siteUrl, expected, "recorded in the snapshot's provenance");
      assert.equal(report.amira_url, `${expected}/item/7002`);
      assert.equal(report.dataset_url, expected);
      assert.ok(stderr.split(/\r?\n/).some((line) => line.endsWith(`site URL: ${expected}`)), stderr);
    });
  }
});

test("a site URL that is not an absolute http(s) URL fails the refresh; the old snapshot keeps serving", { timeout: 20_000 }, async (t) => {
  const stub = await startStub({ maxModified: REMOTE_MODIFIED, total: 3 });
  t.after(() => stub.close());
  stub.state.siteUrl = "/amira";
  const { report } = await runChild(stub);
  assert.equal(report.swapped, false);
  assert.equal(report.refresh.error_class, "refresh_failed");
  assert.ok(report.amira_url.startsWith(`${stub.base}/s/amira/item/`), report.amira_url);
});

test("an old snapshot is fully refreshed even when every probe signal matches", { timeout: 20_000 }, async (t) => {
  // fetchedAt three months back > AMIRA_FULL_REFRESH_HOURS (default 168 h).
  const stub = await startStub({ maxModified: FIXTURE_MAX_MODIFIED, total: 25 });
  t.after(() => stub.close());
  const { report } = await runChild(stub, {
    manifest: { itemSetsSignature: JSON.stringify([1, SETS_MODIFIED]), fetchedAt: "2026-07-05T00:00:00.000Z" },
  });
  assert.equal(report.swapped, true);
  assert.equal(report.after.source, "cache");
  assert.ok(stub.paths().includes("/api/properties"), "a full crawl ran");
});

test("isStale: an older snapshot schema is stale even when every signal matches", () => {
  const manifest = { ...buildFixture(SCHEMA).manifest, itemSetsSignature: "sig" };
  const probe = { maxModified: manifest.maxModified, totalItems: manifest.totalItemsOnInstance, itemSetsSignature: "sig" };
  assert.equal(lib.isStale(manifest, probe), false);
  assert.equal(lib.isStale({ ...manifest, schemaVersion: SCHEMA - 1 }, probe), true);
  assert.equal(lib.isStale({ ...manifest, itemSetsSignature: undefined }, probe), true, "a manifest without the set signature");
});

test("probeRemote reads both freshness signals from a real HTTP API", async (t) => {
  const stub = await startStub({ maxModified: REMOTE_MODIFIED, total: 42 });
  t.after(() => stub.close());
  assert.deepEqual(await lib.probeRemote(stub.api), {
    maxModified: REMOTE_MODIFIED, totalItems: 42, totalItemSets: 1, itemSetsSignature: JSON.stringify([1, SETS_MODIFIED]), siteUrl: null,
  });
  // Both freshness probes scope to the target site, not the whole instance.
  const itemProbes = () => stub.requests.filter((r) => r.path === "/api/items" && r.params.get("sort_by") === "modified");
  const setProbes = () => stub.requests.filter((r) => r.path === "/api/item_sets" && r.params.get("sort_by") === "modified");
  assert.deepEqual(itemProbes().map((r) => r.params.get("site_id")), ["1"]);
  assert.deepEqual(setProbes().map((r) => r.params.get("site_id")), ["1"]);
  await lib.probeRemote(stub.api, undefined, 7);
  assert.equal(itemProbes().at(-1).params.get("site_id"), "7");
  assert.equal(setProbes().at(-1).params.get("site_id"), "7");
  const failing = await startStub({ maxModified: REMOTE_MODIFIED, total: 42, fail: "/api/item_sets" });
  t.after(() => failing.close());
  await assert.rejects(lib.probeRemote(failing.api), /HTTP 404/);
});

test("stopping the server aborts an in-flight crawl (stdio entry, stdin closed)", { timeout: 20_000 }, async (t) => {
  const stub = await startStub({ maxModified: REMOTE_MODIFIED, total: 3, hang: "/api/properties" });
  t.after(() => stub.close());
  const dataDir = await writeFixture(stub);
  const child = spawn(process.execPath, [SERVER_STDIO], {
    windowsHide: true, stdio: ["pipe", "ignore", "pipe"], env: refreshEnv(stub, dataDir, tempDir("refresh-cache")),
  });
  let stderr = "";
  child.stderr.on("data", (c) => (stderr += c));
  const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
  t.after(() => { if (child.exitCode === null) child.kill("SIGKILL"); });

  const timeout = (ms, what) => new Promise((_, reject) => setTimeout(() => reject(new Error(`${what} after ${ms} ms:\n${stderr}`)), ms).unref());
  await Promise.race([stub.hung, timeout(8_000, "the crawl never reached /api/properties")]);
  assert.equal(child.exitCode, null, "the server is still running mid-crawl");

  child.stdin.end(); // the stdio entry's stopBackgroundRefresh() trigger
  const exit = await Promise.race([exited, timeout(5_000, "the server did not stop")]);
  assert.deepEqual(exit, { code: 0, signal: null });
  assert.equal(stub.aborted.length, 1, "the hanging crawl request was aborted by the client");
  assert.equal(stub.aborted[0].path, "/api/properties");
  assert.match(stderr, /live refresh skipped: .*abort/i);
  assert.doesNotMatch(stderr, /refreshed snapshot/);
});
