// Config resolution (src/config.ts) under MCPB template placeholders.
//
// manifest.json wires settings through `"AMIRA_SITE_BASE": "${user_config.site_base}"`.
// When an optional setting has no value the MCPB runtime passes that
// placeholder through VERBATIM rather than dropping the variable, so the
// process really receives the literal string. Taking it as a site base made
// every citation `${user_config.site_base}/s/amira/item/<id>` — reported in the
// wild against v1.7.0, which is why this is tested rather than assumed.
//
// node --test gives this file its own process, so the environment can be set
// before config reads it at module load.
import test from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import { buildFixture } from "../fixtures/fixture-data.mjs";
import { hermeticEnv } from "../helpers/env.mjs";
import { connectInMemory } from "../helpers/mcp.mjs";

// hermeticEnv() already sets AMIRA_DATA_DIR / AMIRA_CACHE_DIR / AMIRA_LIVE_REFRESH
// to real values; they are re-asserted below so the intent stays explicit.
const { dataDir: fixtureDir, cacheDir } = hermeticEnv({ dataDir: true });

// The placeholders that actually caused the reported bug — the ones that feed
// citations. AMIRA_CACHE_DIR and AMIRA_LIVE_REFRESH are deliberately REAL
// values here: leaving them as placeholders resolves them to their defaults,
// which is correct behaviour but means booting a server would crawl the live
// API and write a real snapshot into ~/.amira-mcp/cache — where it outranks
// every other test file's fixture (that is exactly how the v1.7.1 release run
// failed). Unit tests stay offline and write nothing outside their temp dirs;
// the fallback behaviour itself is asserted from the resolved config below.
process.env.AMIRA_SITE_BASE = "${user_config.site_base}";
process.env.AMIRA_SITE_SLUG = "${user_config.site_slug}";
process.env.AMIRA_DATA_DIR = fixtureDir; // a REAL value must still win
process.env.AMIRA_CACHE_DIR = cacheDir;
process.env.AMIRA_LIVE_REFRESH = "0";
process.env.AMIRA_ALLOWED_ORIGINS = "https://chatgpt.com, claude.ai:443, *, not a url";

const lib = await import("../../server/lib.js");

await lib.writeSnapshot(fixtureDir, buildFixture(lib.SNAPSHOT_SCHEMA_VERSION));

const conn = await connectInMemory(lib, {}, { name: "config-unit" });
const { call } = conn;

test.after(() => conn.close());

test("unsubstituted MCPB placeholders never leak into citations", async () => {
  const overview = await call("get_collection_overview");
  assert.equal(overview.site_url, "https://data.africamultiple.uni-bayreuth.de");

  // The citation URL is the one that matters — it is the whole point of the
  // server, and it was broken on every record, not just in the overview.
  const items = await call("search_research_items", { limit: 1 });
  const url = items.results[0].amira_url;
  assert.ok(url.startsWith("https://data.africamultiple.uni-bayreuth.de/s/amira/item/"), url);

  // Nothing anywhere in a response may contain a template placeholder.
  for (const [tool, args] of [
    ["get_collection_overview", {}],
    ["search_research_items", { limit: 3 }],
    ["search_publications", { limit: 3 }],
    ["list_subjects", { limit: 3 }],
    ["list_locations", { limit: 3 }],
    ["get_research_item", { id: 500 }],
  ]) {
    const body = JSON.stringify(await call(tool, args));
    assert.ok(!body.includes("${"), `${tool} leaked a placeholder: ${body.slice(0, 200)}`);
  }
});

