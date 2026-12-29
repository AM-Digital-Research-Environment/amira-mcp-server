// search_publications ordered by relevance (byRelevance, src/publicationQuery.ts),
// and the opt-in links between publications and projects through people
// (src/projectLinks.ts): get_publication include_projects, get_project
// include_publications. The shared fixture is extended here, in this process only.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { buildFixture } from "../fixtures/fixture-data.mjs";
import { hermeticEnv } from "../helpers/env.mjs";
import { connectInMemory } from "../helpers/mcp.mjs";

const { dataDir } = hermeticEnv({ dataDir: true });
const lib = await import("../../server/lib.js");

const fixture = buildFixture(lib.SNAPSHOT_SCHEMA_VERSION);
const d = fixture.data;
const BEIER = { label: "Beier, Ulli", o_id: 100 }, FENDLER = { label: "Fendler, Ute", o_id: 101 };
/** A person with an authority record of the same name as Beier's, but another id. */
const NAMESAKE = { label: "Beier, Ulli", o_id: 199 };
const filler = (chars) => "herders and roads in the north. ".repeat(Math.ceil(chars / 32)).slice(0, chars);
const publication = (o_id, year, title, extra = {}) => d.publications.push({
  ...structuredClone(d.publications[1]), o_id, pub_id: `eref-${o_id}`, title, year, date: String(year), venue: null, authors: [], ...extra,
});

// The words "climate" and "change", from the newest to the best match.
publication(530, 2026, "Newest, a Mention", { fulltext: `${filler(30_000)} the climate of opinion. ${filler(30_000)} a change of heart.` });
publication(531, 2023, "Dry Years", { fulltext: `${filler(5_000)}${"climate change reaches the wells. ".repeat(60)}${filler(5_000)}` });
publication(532, 2021, "Wells and Rain", { abstract: "How climate change reaches the wells." });
publication(533, 2019, "Climate Change and Herders", { abstract: "On climate change in the north." });
// "oral" as a word, and inside others.
publication(534, 2025, "Pastoral Mobility", { abstract: "The history of pastoral mobility.", fulltext: `${"pastoral temporality in history. ".repeat(80)}` });
publication(535, 2018, "Voices of the Wells", { fulltext: `${filler(20_000)}${"an oral history of the wells. ".repeat(30)}` });

// Beier leads project 300 (2019–2022) and Fendler belongs to it; 302 begins in 2025.
d.projects.push(
  { ...structuredClone(d.projects[0]), o_id: 302, dre_id: "UBT_Later2025", name: "Later Worlds: A Sequel", pis: [BEIER], members: [], date: { start: "2025-01-01", end: null } },
  { ...structuredClone(d.projects[0]), o_id: 303, dre_id: "UBT_Undated", name: "Undated Worlds of Many Paths", pis: [FENDLER], members: [], date: { start: null, end: null } },
);
publication(540, 2021, "Written by Both", { authors: [BEIER, FENDLER] });
publication(541, 2022, "Edited by One", { authors: [{ label: "Someone, Else", o_id: 198 }], editors: [FENDLER],
  fulltext: `${filler(500)} This work was funded within the project “Undated Worlds\nof Many Paths” at the University of Bayreuth.` });
publication(542, 2020, "By a Namesake", { authors: [NAMESAKE] });
publication(543, 2020, "By a Name Without a Record", { authors: [{ label: "Ulli Beier", o_id: null }] });

fixture.manifest.counts = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.length]));
for (const [name, value] of Object.entries({ manifest: fixture.manifest, ...d })) {
  await writeFile(path.join(dataDir, `${name}.json`), JSON.stringify(value));
}

let conn;
before(async () => { conn = await connectInMemory(lib); });
after(() => conn.close());
const ids = (body) => body.results.map((r) => r.omeka_id);
/** Run `fn` at a metadata exposure level. */
async function atLevel(level, fn) {
  process.env.AMIRA_EXPOSURE = level;
  try { return await fn(); } finally { delete process.env.AMIRA_EXPOSURE; }
}

// --- sort ----------------------------------------------------------------------

test("sort: relevance puts the best keyword matches first; without it the answer is as before", async () => {
  const plain = await conn.call("search_publications", { keyword: "climate change" });
  assert.deepEqual(ids(plain), [530, 531, 532, 533], "newest first");
  assert.equal("sort" in plain, false);
  assert.deepEqual(await conn.call("search_publications", { keyword: "climate change", sort: "newest" }), { ...plain, sort: "newest" });

  const best = await conn.call("search_publications", { keyword: "climate change", sort: "relevance" });
  assert.deepEqual(ids(best), [533, 532, 531, 530], "the title, the abstract, a text full of it, a text with both words apart");
  assert.equal(best.sort, "relevance");
  assert.deepEqual(best.filters, { keyword: "climate change" }, "an order is not a filter");
  assert.equal(best.total_matches, plain.total_matches, "the same matches in another order");
  assert.ok(best.results.at(-1).fulltext_snippet, "with their snippets");
});

test("sort: relevance counts whole words, and words side by side", async () => {
  assert.deepEqual(ids(await conn.call("search_publications", { keyword: "oral history" })), [534, 535]);
  assert.deepEqual(ids(await conn.call("search_publications", { keyword: "oral history", sort: "relevance" })), [535, 534],
    "“pastoral” and “history” in a title and an abstract are not oral history");
  assert.deepEqual(ids(await conn.call("search_publications", { keyword: "\"climate change\"", sort: "relevance" })), [533, 532, 531]);
});

