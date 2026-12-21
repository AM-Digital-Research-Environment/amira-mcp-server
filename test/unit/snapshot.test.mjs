// Snapshot-lifecycle invariants (the D9/D11 guarantees the 1.0 rewrite was
// built around): manifest-last validity, schema-version and count-mismatch
// rejection, atomic promotion, and the two-signal freshness comparison.
// All offline, against temp dirs, through the shipped server/lib.js.
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import fsDefault from "node:fs/promises";
import { buildFixture } from "../fixtures/fixture-data.mjs";
import { hermeticEnv, tempDir as registeredTempDir } from "../helpers/env.mjs";

hermeticEnv();
const {
  isStale,
  crawlSnapshot,
  loadSnapshot,
  SNAPSHOT_SCHEMA_VERSION,
  writeSnapshot,
  writeSnapshotAtomic,
  readSnapshotPointer,
  assertSnapshotSource,
  snapshotCacheDir,
  fetchJSON,
  readFingerprints,
  readManifest,
  snapshotFingerprints,
  storedScore,
} = await import("../../server/lib.js");

async function tempDir() {
  return registeredTempDir("snap");
}

test("write → load roundtrip preserves data and manifest", async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const out = buildFixture(SNAPSHOT_SCHEMA_VERSION);
  await writeSnapshot(dir, out);
  const loaded = await loadSnapshot(dir);
  assert.equal(loaded.manifest.schemaVersion, SNAPSHOT_SCHEMA_VERSION);
  assert.equal(loaded.data.research_items.length, out.data.research_items.length);
  assert.equal(loaded.data.journals.length, out.data.journals.length);
  assert.equal(loaded.data.publications[0].fulltext, out.data.publications[0].fulltext);
});

test("snapshots reject missing counts and duplicate identifiers", async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const out = buildFixture(SNAPSHOT_SCHEMA_VERSION);
  delete out.manifest.counts.persons;
  await writeSnapshot(dir, out);
  await assert.rejects(loadSnapshot(dir), /persons/);
  const duplicate = buildFixture(SNAPSHOT_SCHEMA_VERSION);
  duplicate.data.persons[1].o_id = duplicate.data.persons[0].o_id;
  await writeSnapshot(dir, duplicate);
  await assert.rejects(loadSnapshot(dir), /duplicate Omeka ids/);
});

const originalFetch = new WeakMap();

/**
 * Replace globalThis.fetch for the rest of test `t`, restoring the original
 * when it ends. Not t.mock.method: on Node 22.0.0 (the declared floor) `fetch`
 * is an accessor on globalThis, which mock.method refuses ("must be a
 * method"). Later calls in the same test swap the implementation again; the
 * original is captured once, so the restore never lands on an earlier mock.
 */
function mockFetch(t, impl) {
  if (!originalFetch.has(t)) {
    originalFetch.set(t, Object.getOwnPropertyDescriptor(globalThis, "fetch"));
    t.after(() => {
      const descriptor = originalFetch.get(t);
      if (descriptor) Object.defineProperty(globalThis, "fetch", descriptor);
      else delete globalThis.fetch;
    });
  }
  Object.defineProperty(globalThis, "fetch", { value: impl, writable: true, configurable: true, enumerable: true });
}

function mockCrawl(t, { changes = false, duplicates = false, missingTotal = false } = {}) {
  let probes = 0;
  const requests = [];
  mockFetch(t, async (url) => {
    const u = new URL(url);
    requests.push(u);
    // The site itself: DRE Site URLs not installed, so no public base URL.
    if (u.pathname.endsWith("/sites/1")) return new Response(JSON.stringify({ "o:id": 1, "o:slug": "amira" }));
    const isProbe = u.searchParams.get("sort_by") === "modified" && u.pathname.endsWith("/items");
    if (isProbe) probes++;
    const date = changes && probes > 1 ? "2026-09-10T00:00:00+00:00" : "2026-09-09T00:00:00+00:00";
    const body = isProbe ? [{ "o:id": 999, "o:modified": { "@value": date } }]
      : duplicates && u.searchParams.get("resource_template_id") === "4" ? [{ "o:id": 1 }, { "o:id": 1 }] : [];
    return new Response(JSON.stringify(body), { headers: missingTotal ? {} : {
      "omeka-s-total-results": String(isProbe ? 999 : body.length),
    } });
  });
  return requests;
}

