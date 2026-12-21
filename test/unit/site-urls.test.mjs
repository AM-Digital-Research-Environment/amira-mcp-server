// Where the AMIRA site's pages live (src/urls.ts). With DRE Site URLs a site may
// drop `/s/` (`<host>/amira/item/5`), sit at the root of a host (`<host>/item/5`)
// or have a host of its own; the module publishes the base on
// `/api/sites/<id>` as `o-module-dre-site-urls:url`. The crawl records it in
// the snapshot manifest, every `amira_url` is built from the served snapshot's
// value, and without it pages keep core's `<AMIRA_SITE_BASE>/s/<slug>`.
//
// Run in curator mode against the Omeka stub, fetched over an internal base,
// so the same file checks the curator rewrite of every page form and that the
// published URL goes through the internal-host rewrite like every other URL.
// The refresh scenarios (a moved site is recrawled) are in refresh.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { hermeticEnv, tempDir } from "../helpers/env.mjs";
import { connectInMemory } from "../helpers/mcp.mjs";
import { IDS, KEY, STUB_BASE, startOmekaStub } from "../helpers/omeka-stub.mjs";

hermeticEnv();
const secrets = tempDir("site-urls");
const keyFile = path.join(secrets, "omeka.key");
writeFileSync(keyFile, `key_identity=${KEY.identity}\nkey_credential=${KEY.credential}\n`);
const tokensFile = path.join(secrets, "tokens");
writeFileSync(tokensFile, `dana ${createHash("sha256").update("amira_cur_dana-test-token-0123456789abcdefghijklmn").digest("hex")}\n`);

// The stub publishes the base on its own (internal) host, as Omeka would when asked over AMIRA_API_BASE.
const stub = await startOmekaStub({ siteUrl: `${STUB_BASE}/amira/` });
test.after(() => stub.close());

const SITE = "https://amira.example";
Object.assign(process.env, {
  AMIRA_ACCESS: "curator", AMIRA_SITE_BASE: SITE, AMIRA_API_BASE: stub.api, AMIRA_OMEKA_KEY_FILE: keyFile,
  AMIRA_MCP_TOKENS_FILE: tokensFile, AMIRA_ENRICHMENT_BASE: `${stub.base}/github`, AMIRA_SEMANTIC_RELEASE: "off",
});
const originalError = console.error;
console.error = () => {};
test.after(() => { console.error = originalError; });

const lib = await import("../../server/lib.js");
await lib.refreshNow();
const conn = await connectInMemory(lib);
test.after(() => conn.close());
const { call } = conn;
const store = () => lib.currentStore();

const PRIV = IDS.privateItem;
const ADMIN = `${SITE}/admin/item/${PRIV}`;

/** The served snapshot's records under another manifest `siteUrl` (undefined: none recorded). */
function variant(siteUrl) {
  const s = store();
  const data = { research_items: s.items, projects: s.projects, persons: s.persons, organisations: s.organisations, locations: s.locations,
    research_sections: s.sections, publications: s.publications, journals: s.journals, podcasts: s.podcasts, videos: s.videos,
    playlists: s.playlists, languages: s.languageIndex.all, item_sets: s.itemSets, subjects: s.subjects, chronicles: s.chronicles };
  const { siteUrl: _drop, ...manifest } = s.manifest;
  return new lib.DataStore("cache", data, siteUrl === undefined ? manifest : { ...manifest, siteUrl });
}

test("the crawl records the site URL Omeka publishes, on the public host and without a trailing slash", () => {
  assert.ok(stub.requests.some((r) => r.startsWith("/api/sites/1?") || r === "/api/sites/1"), "the site was asked for");
  assert.equal(store().manifest.siteUrl, `${SITE}/amira`, "the internal host became the public one");
});

test("page URLs follow the recorded base; admin, IIIF and API URLs stay on AMIRA_SITE_BASE", async () => {
  const item = await call("get_research_item", { id: IDS.publicItem });
  assert.equal(item.amira_url, `${SITE}/amira/item/${IDS.publicItem}`);
  if (item.iiif_manifest) assert.ok(item.iiif_manifest.startsWith(`${SITE}/iiif/3/`), item.iiif_manifest);
  const priv = await call("get_research_item", { id: PRIV });
  assert.equal(priv.amira_url, undefined);
  assert.equal(priv.admin_url, ADMIN);
  const dataset = JSON.parse((await conn.client.readResource({ uri: "amira://dataset" })).contents[0].text);
  assert.equal(dataset.url, `${SITE}/amira`);
  assert.ok(dataset.distribution.every((d) => d.contentUrl.startsWith(`${SITE}/api`)), "the API stays on the primary host");
  assert.equal(lib.withStore(store(), () => lib.itemSetUrl(IDS.publicSet)), `${SITE}/amira/item-set/${IDS.publicSet}`);
});