test("a real value still overrides, and the placeholder guard is narrow", () => {
  // Assert on the RESOLVED config rather than on record counts: the counts would
  // also depend on whether a real snapshot happens to sit in the default cache,
  // which is not what this test is about.
  assert.equal(lib.config.bundledDataDir, path.resolve(fixtureDir), "a genuine AMIRA_DATA_DIR wins");
  assert.equal(lib.config.cacheDir, path.resolve(cacheDir), "a genuine AMIRA_CACHE_DIR wins");
  assert.equal(lib.config.liveRefresh, false, "a genuine AMIRA_LIVE_REFRESH wins");
  assert.deepEqual(
    lib.config.allowedOriginHostnames,
    ["localhost", "127.0.0.1", "[::1]", "chatgpt.com", "claude.ai"],
    "origin URLs and hostnames normalize while unsafe entries fail closed",
  );
  assert.equal(lib.config.siteSlug, "amira", "a placeholder AMIRA_SITE_SLUG falls back to the default");
  assert.ok(!lib.config.cacheDir.includes("${"), "no placeholder became a directory name");
  assert.ok(!lib.config.siteBase.includes("${"), "no placeholder became the site base");

  // Only a whole-string ${...} is ignored; a URL that merely contains braces is
  // still a real setting.
  assert.equal(lib.isTemplatePlaceholder("${user_config.site_base}"), true);
  assert.equal(lib.isTemplatePlaceholder("${anything}"), true);
  assert.equal(lib.isTemplatePlaceholder("https://example.org/${x}"), false);
  assert.equal(lib.isTemplatePlaceholder("https://data.africamultiple.uni-bayreuth.de"), false);
  assert.equal(lib.isTemplatePlaceholder(""), true);
  assert.equal(lib.isTemplatePlaceholder(undefined), true);

  assert.deepEqual(lib.parseAllowedOriginHostnames(undefined), ["localhost", "127.0.0.1", "[::1]"]);
  // A wildcard is refused in every spelling, not only the bare `*` (#55).
  assert.deepEqual(lib.parseAllowedOriginHostnames("*,http://*,https://*.example.org,app.example.org"),
    ["localhost", "127.0.0.1", "[::1]", "app.example.org"]);
});

test("AMIRA_TOOL_PROFILE is checked at startup, not on the first request (#55)", () => {
  assert.deepEqual(lib.accessConfigErrors("http", { ...lib.config, toolProfileSetting: "research" }), []);
  assert.match(lib.accessConfigErrors("http", { ...lib.config, toolProfileSetting: "reserch" }).join(" "),
    /AMIRA_TOOL_PROFILE must be full, research, discovery or visualization/);
});

// --- loadConfig: other environments, in-process ------------------------------------

test("loadConfig: an empty or all-placeholder environment resolves to the defaults", () => {
  const placeholders = Object.fromEntries(["AMIRA_SITE_BASE", "AMIRA_SITE_SLUG", "AMIRA_LIVE_REFRESH", "AMIRA_RATE_LIMIT", "AMIRA_ACCESS",
    "AMIRA_SEMANTIC_RELEASE", "PORT"].map((k) => [k, `\${user_config.${k.toLowerCase()}}`]));
  for (const env of [{}, placeholders]) {
    const c = lib.loadConfig(env);
    assert.equal(c.siteBase, "https://data.africamultiple.uni-bayreuth.de");
    assert.equal(c.apiBase, "https://data.africamultiple.uni-bayreuth.de/api");
    assert.equal(c.fetchBase, c.apiBase);
    assert.equal(c.siteSlug, "amira");
    assert.equal(c.liveRefresh, true);
    assert.equal(c.rateLimitPerMinute, 120);
    assert.equal(c.access, "public");
    assert.equal(c.refreshIntervalHours, 24);
    assert.equal(c.semanticRelease, "latest");
    assert.equal(c.httpPort, 8787);
    assert.equal(c.cacheDirConfigured, false);
    assert.equal(c.curatorRelay, false);
    assert.equal(c.siteId, 1);
    assert.equal(c.siteIdSetting, null);
    assert.equal(c.siteSlugSetting, null);
    assert.deepEqual(c.excludedItemSetIds, [], "item_sets is scoped by site_id, so no hard-coded denylist is needed");
    assert.equal(c.curatorAuthProbe, "items?is_public=0&site_id=1&per_page=1");
  }
});