test("freshness signature includes authorities outside the selected corpora", async (t) => {
  const requests = mockCrawl(t);
  const out = await crawlSnapshot("https://example.test/api");
  assert.equal(out.manifest.maxModified, "2026-09-09T00:00:00+00:00");
  assert.equal(out.manifest.siteId, 1);
  assert.equal(isStale(out.manifest, { maxModified: out.manifest.maxModified, totalItems: 999 }), false);
  const itemRequests = requests.filter((u) => u.pathname.endsWith("/items"));
  assert.ok(itemRequests.every((u) => u.searchParams.get("site_id") === "1"), "every /items request carries site_id");
  assert.ok(requests.filter((u) => u.pathname.endsWith("/item_sets") || u.pathname.endsWith("/media"))
    .every((u) => u.searchParams.get("site_id") === "1"), "every /item_sets and /media request carries site_id");
  assert.ok(requests.filter((u) => u.searchParams.has("page") && u.pathname.endsWith("items"))
    .every((u) => u.searchParams.get("sort_by") === "id" && u.searchParams.get("sort_order") === "asc"));
  assert.ok(requests.some((u) => u.searchParams.get("item_set_id") === "29918" && !u.searchParams.has("resource_template_id")));
});

test("a changing upstream, duplicate pages or missing totals never become a snapshot", async (t) => {
  for (const [opts, message] of [
    [{ changes: true }, /changed during the crawl/],
    [{ duplicates: true }, /duplicate item ids/],
    [{ missingTotal: true }, /invalid item list or total-results/],
  ]) {
    await t.test(JSON.stringify(opts), async (sub) => {
      mockCrawl(sub, opts);
      await assert.rejects(crawlSnapshot("https://example.test/api"), message);
    });
  }
});

test("snapshot schemas outside the supported range are rejected; v4 still loads", async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const version of [3, SNAPSHOT_SCHEMA_VERSION + 1]) {
    await writeSnapshot(dir, buildFixture(version));
    await assert.rejects(loadSnapshot(dir), /schema v/);
  }
  // A v4 snapshot (no subjects corpus) keeps serving until the refresh replaces it.
  const v4 = buildFixture(4);
  delete v4.data.subjects;
  delete v4.manifest.counts.subjects;
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  for (const [corpus, rows] of Object.entries(v4.data)) await fs.writeFile(`${dir}/${corpus}.json`, JSON.stringify(rows));
  await fs.writeFile(`${dir}/manifest.json`, JSON.stringify(v4.manifest));
  const loaded = await loadSnapshot(dir);
  assert.equal(loaded.manifest.schemaVersion, 4);
  assert.deepEqual(loaded.data.subjects, []);
});

test("a corpus/manifest count mismatch is rejected (torn-write guard)", async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const out = buildFixture(SNAPSHOT_SCHEMA_VERSION);
  await writeSnapshot(dir, out);
  const tampered = [...out.data.persons, { o_id: 999, name: "Extra, Person", affiliations: [] }];
  await fs.writeFile(path.join(dir, "persons.json"), JSON.stringify(tampered));
  await assert.rejects(loadSnapshot(dir), /persons/);
});

test("a dir without manifest.json is not loadable (manifest written last)", async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await writeSnapshot(dir, buildFixture(SNAPSHOT_SCHEMA_VERSION));
  await fs.rm(path.join(dir, "manifest.json"));
  await assert.rejects(loadSnapshot(dir));
});

test("writeSnapshotAtomic promotes cleanly and leaves no staging dir", async (t) => {
  const parent = await tempDir();
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const dest = path.join(parent, "current");
  await writeSnapshotAtomic(dest, buildFixture(SNAPSHOT_SCHEMA_VERSION));
  const first = await loadSnapshot(dest);
  assert.equal(first.manifest.schemaVersion, SNAPSHOT_SCHEMA_VERSION);

  // A second promote replaces the first without leaving staging behind.
  const next = buildFixture(SNAPSHOT_SCHEMA_VERSION);
  next.manifest.fetchedAt = "2026-07-06T00:00:00.000Z";
  await writeSnapshotAtomic(dest, next);
  const second = await loadSnapshot(dest);
  assert.equal(second.manifest.fetchedAt, "2026-07-06T00:00:00.000Z");
  const leftovers = (await fs.readdir(parent)).filter((n) => n.startsWith(".staging-"));
  assert.deepEqual(leftovers, []);
});

