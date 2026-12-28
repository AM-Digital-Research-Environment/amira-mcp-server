// MCP App views and private records (curator mode, #26): a private record has
// no amira_url, so a view links its title to its admin_url (`data-admin`, which
// only curators can open), marked private, never as a citation link and never
// as an empty link (`<a data-citation href="">`).
import test from "node:test";
import assert from "node:assert/strict";
import { payload, mount, text } from "../helpers/apps-harness.mjs";

/** The payload with `pick`'s rows turned into private records, as the curator decoration leaves them. */
function privatise(rows) {
  for (const r of rows) {
    delete r.amira_url;
    r.visibility = "private";
    r.admin_url = "https://amira.example/admin/item/1";
  }
}

const noEmptyLinks = (app) => {
  assert.deepEqual([...app.root.querySelectorAll("a")].filter((a) => !a.getAttribute("href")).map((a) => a.outerHTML), []);
};

test("bibliography: a private publication links to its admin page, marked private", async (t) => {
  const app = await mount(t, "search_publications");
  const d = await payload("search_publications", {});
  assert.ok(d.results.length > 1);
  privatise(d.results.slice(0, 1));
  app.show(d);
  noEmptyLinks(app);
  const cell = [...app.root.querySelectorAll("tbody tr")][0].querySelectorAll("td")[1];
  assert.ok(!cell.querySelector("a[data-citation]"), "no citation link");
  const admin = cell.querySelector("a[data-admin]");
  assert.equal(admin?.getAttribute("href"), "https://amira.example/admin/item/1", "the title links to the admin page");
  assert.match(admin.getAttribute("title"), /curators only/);
  assert.match(text(cell), new RegExp(`^${d.results[0].title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\(private\\)`));
  assert.equal(app.root.querySelectorAll("a[data-citation]").length, d.results.length - 1, "public rows keep their links");
});

test("related: a private publication of the evidence list is marked private", async (t) => {
  const app = await mount(t, "find_related");
  const d = await payload("find_related", { entity_type: "subject", value: "Architecture" });
  assert.ok(d.related_publications.length > 0);
  privatise(d.related_publications);
  app.show(d);
  noEmptyLinks(app);
  const items = [...app.root.querySelectorAll("li")].filter((li) => text(li).includes("(private)"));
  assert.equal(items.length, d.related_publications.length);
});

test("graph: private evidence records link to their admin page, never an empty link", async (t) => {
  const app = await mount(t, "get_entity_graph");
  const resolved = await payload("resolve_entity", { query: "Beier" });
  const seed = resolved.results[0].id;
  const d = await payload("get_entity_graph", { seed });
  privatise(d.nodes);
  app.show(d);
  noEmptyLinks(app);
  // The evidence list renders through the shared citation helper.
  const edge = d.edges.find((e) => e.count > 0);
  const original = app.win.__amiraHost.callTool;
  app.win.__amiraHost.callTool = async (name, args) => {
    const out = await original(name, args);
    if (name === "get_entity_graph" && args.edge_id) privatise(out.results);
    return out;
  };
  app.click(app.root.querySelector(`tbody button[data-edge="${edge.id}"]`));
  await app.waitFor(() => app.root.querySelector("#evidence li"), "edge evidence");
  noEmptyLinks(app);
  assert.ok(!app.root.querySelector("#evidence a[data-citation]"));
  assert.match(text(app.root.querySelector("#evidence li")), / \(private\) /);
  assert.ok(app.root.querySelector("#evidence li a[data-admin]"), "evidence links to the admin page");
});

test("a private record without an admin_url stays plain text; the graph's node panel links to the admin page", async (t) => {
  const app = await mount(t, "search_publications");
  const d = await payload("search_publications", {});
  privatise(d.results.slice(0, 1));
  delete d.results[0].admin_url;
  app.show(d);
  noEmptyLinks(app);
  const cell = [...app.root.querySelectorAll("tbody tr")][0].querySelectorAll("td")[1];
  assert.equal(cell.querySelector("a"), null);

  const graph = await mount(t, "get_entity_graph");
  const seed = (await payload("resolve_entity", { query: "Beier" })).results[0].id;
  const g = await payload("get_entity_graph", { seed });
  privatise(g.nodes);
  graph.show(g);
  graph.click(graph.root.querySelector("g[data-pick]"));
  await graph.waitFor(() => graph.root.querySelector("#pick a[data-admin]"), "node panel admin link");
  assert.equal(text(graph.root.querySelector("#pick a[data-admin]")), "Open in the Omeka admin");
  assert.equal(graph.root.querySelector("#pick a[data-citation]"), null, "no public link for a private node");
});

test("shared selection context preserves visibility and admin_url across bibliography, map and graph", async (t) => {
  const bib = await mount(t, "search_publications");
  const pubs = await payload("search_publications", {});
  privatise(pubs.results.slice(0, 1));
  bib.show(pubs);
  assert.equal(bib.lastShared().records[0].visibility, "private");
  assert.equal(bib.lastShared().records[0].admin_url, "https://amira.example/admin/item/1");
  assert.equal(bib.lastShared().records[0].amira_url, undefined);

  const map = await mount(t, "list_locations");
  const locs = await payload("list_locations", {});
  privatise(locs.results.slice(0, 1));
  const origMapCall = map.win.__amiraHost.callTool;
  map.win.__amiraHost.callTool = async (name, args) => {
    const out = await origMapCall(name, args);
    if (name === "search_research_items") privatise(out.results.slice(0, 1));
    return out;
  };
  map.show(locs);
  map.click(map.root.querySelector("tbody button[data-place]"));
  await map.waitFor(() => map.lastShared()?.focus?.length === 1, "private place selected");
  assert.equal(map.lastShared().focus[0].visibility, "private");
  assert.equal(map.lastShared().focus[0].admin_url, "https://amira.example/admin/item/1");
  assert.equal(map.lastShared().records[0].visibility, "private");
  assert.equal(map.lastShared().records[0].admin_url, "https://amira.example/admin/item/1");

  const graph = await mount(t, "get_entity_graph");
  const seed = (await payload("resolve_entity", { query: "Beier" })).results[0].id;
  const g = await payload("get_entity_graph", { seed });
  privatise(g.nodes);
  const origGraphCall = graph.win.__amiraHost.callTool;
  graph.win.__amiraHost.callTool = async (name, args) => {
    const out = await origGraphCall(name, args);
    if (name === "get_entity_graph" && args.edge_id) privatise(out.results);
    return out;
  };
  graph.show(g);
  graph.click(graph.root.querySelector("g[data-pick]"));
  await graph.waitFor(() => graph.lastShared()?.records?.length > 0, "private graph evidence shared");
  assert.equal(graph.lastShared().focus[0].visibility, "private");
  assert.equal(graph.lastShared().focus[0].admin_url, "https://amira.example/admin/item/1");
  assert.equal(graph.lastShared().focus[1].visibility, "private");
  assert.equal(graph.lastShared().records[0].visibility, "private");
  assert.equal(graph.lastShared().records[0].admin_url, "https://amira.example/admin/item/1");
});
