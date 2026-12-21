// HTTP smoke test (`npm run smoke:http`): spawn server/http.js against the
// REAL snapshot in data/, connect a real MCP client over Streamable HTTP, and
// exercise the OpenAI-compatible search/fetch tools plus a rich tool — proving
// the HTTP endpoint serves the full surface offline.
//
// Needs `npm run build` and a data/ snapshot (`npm run fetch-data`, or the one
// bundled locally). It runs from any cwd: paths resolve from this file. Each
// server binds PORT=0 (an OS-chosen free port, read back from its startup log),
// so a busy port can never route the checks to someone else's server. Children
// get a sanitized env — no AMIRA_* inherited from your shell, live refresh off,
// a throwaway cache dir — so they serve data/ and never touch
// ~/.amira-mcp/cache. Floors shared with the stdio smoke test live in
// ./expectations.mjs; the tool count comes from manifest.json (+ search/fetch).
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { exitedCleanly, expectedToolNames, spawnHttpServer } from "../helpers/mcp.mjs";
import {
  check, checkToolSurface, failureCount, MIN_CHRONICLES, MIN_JOURNALS, MIN_PUBLICATIONS, MIN_RESEARCH_ITEMS,
  snapshotItemBase,
} from "./expectations.mjs";

const AMIRA = snapshotItemBase();

