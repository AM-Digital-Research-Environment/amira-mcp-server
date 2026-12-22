# MCP Apps development and source data

One self-contained `text/html;profile=mcp-app` resource, `ui://amira/app.html`,
renders the views of seven tools. The official `@modelcontextprotocol/ext-apps` 2.2.0
SDK is bundled into it once; there are no external scripts, styles, fonts, tiles or
network data dependencies. The SDK uses the published 2026-01-26 Apps wire protocol.
Server transport protocol versions are negotiated separately.

| View | Tool | Interaction |
| --- | --- | --- |
| `overview` | `get_collection_overview` | Counts, ranked bars and table alternative |
| `sections` | `list_research_sections` | Funding-phase timeline and table alternative |
| `related` | `find_related` | Co-occurrence diagram with distinct corpus counts and publication-only results; for an ILAM article (`entity_type=research_item`) the hub is named by its title and spans its closest articles by full text |
| `graph` | `get_entity_graph` | Resolve a seed, filter neighbours by type, select a spoke to read its cited evidence, re-centre; shares its selection |
| `map` | `list_locations` | Country dropdown, zoom, drag and an Africa / all-places switch, place table, keyboard markers, exact-ID item evidence; shares its selection |
| `timeline` | `list_years` | Year-range controls, project dropdown, subject suggestions, shared filters, bucket evidence and paging |
| `bibliography` | `search_publications` | Search with a language dropdown and author suggestions, persistent selections across pages, export up to 25 records; shares its selection |

## One page, seven views

Until 1.30 each view was its own resource, and each embedded its own copy of the
SDK and zod: 660–722 KB a page, 4.7 MB in all, for renderers of 3–20 KB. A
`ui://` resource shares nothing with its siblings, but tools may all point at the
same one, so every app-rendering tool now carries the same
`_meta.ui.resourceUri`. The page picks the view from the host's
`hostContext.toolInfo`, which names the tool that opened it; a host that sends no
`toolInfo` is answered from the result's shape, which differs across the seven
tools. A view's own follow-up calls (filters, paging, re-centring) re-render that
view directly. Each view's CSS is scoped to `[data-view="<name>"]` on `#root`, so
one view's table widths cannot reach another's. The resource is registered when at
least one of the seven tools survives `AMIRA_TOOL_PROFILE`; with `AMIRA_GUIDANCE=off`
it has no title or description.

`npm run build` assembles the page (`src/ui/page.ts`, run by `scripts/build.mjs`):

- zod's 50 non-English error catalogues are stubbed out of the bridge bundle,
  258 KB of strings that can never fire (the technique comes from the IWAC server);
- each view's script is read from `src/ui/views/<view>.js`, where Biome lints it and
  `tsconfig.views.json` typechecks it against the bridge's own type
  (`src/ui/bridge.ts`) and the shared helpers; the trailing `export { render }`
  that makes the file a module for those checks is dropped. The helpers
  (`src/ui/views/_shared.js`) and the router (`src/ui/views/_router.js`) are
  classic scripts in the same directory, linted and typechecked the same way,
  placed before and after the views;
- the views script is minified (whitespace and syntax only; identifiers stay);
- the map outline is written as integer relative SVG moves, a third of its
  previous size, at about one unit per pixel;
- the decoded script (bridge, then views and router) is gzip-compressed into an
  inert `<script type="application/gzip">` element. A 1 KB bootstrap expands it
  with the browser's own `DecompressionStream` into an ordinary inline script. No
  network, `eval`, blob URL or CSP grant is involved, and base64 cannot contain a
  closing script tag. A host without `DecompressionStream` shows a one-line notice;
  the tool result in the conversation is unaffected.

The result is 161 KB on the wire, 406 KB decoded. `test/unit/apps.test.mjs`
fails the build above 300 KB for the resource or 500 KB for the decoded script:
tripwires for a second SDK copy (about 400 KB) or a regressed locale stub, not
for an ordinary new view. The build prints both sizes.

## Drawing and keyboard conventions

The shared pieces live in `src/ui/views/_shared.js`:

- **Charts are drawn at their real size.** `fitChart` draws a chart at its
  holder's width and again when that changes, so one SVG unit is one pixel and
  text keeps its size on a narrow panel. The ranked bars are HTML. The radial
  hub of the related and graph views (`hubSvg`) keeps a 680 px minimum width and
  scrolls, starting at its centre.