test("sort: relevance pages in one order, also as citations, and says when there is nothing to rank by", async () => {
  const pages = [];
  for (let offset = 0; offset !== undefined;) {
    const page = await conn.call("search_publications", { keyword: "climate change", sort: "relevance", limit: 1, offset });
    pages.push(...ids(page));
    offset = page.next_offset;
  }
  assert.deepEqual(pages, [533, 532, 531, 530]);
  const cited = await conn.call("search_publications", { keyword: "climate change", sort: "relevance", citation_format: "ris" });
  assert.deepEqual([ids(cited), cited.sort], [[533, 532, 531, 530], "relevance"]);

  const all = await conn.call("search_publications", { sort: "relevance" });
  assert.equal(all.sort, "newest", "no keyword: newest first, and it says so");
  assert.deepEqual(ids(all), ids(await conn.call("search_publications", {})));
  assert.equal((await conn.call("search_publications", { keyword: "\"\"", sort: "relevance" })).sort, "newest");
  const file = await conn.call("search_publications", { keyword: "climate change", sort: "relevance", export: "csv" });
  assert.doesNotMatch(JSON.stringify(file), /relevance/, "a file holds every match, in the usual order");
});

test("sort: relevance uses only what the exposure level shows", async () => {
  await atLevel("structured", async () => {
    assert.deepEqual(ids(await conn.call("search_publications", { keyword: "climate change", sort: "relevance" })), [533, 532]);
  });
  await atLevel("minimal", async () => {
    assert.deepEqual(ids(await conn.call("search_publications", { keyword: "climate change", sort: "relevance" })), [533]);
  });
});

test("sort: a keyword of hundreds of fragments stays cheap", async () => {
  const keyword = Array.from({ length: 300 }, (_, i) => "th he er in re nd or ro ad ds".split(" ")[i % 10]).join(" ").slice(0, 1000);
  const started = performance.now();
  await conn.call("search_publications", { keyword, sort: "relevance" });
  assert.ok(performance.now() - started < 2_000);
});

// --- projects and publications ----------------------------------------------------

test("include_projects: the projects a publication's authors lead or belong to, and nothing unless asked", async () => {
  assert.equal("author_projects" in (await conn.call("get_publication", { id: "540" })), false);
  const { author_projects: found } = await conn.call("get_publication", { id: "540", include_projects: true });
  assert.deepEqual(found.results.map((p) => [p.omeka_id, p.led_by, p.members]), [
    [300, ["Beier, Ulli"], ["Fendler, Ute"]], [303, ["Fendler, Ute"], undefined], [302, ["Beier, Ulli"], undefined],
  ], "one that began in 2025 comes last for a text of 2021");
  assert.equal(found.total_matches, 3);
  assert.match(found.results[0].amira_url, /\/300$/);
  assert.deepEqual(found.results[0].date, { start: "2019-06-01", end: "2022-05-31" });
  assert.equal("date" in found.results.find((p) => p.omeka_id === 303), false, "a project without dates");
  assert.match(found.note, /no link between publications and projects.*through the person/s);
});

test("include_projects: a text that names the project comes first and says so", async () => {
  const { author_projects: found } = await conn.call("get_publication", { id: "541", include_projects: true });
  assert.deepEqual(found.results.map((p) => [p.omeka_id, p.named_in_text]), [[303, true], [300, undefined]], "an editor counts; the name runs over a line end");
  const { author_projects: hidden } = await atLevel("structured", () => conn.call("get_publication", { id: "541", include_projects: true }));
  assert.ok(hidden.results.every((p) => !("named_in_text" in p)), "nothing from a text that is not shown");
  assert.deepEqual((await atLevel("descriptive", () => conn.call("get_publication", { id: "541", include_projects: true }))).author_projects,
    { unavailable: "People and projects need the structured exposure level." });
});

test("include_projects: people are matched by their record, and by name only without one", async () => {
  const none = (await conn.call("get_publication", { id: "542", include_projects: true })).author_projects;
  assert.deepEqual([none.total_matches, none.results], [0, []], "a namesake with a record of his own");
  assert.match(none.note, /No author or editor of this publication leads or belongs to a project/);
  const byName = (await conn.call("get_publication", { id: "543", include_projects: true })).author_projects;
  assert.deepEqual(byName.results.map((p) => p.omeka_id), [300, 302]);
});

test("include_publications: what a project's team wrote, best supported first", async () => {
  assert.equal("team_publications" in (await conn.call("get_project", { id: "303" })), false);
  const { team_publications: found } = await conn.call("get_project", { id: "303", include_publications: true });
  assert.deepEqual([found.results[0].omeka_id, found.results[0].named_in_text], [541, true], "the text that names it");
  assert.deepEqual(found.results.map((p) => p.omeka_id), [541, 510, 540], "then the newest");
  assert.deepEqual(found.results[2].led_by, ["Fendler, Ute"]);
  assert.match(found.results[0].amira_url, /\/541$/);
  const later = (await conn.call("get_project", { id: "302", include_publications: true })).team_publications;
  assert.deepEqual(later.results.map((p) => p.omeka_id), [540, 543, 511], "all are older than the project: still listed, newest first");
});

test("include_projects and include_publications: long lists are cut, and say how many there are", async (t) => {
  const store = await lib.ensureStore();
  const added = Array.from({ length: 15 }, (_, i) => ({ ...structuredClone(d.projects[0]), o_id: 800 + i, name: `Another World ${i}`, members: [] }));
  store.projects.push(...added);
  t.after(() => { store.projects.length -= added.length; });
  const { author_projects: found } = await conn.call("get_publication", { id: "540", include_projects: true });
  assert.deepEqual([found.count, found.results.length, found.total_matches], [8, 8, 18]);
});