test("the curator rewrite recognises a private record under the new base, core's /s/ form and either scheme", () => {
  for (const url of [`${SITE}/amira/item/${PRIV}`, `http://amira.example/amira/item/${PRIV}`, `${SITE}/s/amira/item/${PRIV}`]) {
    assert.equal(lib.curatorText(`See ${url}.`, store()), `See ${ADMIN}.`, url);
    const row = lib.curatorValue({ amira_url: url }, store(), { detail: false });
    assert.equal(row.visibility, "private", url);
    assert.equal(row.admin_url, ADMIN, url);
  }
  assert.equal(lib.curatorText(`${SITE}/amira/item-set/${IDS.privateSet}`, store()), `${SITE}/admin/item-set/${IDS.privateSet}`);
  assert.equal(lib.curatorText(`${SITE}/amira/media/${IDS.privateMedia}`, store()), `${SITE}/admin/media/${IDS.privateMedia}`);
  // A public record's page is left alone; so is a path that is not this site's.
  const pub = `${SITE}/amira/item/${IDS.publicItem}`;
  assert.equal(lib.curatorText(pub, store()), pub);
  assert.equal(lib.curatorValue({ amira_url: pub }, store(), { detail: false }).visibility, "public");
  for (const other of [`${SITE}/amira-old/item/${PRIV}`, `${SITE}/item/${PRIV}`]) assert.equal(lib.curatorText(other, store()), other);
});

test("a site at the root of a host, or on a host of its own, gets pages at <base>/item/<id>", () => {
  const root = variant(`${SITE}/`);
  assert.equal(lib.withStore(root, () => lib.itemUrl(5)), `${SITE}/item/5`);
  assert.equal(lib.withStore(root, () => lib.itemSetUrl(5)), `${SITE}/item-set/5`);
  assert.equal(lib.withStore(root, () => lib.siteUrl()), SITE);
  for (const url of [`${SITE}/item/${PRIV}`, `http://amira.example/item/${PRIV}`, `${SITE}/s/amira/item/${PRIV}`]) {
    assert.equal(lib.curatorText(url, root), ADMIN, url);
  }
  // The admin page is not mistaken for a site page at the root.
  assert.equal(lib.curatorText(ADMIN, root), ADMIN);

  const own = variant("https://wm2w.example/");
  assert.equal(lib.withStore(own, () => lib.itemUrl(5)), "https://wm2w.example/item/5");
  for (const url of [`https://wm2w.example/item/${PRIV}`, `http://wm2w.example/item/${PRIV}`, `${SITE}/s/amira/item/${PRIV}`]) {
    assert.equal(lib.curatorText(`(${url})`, own), `(${ADMIN})`, url);
    assert.equal(lib.curatorValue({ amira_url: url }, own, { detail: false }).admin_url, ADMIN, url);
  }
  // The primary host's root is not that site's page.
  assert.equal(lib.curatorText(`${SITE}/item/${PRIV}`, own), `${SITE}/item/${PRIV}`);
});

test("without a recorded site URL (DRE Site URLs absent, or a value that is not a URL) pages keep core's /s/<slug>", () => {
  for (const siteUrl of [undefined, "not a url", "/amira"]) {
    const s = variant(siteUrl);
    assert.equal(lib.withStore(s, () => lib.itemUrl(5)), `${SITE}/s/amira/item/5`, String(siteUrl));
    assert.equal(lib.curatorText(`${SITE}/s/amira/item/${PRIV}`, s), ADMIN, String(siteUrl));
  }
  assert.equal(lib.FALLBACK_SITE_URL, `${SITE}/s/amira`);
  assert.equal(lib.siteUrlOf(undefined), `${SITE}/s/amira`);
});

test("normalizeSiteUrl keeps an absolute http(s) base only, in one spelling", () => {
  assert.equal(lib.normalizeSiteUrl("https://Data.Example:443/amira/"), "https://data.example/amira");
  assert.equal(lib.normalizeSiteUrl("https://wm2w.example/"), "https://wm2w.example");
  assert.equal(lib.normalizeSiteUrl("http://data.example:8080/s/amira"), "http://data.example:8080/s/amira");
  for (const bad of ["/amira", "amira", "ftp://data.example/amira", "https://u:p@data.example/", "https://data.example/amira?x=1",
    "https://data.example/amira#top", "", 42, null, undefined]) {
    assert.equal(lib.normalizeSiteUrl(bad), null, String(bad));
  }
});

test("fetchSiteUrl: the published base, null when the field or the site is absent, an error for a bad value", async () => {
  assert.equal(await lib.fetchSiteUrl(stub.api), `${SITE}/amira`);
  assert.equal(await lib.fetchSiteUrl(stub.api, undefined, 9), null, "a site the request cannot see (404)");
  const published = stub.state.siteUrl;
  try {
    stub.state.siteUrl = undefined;
    assert.equal(await lib.fetchSiteUrl(stub.api), null, "DRE Site URLs not installed");
    stub.state.siteUrl = "amira";
    await assert.rejects(lib.fetchSiteUrl(stub.api), /invalid o-module-dre-site-urls:url/);
  } finally {
    stub.state.siteUrl = published;
  }
});

test("isStale: a site URL that differs from the snapshot's recrawls; an equal or unknown one does not", () => {
  const local = { ...store().manifest };
  const probe = { maxModified: local.maxModified, totalItems: local.totalItemsOnInstance, itemSetsSignature: local.itemSetsSignature };
  assert.equal(lib.isStale(local, { ...probe, siteUrl: `${SITE}/amira` }), false);
  assert.equal(lib.isStale(local, probe), false, "a probe built without the site URL");
  assert.equal(lib.isStale(local, { ...probe, siteUrl: SITE }), true, "moved to the root");
  assert.equal(lib.isStale(local, { ...probe, siteUrl: null }), true, "the module was removed");
  const { siteUrl: _drop, ...older } = local;
  assert.equal(lib.isStale(older, { ...probe, siteUrl: null }), false, "no module then, none now");
  assert.equal(lib.isStale(older, { ...probe, siteUrl: `${SITE}/amira` }), true, "the module was installed");
});