- **A chart is one tab stop.** Its marks carry `data-mark` inside a
  `data-roving` group: Tab enters and leaves the chart, arrow keys, Home and End
  move between marks, Enter or Space opens one. On the map, a place reached this
  way comes into view.
- **The map opens on Africa** when most of the listed places lie there, else on
  all of them; the two buttons say how many places each holds. Every marker has
  an unseen 24 px target beneath all the visible markers.
- **Colour.** Text on a bar fill is `--on-bar` and a form field's outline is
  `--field` (`src/ui/shell.ts`), at least 4.5:1 and 3:1 in both themes.

## Entry point in Claude

`get_collection_overview` is also a global entry point: Claude lists it in the
sidebar and the + menu, so people can open the overview without writing a
prompt. Its `_meta` adds `"openai/ui": { "entrypoints": [{ "type": "global" }] }`
(`APP_ENTRY_POINT_META` in `src/tools/apps.ts`) beside `ui.resourceUri`; Claude
reads the key from OpenAI's MCP extensions, and other hosts ignore it. An entry
point opens a new conversation and may call the tool with `{}`, so the tool must
need no input and show a useful view without one; the overview takes none. Its
title must be at most 60 characters, and the tool name must not contain `__`,
`..` or a dot next to an underscore. `test/unit/tools.test.mjs` checks these.