test("writeSnapshotAtomic returns what it verified, and null when a newer generation won", async (t) => {
  const parent = await tempDir();
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const dest = path.join(parent, "current");
  const newer = buildFixture(SNAPSHOT_SCHEMA_VERSION);
  newer.manifest.fetchedAt = "2026-08-01T00:00:00.000Z";
  const written = await writeSnapshotAtomic(dest, newer);
  // The read-back copy, so the live refresh can serve it without a second parse.
  assert.equal(written.manifest.fetchedAt, "2026-08-01T00:00:00.000Z");
  assert.equal(written.data.research_items.length, newer.data.research_items.length);
  const older = buildFixture(SNAPSHOT_SCHEMA_VERSION);
  older.manifest.fetchedAt = "2026-07-01T00:00:00.000Z";
  assert.equal(await writeSnapshotAtomic(dest, older), null, "an older crawl finishing last publishes nothing");
  assert.equal((await loadSnapshot(dest)).manifest.fetchedAt, "2026-08-01T00:00:00.000Z");
});

test("isStale: only a newer remote signal (either of the D11 pair) triggers", () => {
  const local = buildFixture(SNAPSHOT_SCHEMA_VERSION).manifest;
  assert.equal(isStale(local, { maxModified: local.maxModified, totalItems: local.totalItemsOnInstance }), false);
  assert.equal(isStale(local, { maxModified: "2026-07-04T00:00:00+00:00", totalItems: local.totalItemsOnInstance }), true, "newer o:modified");
  assert.equal(isStale(local, { maxModified: local.maxModified, totalItems: local.totalItemsOnInstance + 1 }), true, "changed totals (covers deletions)");
  assert.equal(isStale(local, { maxModified: "2026-06-01T00:00:00+00:00", totalItems: local.totalItemsOnInstance }), false, "older remote never refreshes");
  assert.equal(isStale({ ...local, maxModified: null }, { maxModified: "2026-01-01T00:00:00+00:00", totalItems: local.totalItemsOnInstance }), true, "local without signal defers to remote");
});

test("snapshot provenance isolates overlapping IDs across instances and sites", () => {
  const manifest = buildFixture(SNAPSHOT_SCHEMA_VERSION).manifest;
  assert.doesNotThrow(() => assertSnapshotSource(manifest, `${manifest.apiBase}/`));
  assert.doesNotThrow(() => assertSnapshotSource(manifest, manifest.apiBase, "public", 1), "manifests without siteId default to site 1");
  assert.throws(() => assertSnapshotSource(manifest, "https://another.example/api"), /different Omeka instance/);
  assert.throws(() => assertSnapshotSource(manifest, manifest.apiBase, "public", 3), /crawled for site 1.*site 3/);
  assert.throws(() => assertSnapshotSource({ ...manifest, siteId: 3 }, manifest.apiBase, "public", 1), /crawled for site 3.*site 1/);
  assert.doesNotThrow(() => assertSnapshotSource({ ...manifest, siteId: 3 }, manifest.apiBase, "public", 3));
  assert.notEqual(snapshotCacheDir("cache", manifest.apiBase), snapshotCacheDir("cache", "https://another.example/api"));
  assert.notEqual(snapshotCacheDir("cache", "https://example.test/a/api"), snapshotCacheDir("cache", "https://example.test/b/api"));
  assert.equal(snapshotCacheDir("cache", manifest.apiBase), snapshotCacheDir("cache", manifest.apiBase, "public", 1));
  assert.notEqual(snapshotCacheDir("cache", manifest.apiBase, "public", 1), snapshotCacheDir("cache", manifest.apiBase, "public", 3));
  assert.notEqual(snapshotCacheDir("cache", manifest.apiBase, "curator", 1), snapshotCacheDir("cache", manifest.apiBase, "curator", 3));
});