test("loadConfig: the AMIRA site id, site slug and excluded item sets", () => {
  const c = lib.loadConfig({ AMIRA_SITE_ID: "3", AMIRA_SITE_SLUG: "liberia", AMIRA_EXCLUDE_ITEM_SET_IDS: " 812, 811 811,x,-4,0 " });
  assert.equal(c.siteId, 3);
  assert.equal(c.siteSlug, "liberia");
  assert.equal(c.curatorAuthProbe, "items?is_public=0&site_id=3&per_page=1");
  assert.deepEqual(c.excludedItemSetIds, [811, 812], "deduplicated, sorted, junk ignored");
  assert.equal(lib.loadConfig({ AMIRA_SITE_ID: "abc" }).siteId, 1, "an invalid site id falls back to 1 in-process");
  assert.equal(lib.loadConfig({ AMIRA_SITE_ID: "0" }).siteId, 1);
  assert.deepEqual(lib.loadConfig({ AMIRA_EXCLUDE_ITEM_SET_IDS: "0" }).excludedItemSetIds, [], "0 excludes nothing");
  assert.deepEqual(lib.loadConfig({ AMIRA_EXCLUDE_ITEM_SET_IDS: "none" }).excludedItemSetIds, []);
  // Invalid AMIRA_SITE_ID and AMIRA_SITE_SLUG are refused at startup.
  assert.match(lib.accessConfigErrors("http", lib.loadConfig({ AMIRA_SITE_ID: "abc" })).join(" "), /AMIRA_SITE_ID must be a positive integer/);
  assert.match(lib.accessConfigErrors("http", lib.loadConfig({ AMIRA_SITE_ID: "0" })).join(" "), /AMIRA_SITE_ID must be a positive integer/);
  assert.match(lib.accessConfigErrors("http", lib.loadConfig({ AMIRA_SITE_SLUG: "bad/slug" })).join(" "), /AMIRA_SITE_SLUG must be a valid Omeka site slug/);
  assert.match(lib.accessConfigErrors("http", lib.loadConfig({ AMIRA_SITE_SLUG: "a b" })).join(" "), /AMIRA_SITE_SLUG must be a valid Omeka site slug/);
  assert.deepEqual(lib.accessConfigErrors("http", lib.loadConfig({ AMIRA_SITE_ID: "3", AMIRA_SITE_SLUG: "liberia-2.0" })), []);
});

test("loadConfig: real values are read from the environment given, not process.env", () => {
  const c = lib.loadConfig({
    AMIRA_SITE_BASE: "https://omeka.example.org//", AMIRA_API_BASE: "http://WEB:80/api/", AMIRA_ACCESS: "Curator",
    AMIRA_TRUST_PROXY: "yes", AMIRA_PROXY_HOPS: "2.7", AMIRA_HTTP_PORT: "99999", AMIRA_CURATOR_RETRY_SECONDS: "0",
  });
  assert.equal(c.siteBase, "https://omeka.example.org");
  assert.equal(c.apiBase, "https://omeka.example.org/api");
  assert.equal(c.fetchBase, "http://web/api", "the fetch base in its canonical spelling");
  assert.equal(c.apiBaseSetting, "http://WEB:80/api/");
  assert.equal(c.access, "curator");
  assert.equal(c.refreshIntervalHours, 1, "curator mode checks hourly by default");
  assert.equal(c.trustProxy, true);
  assert.equal(c.proxyHops, 2);
  assert.ok(Number.isNaN(c.httpPort), "an invalid port is kept for the startup refusal");
  assert.equal(c.httpPortSetting, "99999");
  assert.equal(c.curatorRetrySeconds, 0.1);
  assert.equal(lib.config.access, "public", "the served configuration is untouched");
});