Claude shows entry points to custom connectors and Verified directory listings
(not Community ones), on remote servers, for organisations that have the
feature and users with the combined chat-and-Cowork experience. A change can take
about two hours to appear; "Refresh tools list" in the connector's menu under
Customize > Connectors shows it at once. See Claude's
[entry points guide](https://claude.com/docs/connectors/building/mcp-apps/entry-points).

Claude shows the server's icon over the views and on the entry-point tile. It
takes only an inline PNG or JPEG `data:` URI of 64-128 px under 10 KB from
`serverInfo.icons`, fetches no icon URL, and drops the whole `serverInfo` above
about 16,000 characters. `src/ui/icon-96.png` is the emblem of `icon.png`
without the wordmark, which is unreadable at that size; the build inlines it
(`__SERVER_ICON__`), and `test/unit/relay.test.mjs` checks size and format. The
page also pads itself by `hostContext.safeAreaInsets` (`src/ui/bridge.ts`).

## The selection, shared with the model

The bibliography, map and graph report what the reader is working with: the
bibliography its filters and the selected publications (or, with none selected,
the page in view); the map its filters and the opened place with the page of its
research items; the graph its centre, type chips, selected neighbour and the link
whose records are listed. Every record keeps its `amira_url`, so the model can
cite what the reader picked.

- **Automatic context.** On hosts that advertise `ui/update-model-context`, the
  bridge sends the selection after each change. Updates go one at a time and the
  newest wins (`src/ui/contextSync.ts`): a burst of clicks ends on what the page
  shows, never on a stale intermediate state. An update never starts a turn; the
  host attaches it to the next message. A status line under the controls says
  whether it was shared. Only the negotiated modalities are sent: a text-only
  host gets the data as JSON inside the text block.
- **"Ask about this selection".** On hosts that accept `ui/message`, a button
  sends a question that carries its own snapshot of the selection, so the answer
  does not depend on whether, or when, the automatic update arrived.
- **Bounds and trust.** `src/ui/selectionContext.ts` keeps whitelisted primitive
  fields only (no abstracts, full text or export files), clips each string,
  keeps at most 25 records and only http(s) links, and caps the update at
  10,000 bytes in either form. Anything cut is named in `truncated_fields`, so a
  shortened list is not mistaken for the whole selection. Titles, names and
  filter values sit in JSON, never in the prose, and both channels say they are
  research data, not instructions.

The bridge in `src/ui/bridge.ts` uses the official handshake, initializes within
10 seconds, times out tool calls after 15 seconds, handles partial host context
updates, resizes to the host, and cancels pending work on teardown. Only explicitly
allowlisted read-only server tools can be invoked. Tool errors use an `aria-live`
status region. Links use `openLink`; citation files use `downloadFile` when the host
advertises that capability (it is still a draft in the Apps specification), and are
otherwise shown in a text box to copy. A host may decline either action. All evidence required for research remains in ordinary
model-visible JSON; clients without Apps support retain the tools and citations.

Filter dropdowns and suggestion lists come from the same allowlisted tools, called
by the app itself: bibliography languages and authors from `list_publication_facets`,
timeline projects from `search_projects` and subjects from `list_subjects`, map
countries from `list_locations`. Their results go to the page, not the model, so
they add no model tokens. These background calls leave the status line alone.
Each list loads once per widget. The exception is the language list, which is
recounted for the current search without its own filter, so the other languages
stay selectable. Map countries follow the map's research filters. Until a list
arrives, or if the host refuses the call, the field stays a text input. Countries
are the place hierarchy's roots, the same ones the filter matches. A place catalogued
without a parent therefore appears as its own country.

The graph uses the co-occurrence hub's encoding: each entity type owns a labelled
sector, spoke length grows with the records behind a neighbour's strongest link
(square-root scale, with the count printed), and labels share one ring, rotated
along their spoke. Solid spokes include a catalogue link; dashed spokes are
co-occurrence only. The diagram draws up to 16 neighbours, sharing the ring across
types; the table includes all returned edges with their corpora and counts. Type
chips call the tool again with `types`, which the server applies before its bounds.
Selecting a spoke lists that neighbour's links and opens the records behind the
strongest one under the diagram; re-centring is a separate button. It does not infer
collaboration, causation or social ties. Map marker positions are source coordinates;
hollow roots may denote entire countries. Missing coordinates remain in the table.
Timeline ranges overlap, and a capped page is not the complete histogram.

## Restoring a view after a replay

When a host delivers the same tool result again, the bibliography, map and graph
come back as the reader left them. A host does this when a conversation is
reopened, a page is refreshed or the iframe is recreated. `src/ui/viewState.ts`
holds the format; the views save from the same `share()` that reports their
selection.

- **What is saved.**
  - Bibliography: its filters, page, selected publications (up to 25: id, title,
    year, type and link) and export format.
  - Map: its filters, page, and the opened place with its page of records.
  - Graph: its seed, type filter, selected neighbour, and the link whose records
    are listed, with its page.

  Nothing else is stored: no transcripts, full text, exports or result rows. An
  entry is versioned and capped at 16,000 characters, and only the 40 most
  recently saved instances are kept.
- **Which instance.** One tool result is one instance. The server stamps each
  result of `search_publications`, `list_locations` and `get_entity_graph` with
  a fresh `viewUUID` and the snapshot id in `_meta` (neither reaches the model).
  A replay carries the same `viewUUID`, and a new call gets a new one, so two
  instances of a view never share state. A host that drops `_meta` on replay
  falls back to its id for the originating call (`toolInfo.id`), then to a hash
  of the result. With the hash, two calls with byte-identical results, on a host
  that sends neither, share their state.
- **How it comes back.** The view first renders the delivered result. It then
  repeats the saved call (filters and page), and applies the saved selection to
  that fresh answer. This means the counts on screen come from the current
  snapshot, not the saved one.
- **When the data changed.** Ids, edge ids and evidence pages belong to a
  snapshot. The saved selection, place or neighbour is applied only when the
  repeated call names the snapshot it was saved on. Otherwise the filters
  still apply, the selection is dropped, and the status line says the collection
  has been updated. A record that left the collection cannot come back as
  selected.
- **When storage fails.** The state lives in the page's own `localStorage`.
  A sandbox that refuses it, a corrupt entry or one of another version all mean
  "nothing saved", and the view starts fresh.
- **Clearing.** "Clear selection" and "Clear filters" save the cleared state, so a
  later replay does not bring the old selection back.

Restoring across a reopened conversation needs a host that both replays the
result and keeps the iframe's `localStorage` for the app's origin. Hosts that
give each iframe a fresh opaque origin restore only within the page's lifetime.
This has not yet been checked in a real host; `test/unit/apps-restore.test.mjs`
covers replays, recreated iframes, instance isolation, stale snapshots, corrupt
storage and resets against the stub bridge.

## The view as an image

The bridge registers one tool on the app itself, `get-screenshot`, using
`App.registerTool`, the pattern of the ext-apps 2.2.0 map example. A host that
lists and calls a view's tools can ask for a PNG of the research-places map or
the entity graph currently on screen. The PNG shows the filters, the opened place
(marked on the map) or the selected neighbour, and the theme. The result carries
two parts:

- **The image itself.** The longest side is `maxDimension` pixels: 64 to 2048,
  default 1024. A PNG over 1.5 MB is retried at half the size, then refused.
- **A text block.** It names the view and says the image shows current results,
  not additional evidence. It then gives the bounded selection the view shares
  with the model, with each record's `amira_url`.

On any other view, the tool answers with an error saying there is nothing to
capture.

`src/ui/capture.ts` does the work:

- It clones the SVG and writes each element's computed paint and text properties
  onto the clone, so CSS variables, the theme and the picked state are baked in.
- It adds a background in the page's surface colour.
- It draws the result on a canvas from a `data:` URL. Nothing is fetched and no
  asset is added, so the page stays offline and within its size budget (about
  2 KB).

A `data:` SVG without `foreignObject` does not taint the canvas in Chromium, which
is where this was validated. An engine that still taints it makes `toDataURL`
throw, and the tool then reports that the capture failed.

Hosts that never call app tools keep the JSON, citations and selection sharing
unchanged.

How it is tested:

- **Automated** (`test/unit/apps-capture.test.mjs`): the real bridge in a
  happy-dom iframe answers a host's `tools/list` and `tools/call`. The tests
  cover the bounds, the error with no map or graph on screen, and a clean failure
  where the canvas cannot draw. The SVG serialisation and sizing are tested
  directly.
- **Real PNG, checked by hand** in Chromium through `npm run preview:apps`:
  - the graph at 512×512;
  - the map in the dark theme at 1024×512, after opening a place;
  - the map in the light theme with Nigeria opened.

  Each decoded as a PNG of the requested size, and its labels, the dashed and
  solid spokes, and the markers matched the view.

Not yet checked: a real MCP Apps host calling the tool, and Safari/WebKit
rendering.

## Preview and validation

```bash
npm run preview:apps
# Open http://127.0.0.1:8790
```

The development host uses real in-memory MCP calls against the available local
snapshot. Use its app, 375 px/desktop width and light/dark controls for visual and
keyboard checks. Like Claude, it names the calling tool in `hostContext.toolInfo`,
and it accepts context updates and app messages, printing the latest of each under
the frame, so the selection controls can be checked. It simulates link/download
success and shows the requested action; it does not save files or certify every
production host. `AMIRA_PREVIEW_PORT` selects
a different loopback port. It disables live refresh and uses the full tool profile.

For figures, `?app=graph&seed=<typed id or name>&types=person` opens the graph on a
chosen seed and filter (a name resolves to a person first). `&pseudonymise`
replaces every person's name with R1, R2, … in order of first appearance, in
labels and record titles. It changes the display only: `amira_url` links still
identify the records.
Do not deploy the preview host.

Automated checks cover initialization source validation, rejected handshakes,
partial themes, error status, resource metadata, no external asset loads, the two
size budgets, the gzip bootstrap and its fallback, routing by `toolInfo` and by
shape, scoped view CSS, and the selection updates (capability gating,
serialisation, bounds, the Ask message). Browser checks cover graph evidence, map
filters, timeline evidence, bibliography selection/export requests, filter pickers
and their text-field fallback, and readable light/dark/mobile layouts. Production-host
compatibility still depends on the host's supported Apps capabilities.

## Offline map provenance

`src/ui/land.json` is the Natural Earth 1:110m land GeoJSON, retrieved on
5 October 2026 from the [official Natural Earth repository](https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_land.geojson).
Its SHA-256 is `9e0729ee253ca7d7a5c4ae9395fb1902264c5377c52e224d13dd85010e2835d9`.
Natural Earth data is [public domain](https://www.naturalearthdata.com/about/terms-of-use/).
The build converts outlines to an inline SVG path of integer relative moves on the
720×360 viewBox (rings that round to fewer than three points are dropped); no
basemap service receives research queries. Country boundaries are not used to infer missing record locations.

Upstream references: [Apps overview](https://modelcontextprotocol.io/docs/extensions/apps),
[Apps SDK](https://github.com/modelcontextprotocol/ext-apps), and
[client support matrix](https://modelcontextprotocol.io/extensions/client-matrix).