test("failed promotion leaves the prior generation readable, and concurrent writers serialize", async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const old = buildFixture(SNAPSHOT_SCHEMA_VERSION);
  await writeSnapshotAtomic(dir, old);
  const pointer = await readSnapshotPointer(dir);
  const next = structuredClone(old);
  next.manifest.fetchedAt = "2026-10-02T00:00:00Z";
  const rename = fsDefault.rename;
  const mock = t.mock.method(fsDefault, "rename", async (from, to) => {
    if (path.basename(to) === "active.json") throw new Error("injected publication failure");
    return rename(from, to);
  });
  await assert.rejects(writeSnapshotAtomic(dir, next), /injected publication failure/);
  mock.mock.restore();
  assert.deepEqual(await readSnapshotPointer(dir), pointer);
  assert.equal((await loadSnapshot(dir)).manifest.fetchedAt, old.manifest.fetchedAt);
  const other = structuredClone(next);
  other.manifest.fetchedAt = "2026-10-03T00:00:00Z";
  other.data.persons[0].name = "Changed";
  await Promise.all([writeSnapshotAtomic(dir, next), writeSnapshotAtomic(dir, other)]);
  const loaded = await loadSnapshot(dir);
  assert.ok([next.manifest.fetchedAt, other.manifest.fetchedAt].includes(loaded.manifest.fetchedAt));
  assert.equal(loaded.data.persons[0].name, loaded.manifest.fetchedAt === other.manifest.fetchedAt ? "Changed" : old.data.persons[0].name);
  assert.ok((await readSnapshotPointer(dir)).previous.length <= 2);
  assert.equal((await fs.readdir(dir)).includes("writer.lock"), false);
  await writeSnapshotAtomic(dir, old);
  assert.equal((await loadSnapshot(dir)).manifest.fetchedAt, other.manifest.fetchedAt, "late older crawl cannot roll back the active snapshot");
});

const generationsOf = async (dir) => (await fs.readdir(path.join(dir, "generations"))).sort();

test("a failed or aborted write leaves no generation and no lock behind (#48)", async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const old = buildFixture(SNAPSHOT_SCHEMA_VERSION);
  await writeSnapshotAtomic(dir, old);
  const before = await generationsOf(dir);
  const next = structuredClone(old);
  next.manifest.fetchedAt = "2026-10-02T00:00:00Z";
  const rename = fsDefault.rename;
  const mock = t.mock.method(fsDefault, "rename", async (from, to) => {
    if (path.basename(to) === "active.json") throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    return rename(from, to);
  });
  await assert.rejects(writeSnapshotAtomic(dir, next), /ENOSPC/);
  mock.mock.restore();
  assert.deepEqual(await generationsOf(dir), before, "the unpublished generation was removed");
  assert.equal((await fs.readdir(dir)).includes("writer.lock"), false);
  // Aborted before the pointer moves: the same.
  const controller = new AbortController();
  const sync = fsDefault.open;
  const abortMock = t.mock.method(fsDefault, "open", async (file, ...rest) => {
    if (path.basename(String(file)).startsWith("active-")) controller.abort(new Error("aborted mid-write"));
    return sync(file, ...rest);
  });
  await assert.rejects(writeSnapshotAtomic(dir, next, controller.signal), /aborted mid-write/);
  abortMock.mock.restore();
  assert.deepEqual(await generationsOf(dir), before);
  assert.equal((await fs.readdir(dir)).includes("writer.lock"), false);
});

test("a corrupt generation pointer is replaced by the next write; non-string entries are invalid (#48)", async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "active.json"), "{not json");
  const out = buildFixture(SNAPSHOT_SCHEMA_VERSION);
  await writeSnapshotAtomic(dir, out);
  assert.equal((await loadSnapshot(dir)).manifest.fetchedAt, out.manifest.fetchedAt);
  for (const bad of [{ previous: [] }, { current: "a", previous: [null] }, { current: "a", previous: [undefined, 1] }, null]) {
    await fs.writeFile(path.join(dir, "active.json"), JSON.stringify(bad));
    await assert.rejects(readSnapshotPointer(dir), /Invalid snapshot generation pointer/, JSON.stringify(bad));
  }
});

test("an unreadable full-text map costs the map, not the snapshot, unless the read is strict (#48)", async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await writeSnapshot(dir, buildFixture(SNAPSHOT_SCHEMA_VERSION));
  const manifestPath = path.join(dir, "manifest.json");
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  await fs.writeFile(manifestPath, JSON.stringify({ ...manifest, fulltextMaps: { tag: "v1.0.0", articles: 3 } }));
  await fs.writeFile(path.join(dir, "fulltext_maps.json"), "{torn");
  const loaded = await loadSnapshot(dir);
  assert.equal(loaded.fulltext, null);
  assert.equal(loaded.manifest.fulltextMaps, undefined, "the manifest no longer claims the map");
  assert.equal(loaded.data.persons.length, manifest.counts.persons);
  await assert.rejects(loadSnapshot(dir, { strict: true }), /fulltext_maps\.json/);
});