/** Poll until `url` answers 2xx: the port is bound before the snapshot loads. */
async function waitReady(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server not ready at ${url} after ${timeoutMs}ms`);
}

/** Stop a server and require a clean exit (code 0, or the SIGTERM we sent). */
async function stopAndCheck(srv, label) {
  check(srv.alive(), `${label}: still alive after the run (exited early: ${srv.child.exitCode ?? srv.child.signalCode})`);
  const exit = await srv.stop();
  check(exitedCleanly(exit), `${label}: clean shutdown, got ${JSON.stringify(exit)}`);
}

let srv;
let client;
try {
  // offline (data/ snapshot); limiter off so the smoke run itself can never
  // trip it — the limiter gets its own server below.
  srv = await spawnHttpServer({
    forwardStderr: true,
    env: { AMIRA_RATE_LIMIT: "0", AMIRA_ALLOWED_ORIGINS: "https://example.test" },
  });
  const BASE = srv.base;

  // Health endpoint reports identity + the MCP path.
  await waitReady(`${BASE}/healthz`);
  const health = await (await fetch(`${BASE}/healthz`)).json();
  check(health.status === "ok", "healthz: ready status reported");
  check(health.transport === "streamable-http", "healthz: transport reported");
  check(health.mcp_endpoint === "/mcp", "healthz: mcp_endpoint reported");
  check(health.data_snapshot?.research_items >= MIN_RESEARCH_ITEMS, "healthz: snapshot counts reported");
  check(health.data_snapshot?.publications >= MIN_PUBLICATIONS, `healthz: >= ${MIN_PUBLICATIONS} publications reported`);
  check(typeof health.data_snapshot?.fetched_at === "string", "healthz: snapshot freshness reported");

  // CORS preflight must satisfy BOTH protocol revisions: the 2026-07-28 headers
  // (Mcp-Method / Mcp-Name, required on every Streamable HTTP POST) alongside
  // the pre-2026 ones, or browser clients fail preflight.
  const preflight = await fetch(`${BASE}/mcp`, {
    method: "OPTIONS",
    headers: { Origin: "https://example.test", "Access-Control-Request-Method": "POST" },
  });
  const allowed = (preflight.headers.get("access-control-allow-headers") ?? "").toLowerCase();
  check(preflight.status === 204, "CORS: preflight answered");
  check(preflight.headers.get("access-control-allow-origin") === "*", "CORS: origin allowed");
  for (const h of ["mcp-method", "mcp-name", "x-mcp-header", "mcp-session-id", "mcp-protocol-version"]) {
    check(allowed.includes(h), `CORS: ${h} allowed`);
  }

  // MCP 2026-07-28 requires every present Origin to be validated. An explicit
  // allow-list permits the browser client above; unrelated origins fail closed.
  const rejectedOrigin = await fetch(`${BASE}/mcp`, {
    method: "OPTIONS",
    headers: { Origin: "https://attacker.example", "Access-Control-Request-Method": "POST" },
  });
  check(rejectedOrigin.status === 403, "Origin validation: unconfigured browser origin rejected");

  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`));
  client = new Client({ name: "smoke-http", version: "0.0.0" });
  await client.connect(transport);

  const tools = await client.listTools();
  const names = tools.tools.map((t) => t.name);
  console.log(`tools (${names.length}):`, names.join(", "));
  checkToolSurface(names, expectedToolNames({ http: true }), "HTTP surface vs manifest.json + search/fetch");
  check(names.includes("search") && names.includes("fetch"), "HTTP exposes search + fetch");
  check(names.includes("list_cluster_partners"), "HTTP exposes cluster partner tool");
  check(names.includes("list_journals"), "HTTP exposes the journals tool");
  check(names.includes("get_collection_overview"), "HTTP exposes the rich tools too");
  const searchTool = tools.tools.find((t) => t.name === "search");
  check(!!searchTool?.outputSchema, "search declares an outputSchema (structured-output contract)");

  async function call(name, args) {
    const res = await client.callTool({ name, arguments: args });
    const body = res.content?.[0]?.text ?? "";
    console.log(`\n[${name}] ${body.slice(0, 220).replace(/\s+/g, " ")}${body.length > 220 ? "…" : ""}`);
    return JSON.parse(body);
  }

  // search → {results:[{id,title,url}]}
  const search = await call("search", { query: "Yoruba" });
  check(Array.isArray(search.results) && search.results.length > 0, "search: results returned");
  const first = search.results?.[0];
  check(!!first?.id && !!first?.title && !!first?.url, "search: result has id/title/url");
  check(/^(item|pub|video|podcast|project|section):/.test(first?.id ?? ""), "search: typed id");
  check(/^(item|pub|video|podcast|project|section):\d+$/.test(first?.id ?? ""), "search: typed id uses Omeka numeric id");
  check(first.url.startsWith(AMIRA), "search: result url is the AMIRA record page");

  // fetch(id) → {id,title,text,url,metadata}
  const doc = await call("fetch", { id: first.id });
  check(doc.id === first.id, "fetch: echoes id");
  check(typeof doc.text === "string" && doc.text.length > 0, "fetch: text body present");
  check(typeof doc.url === "string" && doc.url.startsWith("http"), "fetch: url present");
  check(doc.url.startsWith(AMIRA), "fetch: url is the AMIRA record page");
  check(!!doc.metadata, "fetch: metadata present");
  check(!("dre_id" in (doc.metadata ?? {})), "fetch: metadata does not expose DRE ids");

  // transcript reach: a term likely only inside a video transcript
  const tv = await call("search", { query: "decolonial" });
  check(Array.isArray(tv.results), "search: transcript query returns results array");

  // token-aware matching: multi-word and natural-language queries must match
  // (the old whole-phrase substring search returned ~nothing for these)
  const multi = await call("search", { query: "Yoruba architecture wall painting" });
  check(multi.results?.length > 1, "search: multi-word query matches (tokenized)");
  const nl = await call("search", { query: "which projects study migration in West Africa" });
  check(nl.results?.length > 0, "search: natural-language query returns results");

  // response-size controls (report §1): limit + types
  const limited = await call("search", { query: "Africa", limit: 3 });
  check((limited.results?.length ?? 99) <= 3, "search: limit caps the result set");
  const onlyPubs = await call("search", { query: "Africa", types: ["publication"] });
  check(
    onlyPubs.results?.length > 0 &&
      onlyPubs.results.every((r) => r.id.startsWith("pub:") && r.url.startsWith(AMIRA)),
    "search: types filter restricts record kinds and keeps AMIRA urls",
  );

  // fetch transcript control on a video (report §fetch): OMITTED BY DEFAULT now
  // (a full transcript can be tens of thousands of chars and tripped ChatGPT's
  // safety layer); opt in with include_transcript=true.
  const vidHit = (await call("search", { query: "decolonial", types: ["video"] })).results?.[0];
  if (vidHit) {
      const def = await call("fetch", { id: vidHit.id });
      if (def.metadata?.has_transcript) {
        check(def.metadata?.transcript_included === false, "fetch: video transcript omitted by default");
        check(typeof def.metadata?.transcript_hint === "string", "fetch: omitted transcript carries an opt-in hint");
        check(typeof def.metadata?.watch_url === "string", "fetch: video keeps watch_url as secondary metadata");
      const withT = await call("fetch", { id: vidHit.id, include_transcript: true });
      check(withT.metadata?.transcript_included === true, "fetch: include_transcript=true appends the transcript");
      check(withT.text.length > def.text.length, "fetch: text body grows when transcript included");
      // transcript paging aligns with get_video/get_podcast (the report's one real
      // cross-tool inconsistency): transcript_offset / transcript_max_chars window it.
      const paged = await call("fetch", {
        id: vidHit.id,
        include_transcript: true,
        transcript_offset: 0,
        transcript_max_chars: 200,
      });
      check(paged.metadata?.transcript_returned_chars === 200, "fetch: transcript_max_chars windows the transcript");
      check(paged.metadata?.transcript_offset === 0, "fetch: transcript_offset echoed");
      check(paged.metadata?.transcript_truncated === true, "fetch: windowed transcript flags more remaining");
    }
  }

  // publication FULL TEXT over fetch: omitted by default, opt-in + windowed
  // (same params as get_publication — the shared textWindowAppend contract).
  const ftSearch = await call("search", { query: "zxqvjkqzweirdtoken" });
  check(Array.isArray(ftSearch.results) && ftSearch.results.length === 0, "search: nonsense query returns empty results");
  const ftPub = (await call("search_publications", { has_fulltext: true, limit: 1 })).results?.[0];
  if (ftPub) {
    const def = await call("fetch", { id: `pub:${ftPub.omeka_id}` });
    check(def.metadata?.has_fulltext === true, "fetch: publication reports has_fulltext");
    check(def.metadata?.fulltext_included === false, "fetch: publication fulltext omitted by default");
    check(typeof def.metadata?.fulltext_hint === "string", "fetch: omitted fulltext carries an opt-in hint");
    const paged = await call("fetch", { id: `pub:${ftPub.omeka_id}`, include_fulltext: true, fulltext_offset: 0, fulltext_max_chars: 300 });
    check(paged.metadata?.fulltext_included === true, "fetch: include_fulltext=true appends the full text");
    check(paged.metadata?.fulltext_returned_chars === 300, "fetch: fulltext_max_chars windows the full text");
    check(paged.metadata?.fulltext_truncated === true, "fetch: windowed fulltext flags more remaining");
    check(paged.text.length > def.text.length, "fetch: text body grows when fulltext included");
  }

  // a rich tool works over HTTP too
  const overview = await call("get_collection_overview", {});
  check(overview.counts?.research_items >= MIN_RESEARCH_ITEMS, "rich tool over HTTP: overview parity");
  check(overview.counts?.publications >= MIN_PUBLICATIONS, "rich tool over HTTP: publications corpus present");
  check(overview.counts?.journals >= MIN_JOURNALS, "rich tool over HTTP: journals corpus present");

  // The tools the HTTP smoke never reached before (#57).
  const chronicles = await call("search_chronicles", { limit: 1 });
  check(chronicles.total_matches >= MIN_CHRONICLES, "search_chronicles over HTTP");
  if (chronicles.results?.[0]?.id) {
    const work = await call("get_chronicle", { id: chronicles.results[0].id });
    check(typeof work.amira_url === "string", "get_chronicle over HTTP: cited");
  }
  const facets = await call("list_publication_facets", { facet: "year", limit: 3 });
  check(facets.total_publications >= MIN_PUBLICATIONS, "list_publication_facets over HTTP");
  const ftMap = await call("get_fulltext_map", {});
  check(ftMap.error ? ftMap.error.code === "fulltext_map_unavailable" : ftMap.coverage?.articles > 0, "get_fulltext_map over HTTP");

  // Skills over MCP on the REMOTE surface — the reason the extension is worth
  // having. ChatGPT, Claude.ai connectors and the APIs cannot install a local
  // skill folder, so this transport is the only way the companion skill reaches
  // them. The snapshot is embedded in the bundle, so it survives a container
  // that ships no .claude/ directory at all.
  const skillsClient = new SkillsClient(client);
  check(skillsClient.supported && skillsClient.directoryRead, "HTTP: skills extension declared");
  const skillList = await skillsClient.list();
  check(skillList.skills.length === 1 && skillList.invalid.length === 0, `HTTP: 1 public skill, got ${skillList.skills.length}`);
  const skill = skillList.skills[0];
  check(skill?.uri === "skill://amira-mcp/SKILL.md", "HTTP: skills/list serves the companion skill");
  check(skill?.resources?.length === 6, `HTTP: complete resource manifest (6 files), got ${skill?.resources?.length}`);
  // SkillsClient re-hashes every file against its listed digest and size.
  for (const resource of skill.resources) {
    const label = resource.uri.replace("skill://amira-mcp/", "");
    const file = await skillsClient.read(skill, label).catch((err) => err);
    check(file?.verified === true, `HTTP: ${label} verifies against its size and digest`);
  }
  const skillDoc = await skillsClient.read(skill).catch((err) => err);
  check(skillDoc?.verified === true, "HTTP: SKILL.md verifies against the manifest");
  check(skillDoc?.body?.includes("amira_url"), "HTTP: SKILL.md body readable over resources/read");

  await client.close();
  client = undefined;
  await stopAndCheck(srv, "main server");

  // --- rate limiting (its own server, so the checks above stay unthrottled) ---
  const rl = await spawnHttpServer({ forwardStderr: true, env: { AMIRA_RATE_LIMIT: "3" } });
  try {
    const rlBase = rl.base;
    await waitReady(`${rlBase}/healthz`);
    const post = () =>
      fetch(`${rlBase}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await post()).status);
    check(!statuses.slice(0, 3).includes(429), `rate limit: first 3 pass (${statuses.join(",")})`);
    check(statuses.slice(3).every((s) => s === 429), `rate limit: 4th+ rejected (${statuses.join(",")})`);
    const limited = await post();
    check(!!limited.headers.get("retry-after"), "rate limit: Retry-After header set");
    // Health probes must stay exempt, or the container's HEALTHCHECK kills it.
    const health2 = await fetch(`${rlBase}/healthz`);
    check(health2.status === 200, "rate limit: /healthz exempt");
    await stopAndCheck(rl, "rate-limit server");
  } finally {
    await rl.stop();
  }
} catch (err) {
  check(false, `unexpected error — ${err?.stack || err}`);
} finally {
  try {
    await client?.close();
  } catch {
    /* already closed */
  }
  await srv?.stop();
}

if (failureCount() > 0) {
  console.error(`\nHTTP smoke test FAILED: ${failureCount()} check(s)`);
  process.exit(1);
}
console.log("\nHTTP smoke test complete — all checks passed");
process.exit(0);