test("stored neighbour scores are clamped to the range the reader accepts (#48)", () => {
  assert.equal(storedScore(1.00004), 10_000);
  assert.equal(storedScore(-1.0003), -10_000);
  assert.equal(storedScore(0.93014), 9301);
});

test("refresh retries transient errors, rejects permanent errors and accepts cancellation", async (t) => {
  let requests = 0;
  mockFetch(t, async () => { requests++; return new Response("{}", { status: 404 }); });
  await assert.rejects(fetchJSON("https://example.test/api"), /HTTP 404/);
  assert.equal(requests, 1);
  mockFetch(t, async () => { requests++; return requests === 2
    ? new Response("{}", { status: 429, headers: { "retry-after": "0" } }) : new Response("[]"); });
  assert.deepEqual((await fetchJSON("https://example.test/api")).body, []);
  const ctrl = new AbortController();
  mockFetch(t, async () => { ctrl.abort(); throw new TypeError("network failed"); });
  await assert.rejects(fetchJSON("https://example.test/api", ctrl.signal), /abort/i);
  assert.equal(isStale(buildFixture(SNAPSHOT_SCHEMA_VERSION).manifest,
    { maxModified: null, totalItems: 25, itemSetsSignature: "changed" }), true);
});

test("each snapshot carries per-record fingerprints; one written before them falls back to its data", async (t) => {
  const parent = await tempDir();
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const dest = path.join(parent, "current");
  const fx = buildFixture(SNAPSHOT_SCHEMA_VERSION);
  await writeSnapshotAtomic(dest, fx);
  const written = await readFingerprints(dest);
  // What get_snapshot_changes diffs: the stored file equals what the data gives.
  assert.deepEqual(written, snapshotFingerprints((await loadSnapshot(dest)).data));
  const [hash, title] = written.persons[String(fx.data.persons[0].o_id)];
  assert.equal(title, fx.data.persons[0].name);
  assert.match(hash, /^[\w-]{16}$/);
  assert.equal((await readManifest(dest)).fetchedAt, fx.manifest.fetchedAt);
  const changed = structuredClone(fx.data);
  changed.persons[0].name = "Renamed";
  assert.notEqual(snapshotFingerprints(changed).persons[String(fx.data.persons[0].o_id)][0], hash);
  const flat = path.join(parent, "flat");
  await writeSnapshot(flat, fx);
  await fs.rm(path.join(flat, "fingerprints.json"));
  assert.equal(await readFingerprints(flat), null);
});

test("a crawl that missed the GitHub enrichments carries the previous ones, as fetch-data and the refresh both do (#52)", async () => {
  const { carryEnrichments, FULLTEXT_SOURCE } = await import("../../server/lib.js");
  const fulltext = { source: { tag: FULLTEXT_SOURCE.tag } };
  const semantic = { source: { tag: "semantic-embeddings-v1-7" } };
  const out = { fulltext: null, semantic: null };
  assert.deepEqual(carryEnrichments(out, { fulltext, semantic }, "latest"),
    [`full-text map ${FULLTEXT_SOURCE.tag}`, "semantic neighbours semantic-embeddings-v1-7"]);
  assert.deepEqual([out.fulltext, out.semantic], [fulltext, semantic]);
  // An older pin of the map, a switched-off or differently pinned vector setting: nothing carried.
  const none = { fulltext: null, semantic: null };
  assert.deepEqual(carryEnrichments(none, { fulltext: { source: { tag: "v0.0.1" } }, semantic }, "off"), []);
  assert.deepEqual(carryEnrichments(none, { semantic }, "semantic-embeddings-v1-9"), []);
  // What the crawl fetched itself is kept.
  const fresh = { fulltext: { source: { tag: "new" } }, semantic: { source: { tag: "new" } } };
  assert.deepEqual(carryEnrichments(fresh, { fulltext, semantic }, "latest"), []);
  assert.equal(fresh.fulltext.source.tag, "new");
  assert.deepEqual(carryEnrichments({ fulltext: null, semantic: null }, null, "latest"), []);
});
