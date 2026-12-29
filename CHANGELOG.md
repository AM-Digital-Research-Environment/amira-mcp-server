# Changelog — amira-mcp-server

What each release changed, newest first. Dates are tag dates. The
[GitHub releases](https://github.com/AM-Digital-Research-Environment/amira-mcp-server/releases)
carry the full notes and assets; [ROADMAP.md](ROADMAP.md) holds the decisions in
force and what comes next.

## Unreleased

- **`search_publications` can put the best matches first.** Every search is
  newest first, so with full texts to search a keyword led to recent works that
  mention it once. `sort: "relevance"` ranks by where and how often the words
  occur: title, abstract and subjects, venue, then the text for its length.
  Whole words only ("oral" is not in "pastoral"), and words side by side count
  extra. Without `sort` nothing changes.
- **`get_publication` names its authors' projects.** AMIRA links no publication
  to a project, so neither record led to the other. `include_projects` lists
  the projects the authors and editors lead or belong to, and
  `include_publications` on `get_project` the publications by its team. Both
  say who makes the link, and whether the full text names the project
  (`named_in_text`).
- **A full text says where its parts begin.** `get_publication` and `fetch` give
  `fulltext_section_offsets`: the introduction, the conclusion and what follows
  the text (acknowledgements, notes, references), read from the headings in
  English, French, German, Portuguese and Spanish. Pass one as
  `fulltext_offset` to read a conclusion without the 60 pages before it. A part
  without a recognisable heading is left out.

## 1.51.0 — 2026-12-28

- **`find_related` takes the ids of subjects and places.** `subject:2456` and
  `location:1908`, as `resolve_entity` returns them, were compared with the
  labels as text and matched nothing. A subject id now matches that one heading
  (also a place or person used as a heading), a place id that place and all it
  contains, and an unknown id is an error. Names match as before.
- **`find_related` names a person's own projects.** Its lists count shared
  records, so a researcher credited on no item of the project they lead seemed to
  have none. The projects and sections a person leads or belongs to now come with
  it, under the names `get_person` uses.
- **`search_research_items` says when a subject heading finds more.** Its
  `keyword` reads titles and descriptions, not headings: "manuscripts" matched
  nothing and is the heading of 395 items, "migration" 8 against 119. What it
  matches is unchanged; `also_by_subject` now gives the number of items the
  headings add, five of them with their project, and the `subject` that lists
  them. Words that are several headings ("early modern manuscripts") count too.
- **`venue` takes the id of a journal or book.** `venue: "journal:44972"` gives
  the one article in "Religion", a title that is part of 15 others.
- **People come with their links.** `get_podcast` gives each person's
  `amira_url` and `get_video` adds `speaker_refs`. Without them a model linked a
  speaker's name to the recording.
- **`search_chronicles` says who made the works found:** `people` gives each
  person's roles, number of works and `amira_url`. The rows give names only, so
  an answer on the writers in residence could link none of them.
- **`get_institution` lists publications:** the newest 25 the organisation
  published, funded, wrote or granted a degree for, with its role. The profiles
  of 160 publishers and funders were empty.
- **`fetch` says how a record may be used and cited.** Its `metadata` adds the
  access rights, the licence, a ready citation with BibTeX, and the linked
  people, project and sections, under the names the `get_*` tools use.
- **`access_contact` says who to ask for the material.** `get_research_item`,
  `get_project` and `fetch` give it by the rule of the website's "Who to ask": the
  contact set by hand on the project (`dcterms:mediator`), else its principal
  investigators, else the DRE. The record itself names only the institution that
  keeps the material, which does not answer requests, and models sent people
  there. The snapshot schema goes to 7: a server serves its older data until the
  first crawl is done.
- **Quoted phrases match across a line break.** Full texts break lines inside
  phrases, so "oral history" missed "oral" at the end of one line and "history"
  at the start of the next. Every earlier match remains.
- **Research items are no longer called archival or digitised** in tool texts,
  prompts and the skill: most are metadata about what the projects produced or
  documented, and two in five have media files.
- **`hono` 4.13.28**, for an advisory on its AWS Lambda adapters
  (GHSA-fchq-xxfc-3c5m), which this server does not use.
- **Curator MCP Apps selections keep private markers.** Selection sharing,
  "Ask about this selection" and `get-screenshot` now retain `visibility` and
  `admin_url` on private records and adjust their citation notes accordingly.
- **Organisation profiles and `DataStore` name lookups stay isolated by id and
  prefer public authorities.** Linked project, affiliation, item-credit and
  publication matches follow `o_id`, retired private duplicates no longer enter
  `list_cluster_partners`, public organisation homonyms return
  `ambiguous_entity`, and private duplicates no longer shadow public records in
  `alt_names`, subject, location or section indexes.
- **Recorded `alt_names` reach unlinked credits.** `get_person` and
  `find_related` match unlinked credits against a person's recorded variants,
  and `resolve_entity` ranks authority variants ahead of unlinked literal nodes.
- **Publication exports honour exposure levels and thesis institutions.** RIS,
  CSL-JSON and CSV/JSONL exports now gate language fields under
  `allowStructured()`, CSL-JSON theses fall back to
  `degree_granting_institutions` for `publisher` without emitting
  `container-title`, and `fetch` renders all multilingual publication abstracts.
- **MCP Apps state, map capture and `related` table fixes.** Graph table edge
  clicks and host-delivered `edge_id` pages stay in sync with shared context,
  map/graph replay preserves `localStorage` and falls back to payload
  `snapshot_id` without `_meta`, zoomed map PNG captures keep
  `vector-effect: non-scaling-stroke`, map edge drags clean up on window
  release, and the `related` table shows total `count` and all six corpora.
- **Stricter filters and refresh signatures.** `search_chronicles`'s `place`
  filter uses exact authority matching ("Niger" no longer matches "Nigeria"),
  `get_fulltext_map` (`words` + `group`), `get_semantic_map` (overview `types`)
  and invalid `project_id` filters return `invalid_argument`, editors of
  large-author volumes keep their co-editors, and `snapshotSignature` hashes
  `manifest.siteUrl` so DRE Site URLs moves refresh `data-latest`.

## 1.50.0 — 2026-12-22

- **Recorded name variants resolve.** `resolve_entity`, `find_related` with
  `entity_type=person` and the graph view's "Find an entity" compared a name
  with record labels only, so "CNRST" found nothing although AMIRA records it
  for the National Centre for Scientific and Technological Research of Burkina
  Faso. They now read the variants of people, organisations and projects; the
  row's `matched_variant` names the one matched. A label still outranks another
  record's variant. `get_person` accepts a full variant as well.
- **The sections chart ends a phase at the end of its last year.** AM 1.0
  (2019–2025) stopped at the 2025 tick, a year before AM 2.0 began. Item counts
  have their own column, clear of the "now" line, which marks today's month.
- **Charts keep their text size on narrow panels** instead of shrinking with the
  drawing (to about 5 px on a phone).
- **The map can be zoomed and moved.** It opens on Africa when most listed
  places lie there, with a switch to all places, and small markers have larger
  targets.
- **Each chart is one tab stop**, with arrow keys, Home and End between its marks
  (the map alone had 100).
- **Contrast.** Text on the dark theme's green is dark (5.5:1, was 3.0:1); form
  fields have a visible outline (over 3:1) in both themes.
- **The related view shares the graph's drawing**: no caption cut off by the
  centre disc, no heading over a spoke, square-root spoke lengths.
- **"Ask about this view"** is the button's name until something is selected.
- `search` ignores quote marks when it looks for the query in a title.
- BibTeX exports cite the AMIRA page when a publication has no DOI or link, as
  RIS and CSL-JSON already did.
- CSV exports put an apostrophe before text a spreadsheet would run as a formula.
- Browser clients can read `Retry-After` and `WWW-Authenticate`; the retired
  `Mcp-Session-Id` is no longer exposed.

## 1.49.3 — 2026-12-21

Publishes what 1.49.1 and 1.49.2 were meant to: both were tagged, but their
release runs failed before anything was published, because the release's
fresh crawl now records AMIRA's `/amira` address and the checks still
expected `/s/amira`.

- **The companion skill names AMIRA's new page address.** AMIRA moved from
  `…/s/amira/…` to `…/amira/…` on 2026-12-21 (DRE Site URLs). `SKILL.md` and
  `references/data-model.md` now give `amira_url` as `…/amira/item/<id>`, say
  that old links redirect, and tell the model to copy `amira_url` from the
  tool rather than build it.
- **The evaluation oracles compare the record a page URL names, not its
  prefix**, so they hold for the committed snapshot (`/s/amira`) and a fresh
  crawl (`/amira`) alike.
- **The smoke tests take the page base from the snapshot they serve** (its
  manifest's `siteUrl`, else `/s/amira`) instead of a hard-coded `/s/amira`.

## 1.49.2 — 2026-12-21 (tagged, not published)

Its release run failed on the smoke tests' hard-coded `/s/amira`; see 1.49.3.

- **The companion skill names AMIRA's new page address.** AMIRA moved from
  `…/s/amira/…` to `…/amira/…` on 2026-12-21 (DRE Site URLs). `SKILL.md` and
  `references/data-model.md` now give `amira_url` as `…/amira/item/<id>`, say
  that old links redirect, and tell the model to copy `amira_url` from the
  tool rather than build it.
- **The evaluation oracles compare the record a page URL names, not its
  prefix.** The answers were written under `/s/amira`; the release's fresh
  crawl now records `/amira`, so four identity questions failed and stopped
  the 1.49.1 release, while the committed snapshot still yields `/s/amira`.

## 1.49.1 — 2026-12-21 (tagged, not published)

- **The companion skill names AMIRA's new page address.** AMIRA moved from
  `…/s/amira/…` to `…/amira/…` on 2026-12-21 (DRE Site URLs). `SKILL.md` and
  `references/data-model.md` gave `amira_url` as `…/s/amira/item/<id>`; they
  now give `…/amira/item/<id>`, say that old links redirect, and tell the
  model to copy `amira_url` from the tool rather than build it. The
  evaluation answers keep `/s/amira/…`: they are checked against the
  committed snapshot, which predates the move.

## 1.49.0 — 2026-12-21

- **Page links follow the address Omeka publishes for the site.** With the
  DRE Site URLs module, AMIRA may drop `/s/` (`…/amira/item/5`), sit at the
  root of its host (`…/item/5`) or move to a host of its own, and every site
  on `/api/sites/<id>` carries its public base as
  `o-module-dre-site-urls:url`. Each crawl and freshness probe now reads it
  for `AMIRA_SITE_ID`, and the snapshot manifest records it as `siteUrl`
  (normalised, without a trailing slash). Every `amira_url`, item-set page
  and the `amira://dataset` URL are built from the served snapshot's
  `siteUrl`; no snapshot stores page URLs, so nothing goes stale. A probe
  that finds a different base (the module installed, reconfigured or
  removed) recrawls, so the served links always name the real address.
  Without the field, pages keep core's
  `<AMIRA_SITE_BASE>/s/<AMIRA_SITE_SLUG>`. Admin, IIIF, file and API URLs
  stay on `AMIRA_SITE_BASE`. A published value that is not an absolute
  http(s) URL fails the refresh and the current snapshot keeps serving.
- **Curator mode recognises every page form.** The rewrite that turns a
  private record's public URL into its admin page matches pages under the
  recorded base (either scheme, a root-hosted site and a site on its own
  host included) and the old `/s/<slug>/…` form on the primary host.

## 1.48.0 — 2026-12-18

- **MCP TypeScript SDK 2.6.0** (`@modelcontextprotocol/server` and `/client`
  2.6.0, `@modelcontextprotocol/node` 2.1.3). Migrates `SkillsExtension` off
  the deprecated `attach(server)` call to `new McpServer(info, { extensions:
  [skills] })`, and picks up `toNodeHandler` client-disconnect handling (`499`
  instead of `500`, immediate stream cancellation), linear-time stdio
  `ReadBuffer` reads, case-insensitive Host/Origin allowlist matching and
  `-32602` Invalid params for schema-invalid spec-method parameters. The
  experimental Events and Tasks extensions are not enabled.
- **MCP Apps SDK 2.2.0** (`@modelcontextprotocol/ext-apps`, from 2.0.4).
  Tree-shakes unused Zod locales in `ui://amira/app.html`, declares
  `_meta.ui.availableDisplayModes` (`["inline", "fullscreen"]`) on the UI
  resource (keeping `appCapabilities.availableDisplayModes` alongside it for
  hosts that do not yet read the resource metadata), and declares the standard
  `_meta.ui.entrypoints` on `get_collection_overview` alongside `"openai/ui"`
  (+9 tokens on the tool surface; `test/token-baseline.json` updated).
- **Crawl retries across Omeka S restarts** (#66). `502`/`503`/`504` responses
  and refused or reset connections are retried until
  `AMIRA_FETCH_UNAVAILABLE_SECONDS` (default `120`) have elapsed instead of
  stopping after four attempts.
- **Gating MCP conformance 0.2.0 & tooling maintenance.** Upgrades
  `@modelcontextprotocol/conformance` from `0.2.0-alpha.12` to `0.2.0` and
  makes the CI `conformance` job gating (drops `continue-on-error`), bumps
  `zizmor` to `1.33.1`, updates `biome.json` to the `2.6.11` schema and
  refreshes dev dependencies (`@biomejs/biome` 2.6.11, `typescript` 7.1.2,
  `@types/node` 22.20.8, `fflate` 0.8.4, `ignore` 7.0.18; #67).

## 1.47.0 — 2026-12-11

- **Full site-allowlist isolation across every Omeka S read.** Every item
  corpus crawl (`CORPUS_QUERIES`), `/api/item_sets` crawl and freshness probe,
  `/api/media` crawl, curator authentication probe default
  (`items?is_public=0&site_id=<AMIRA_SITE_ID>&per_page=1`) and `scripts/census.mjs`
  now pass `site_id` (`AMIRA_SITE_ID`, default `1`). Future sub-sites on the
  same Omeka S instance (whether autonomous like ICDL or reusing AMIRA
  templates) neither trigger spurious recrawls nor leak items, item sets or
  media into AMIRA snapshots.
- **No more hard-coded ICDL item-set denylist.** Because `/api/item_sets` is
  now natively scoped to `site_id`, `DEFAULT_EXCLUDED_ITEM_SET_IDS` is empty by
  default; `AMIRA_EXCLUDE_ITEM_SET_IDS` remains available for optional
  exclusions within the target site.
- **Site-aware snapshot provenance and cache partitioning.** `SnapshotManifest`
  now records `siteId` (older snapshots without it default to `1`),
  `assertSnapshotSource()` refuses snapshots crawled for a different site, and
  `snapshotCacheDir()` / `snapshotId()` partition non-default site IDs
  separately while keeping existing site-1 cache directories compatible.
- **`AMIRA_SITE_SLUG` and `AMIRA_SITE_ID` consistency and validation.**
  `amira://dataset` (`url`) and `get_collection_overview` (`data_snapshot.note`)
  now honour `AMIRA_SITE_SLUG` instead of hard-coding `amira`, and invalid
  `AMIRA_SITE_ID` or `AMIRA_SITE_SLUG` values are refused at startup.

## 1.46.1 — 2026-12-11

- **The ICDL item sets are excluded by default.** The ICDL import created
  them on AMIRA, so `AMIRA_EXCLUDE_ITEM_SET_IDS` now defaults to 51693
  (*ICDL Bibliographic Database*) and 51694 (*GDO Roundtables and
  Symposia*): no deployment setting is needed to keep them out of the
  `item_sets` corpus and `list_collections`. `0` excludes nothing.

## 1.46.0 — 2026-12-11

- **The ICDL bibliography stays out of the snapshot.** It moves to a
  separate site on the AMIRA instance (MongoDB2OmekaS issue 50). The item
  corpora were already crawled by template or set; the three instance-wide
  reads are now scoped. The freshness probe counts the AMIRA site's items
  (`site_id`, from the new `AMIRA_SITE_ID`, default 1) instead of every item
  on the instance, so the first refresh after upgrading recrawls once.
  Curator mode's private-item crawl adds the same `site_id`. Item sets
  listed in the new `AMIRA_EXCLUDE_ITEM_SET_IDS` are still counted against
  the probe but never enter the `item_sets` corpus or `list_collections`.

## 1.45.0 — 2026-12-09

No changes to tools, responses or data handling.

- **MCP TypeScript SDK 2.5.0** (`@modelcontextprotocol/server` and `/client`,
  from 2.4.0). The stdio bundle shrinks by 16% (`server/index.js` 2.63 MB to
  2.20 MB). The SDK's new text block for results with only `structuredContent`
  changes nothing here: every tool result already carries its JSON text.
  OpenTelemetry, which the SDK now depends on, stays off.
- **SDK diagnostics through the server's logger.** The SDK's own warnings
  (tool names, `x-mcp-header` declarations, schema fallbacks) now go to stderr
  with the `[amira] sdk:` prefix, once per process instead of once per HTTP
  request, and never to stdout. A unit test fails if building any server
  surface raises one.
- **Tool results checked against their output schemas at compile time.** The
  eleven tools that advertise an output schema type their callbacks with
  `ReplyFor<…>`, so a payload that drifts from the schema fails
  `npm run typecheck` as well as the SDK's runtime validation. `pageOf()` and
  `textResult()` now keep the types of the fields they carry.
- `biome.json` points at the Biome 2.6.9 schema, so `npm run lint` is silent
  again after the 1.44.1 dev-dependency update.

## 1.44.1 — 2026-12-08

Security maintenance release; no changes to tools or data handling.

- **Container image rebuilt** so it picks up Debian's OpenSSL 3.5.10 security
  update (`libssl3t64`, `openssl-provider-legacy`: CVE-2026-107494,
  CVE-2026-124709), which the scheduled image scan found in the published
  1.44.0 image (#64).
- **Lockfile advisories patched**: `cross-spawn` and `ws` (#62).
- Dependency maintenance: dev-dependency updates (#63) and `zizmor-action`
  0.9.2 in CI (#61).

## 1.44.0 — 2026-11-26

### Skills over MCP & Tool Search

- **Progressive-disclosure `amira-mcp` skill.** Rewrote the frontmatter
  description as a concise routing rule covering every corpus (Cluster
  Chronicles, ILAM *African Music*, semantic similarity, entity graphs,
  bibliography exports) and trimmed `.claude/skills/amira-mcp/SKILL.md` by half
  (from 26.2 KB to 13.0 KB). Deep corpus guidance and the five structured
  research workflows now load on demand from two new reference files
  (`references/special-corpora.md` and `references/research-recipes.md`).
- **Curator-only `amira-curator` skill.** Added a dedicated
  `.claude/skills/amira-curator/SKILL.md` covering private records, `admin_url`,
  `restricted` values, private full-text and transcript search/paging,
  `get_text_passages`, app admin links and retired authority duplicates. Served
  exclusively when `AMIRA_ACCESS=curator` with `cacheScope: "private"`
  (`ttlMs: 0`), and excluded from public servers and the local `.mcpb`.
  `curatorInstructions()` points to both skills while staying within the
  2,048-character limit.
- **Tool Search Tool tuning.** Expanded `INSTRUCTIONS` (still under 2,048
  characters) so hosts that defer tool loading know about every analytical tool
  family (`get_text_passages`, `get_similar_items`, `get_semantic_map`,
  `get_fulltext_map`, `compare_collections`, `get_data_quality`, chronicles),
  and sharpened descriptions on `search_research_items`, `get_similar_items`,
  `get_semantic_map` and `get_fulltext_map` for better BM25/regex recall while
  reducing total surface weight by 6 tokens (13,044 stdio / 13,788 HTTP).
- **HTTP smoke digest verification & docs.** `smoke:http` now verifies the size
  and SHA-256 digest of every served skill file; `README.md`, `ROADMAP.md` and
  `docs/curator.md` reflect Claude's public beta support for Skills over MCP.

## 1.43.1 — 2026-11-23

Fixes from an audit of 1.43.0: views that a late answer could overwrite, saved
state that a full storage could split, and retrieval scores that a tool's limit
could distort.

### MCP Apps

- **A view switch drops what the previous view was still loading.** When a host
  delivered a result for another view to the same frame while a request was
  in flight, for example a map while a bibliography search was loading, the
  late answer drew the old view over the new one. It also saved its state
  under the new result's instance. Every host result now advances a
  generation shared by all views. A response requested under an older
  generation neither renders nor saves, and neither do the graph's name
  lookup candidates. Whether a real host reuses a frame this way is untested.
- A failed host result leaves the view on screen, and its saved state now
  stays with it: the instance key changes only when a result renders.
- **Saved view state is written in one piece.** The entries and their eviction
  order were written separately, so a full storage quota could leave an entry
  that loaded although `save()` reported failure, and that was never evicted.
  The whole collection is now one versioned value (`amira-views`), and a
  refused write leaves the previous collection as it was. The per-instance keys
  1.43.0 wrote are removed on the first save, so state saved by 1.43.0 is not
  restored.

### Tooling

- **`npm run evaluate-retrieval` refuses a depth a tool cannot serve.** It
  asked cross-corpus `search` for at most 50 rows yet scored at the requested
  `k`, so `--k 80` reported missing rows as misses (precision and recall capped
  at 0.625 with every result relevant). A query is now scored only if its tool
  returned k rows or ran out of matches. A tool that caps its `limit`, a page
  the response budget cut short, or a judgment whose own `limit` is below `k`
  stops the run with the queries named, and no report is written. `--data`
  scores a snapshot directory other than `data/`.

## 1.43.0 — 2026-11-23

Views that come back as they were left, an image of the map and graph for the
assistant, and private transcripts for curators.

### MCP Apps

- **Views are restored after a replay** (#32). When a host shows the same
  result again, for example after reopening a conversation or recreating the
  iframe:
  - the bibliography returns with its filters, page, selected publications and
    export format;
  - the map returns with the opened place and its records;
  - the graph returns with its neighbour and the link whose records were listed.

  Each result of `search_publications`, `list_locations` and `get_entity_graph`
  carries a fresh `viewUUID` and its snapshot id in `_meta`, so two results never
  share state. The state saved per result is small, versioned and kept in the
  page's own storage. The saved call runs again, and its selection is applied
  only on the snapshot it was saved on; otherwise the status line says the
  selection was cleared. This has not yet been tried in a real host.
- **The map and graph as an image** (#31). A host that calls an app's own tools
  can ask the app for `get-screenshot`. It returns a PNG of the map or entity
  graph as the reader sees it, with the filters, selection and theme, plus that
  selection as text with each record's `amira_url`. The longest side is 64 to
  2048 px (default 1024) and the image is at most 1.5 MB. It was checked in
  Chromium; Safari and real hosts are not yet tested.
- The map outlines the opened place.
- **Curator mode:** a private record's title links to its Omeka admin page,
  marked private and never as a citation (#26).

### Curator mode

- **Private podcast and video transcripts** are paged by `get_podcast` and
  `get_video` (`include_transcript`, `transcript_offset`,
  `transcript_max_chars`, under `restricted`). They are also searched by
  `search_podcasts`, `search_videos` and `get_text_passages`, where rows and
  passages matched only there say `matched_in: "restricted_transcript"` (#26).
- A private item set says so on its own row in a collection, and the `search`
  schema describes `url` as the admin page for a private record (#26).

## 1.42.0 — 2026-11-23

The rest of the repository audit (#56–#59): protocol contracts, the curator
container's health check, test coverage, performance and documentation.

### Prompts, completions and skills

- **Prompts follow the tool profile.** A profile registers only the prompts
  whose core tools it serves: `visualization`, for example, no longer offers
  `person_profile` or `project_dossier`, which named tools it removes (#56).
- **Completions follow the exposure level.** Below `structured`, prompt
  arguments complete nothing, as the tools withhold those vocabularies; the
  `amira://record` kind completes only the kinds the server answers (#56).
- **`amira://record` keeps the real error.** A refusal or a deadline is
  reported as itself (`exposure_restricted: …`) instead of "not found" (#56).
- **Skills follow the SDK catalog's contract:** any spelling of a skill URI
  the SDK accepts finds the same file, and an unknown cursor is refused (#56).
- The companion skill covers Cluster Chronicles, `include_abstract` and
  `added_since`, and names the one app resource, `ui://amira/app.html` (#59).

### Container and operations

- **Curator containers are not restarted during their first crawl.** The
  image's health check allows a 10-minute start period (failures inside it do
  not count, and the first success ends it) and checks the address in `HOST`
  instead of always `127.0.0.1`; `docs/curator.md` shows how to lengthen it
  (#57).
- `npm version` also stamps `CITATION.cff`, so the version commit carries all
  three version files (#59).

### MCP Apps

- The map and timeline charts no longer hide their clickable marks from
  screen readers; the overview escapes the snapshot date, and the related
  view's seed label wraps before escaping (#59).

### Performance

- `get_entity_graph` hashes each edge once instead of once per evidence row;
  `list_groups` and collection counts no longer rescan every item per row.
  Results are unchanged (#58).

### Tests and tooling

- Both smoke tests call `search_chronicles`, `get_chronicle`,
  `list_publication_facets` and `get_fulltext_map`; the live API test runs
  Cluster Chronicles and subject authorities through their transforms (#57).
- `npm run lint` reports nothing; the packer refuses a truncated icon and never
  packs local Claude settings or agent worktrees (#59).

## 1.41.0 — 2026-11-23

Fixes from a repository audit (#44–#55), each with regression tests.

### Tools and data

- **Publication licences.** `get_publication` returns `license` ("CC BY 4.0")
  and `license_url`, read from `dcterms:license`, where the publications sync
  writes them (276 of 813 publications); citation notes include them (#45).
- **Series are not journals.** A venue that is a Series item (not crawled) no
  longer becomes a `journal` node in `get_entity_graph` and `resolve_entity`;
  `get_publication` still links it (#45).
- **`get_fulltext_map` counts the word asked for.** The exact form wins over an
  accented namesake (`role`: 685, not `rôle`'s 29); a query with no exact form
  counts every accented form under its own name (#44).
- **Facet namesakes stay apart.** `list_publication_facets` keys buckets by the
  linked record, so two authorities with one label keep their own counts and
  ids (#53).
- **Arguments.** An array of blank strings is `invalid_argument` instead of an
  empty result; `resolve_entity("null")` no longer matches every unlinked
  entity; `get_text_passages` counts an aliased id and its Omeka id once (#53).
- **Cache hints.** The snapshot-backed resources (`amira://record/*`,
  `amira://dataset`, `amira://export/*`) carry a 5-minute hint instead of
  inheriting the app HTML's 24 h; `prompts/list` and
  `resources/templates/list` get the fixed-list hint (#49).

### MCP Apps

- **Results that rendered empty or wrong now render:** `find_related` on a
  record (closest records by meaning), seeds found only in Cluster Chronicles,
  `get_entity_graph` edge evidence, and `search_publications` exports and
  citation pages (#50).
- **Only current selections are shared.** The graph clears a neighbour's
  records before sharing the next one; filters take effect only when their call
  succeeds; every view drops a slow earlier answer overtaken by a newer one;
  the bibliography runs one export at a time; a timeline bar outside the year
  filter explains itself instead of sending an inverted range (#51).
- The bridge reports a link the host refuses and disconnects its resize
  observer on teardown (#51).

### Curator mode

- **Pages keep their budget** after private rows gain `visibility`,
  `citation_note` and `admin_url`; rows that no longer fit move to
  `next_offset` (#54).
- **Public then private full text, one stream.** On a record with both, the
  private text starts once the public one is exhausted
  (`restricted.fulltext_starts_at`) and shares the page, instead of arriving one
  character per call; restricted values come with the first page only (#54).
- The keyword note follows the exposure level and covers publication facets,
  citation pages and exports; `get_publication`'s languages are gated like the
  other structured fields (#54).
- No shared caching for skills either; `/mcp` and `/metrics` answer with
  `Cache-Control: no-store`, and CORS reflects the validated Origin (#49).
- A media of a private record is private whatever its own flag, a private
  record's thumbnail is null, and private URLs are rewritten in more text forms.
- A non-JSON body gets 415 before parsing; an oversized body is refused without
  being read to the end; the authentication probe requires every row to be
  private; a redirected keyed request fails at once instead of being retried
  with the key (#55).

### Server and operations

- The startup snapshot is released after a refresh or a curator revocation
  instead of staying in memory (#46).
- A public HTTP server refuses to start when `AMIRA_MCP_TOKEN_FILE` is set but
  yields no token (#47), and when `AMIRA_TOOL_PROFILE` is not a known profile
  (#55).
- The snapshot writer removes a generation it failed to publish, survives a
  corrupt pointer, keeps the snapshot when the full-text map is unreadable, and
  clamps neighbour scores (#48).
- HTTP and stdio errors are logged; loopback detection ignores case; wildcard
  origins are refused in every spelling; a relay request id reused in flight
  aborts the older exchange (#55).
- CI's snapshot cache follows the crawler code; `refresh-data` builds the
  public bundle without the npm cache, verifies its digest and attests it; the
  weekly bundle keeps the full-text map through a GitHub outage; the release
  stamps `CITATION.cff` on `main` only at the tag's version; the server bundles
  drop zod's unused locales, about 360 KB each (#52).

## 1.40.0 — 2026-11-20

### Publications

- **Abstracts in search results, on request.** `search_publications` takes
  `include_abstract`: each summary then carries its first abstract (cut at 1,200
  characters, with `abstracts_total` when abstracts in other languages exist)
  and its subject headings, so a reading list needs no `get_publication` per
  record. Off by default; ordinary summaries are unchanged. The rows are longer,
  so the page budget holds fewer of them (26 of the 148 full-text publications
  per page, against 86 without), and `next_offset` pages the rest. The token
  baseline gains a `search_publications@abstract` probe; the tool surface grows
  by 29 tokens.

## 1.39.0 — 2026-11-20

### MCP Apps

- **The collection overview is a Claude entry point.** `get_collection_overview`
  carries `"openai/ui": { "entrypoints": [{ "type": "global" }] }` beside its
  `ui.resourceUri`, so Claude lists it in the sidebar and the + menu and people
  can open the overview without a prompt. Other hosts ignore the key; results are
  unchanged.
- **An icon for Claude.** `serverInfo.icons` carries the Africa Multiple emblem
  as an inline 96 px PNG (2.6 KB, `src/ui/icon-96.png`), which Claude shows over
  the app's views and on the overview's entry-point tile. Claude takes only an
  inline PNG or JPEG of 64-128 px under 10 KB and fetches no icon URL.
- **Safe-area insets.** The page pads itself by the host's
  `hostContext.safeAreaInsets`, so content stays clear of notches and the
  full-screen header.

## 1.38.1 — 2026-11-16

### Curator mode

- **Notes on private material inform instead of forbidding.** The server
  instructions, `restricted_match_note`, `citation_note`, the `restricted`
  block's note, the curator prompts, tool descriptions, the companion skill and
  `docs/curator.md` no longer tell the model not to quote or cite private text;
  they say what is private, that a private record has no public page (name it
  as private, with its `admin_url`), and that a private text of a public record
  is not on the public site, with whether to quote it left to the curator. The
  old wording made agents refuse to open or quote private full text for
  curators entitled to it. Fields, schemas and public mode are unchanged.

## 1.38.0 — 2026-11-16

### Curator mode

- **`get_text_passages` searches private texts.** On the curator server it
  accepts `research_item:ID` (and `item:ID`) and finds passages in the private
  full text of research items (the ILAM *African Music* OCR text) and
  publications, and in the private text of Cluster Chronicles works, so an
  agent can read the paragraphs around a phrase instead of paging a whole
  article 25,000 characters at a time. Matching, `radius`, `limit`, `offset` /
  `next_offset` and the match cap work as for public texts; offsets index the
  private text, as `fulltext_offset` / `text_offset` do on the detail tools. A
  passage from a private text says `matched_in: "restricted_fulltext"` (or
  `"restricted_text"`) and the result carries `restricted_match_note`, whose
  wording now names passages too, so a private passage of a public record is
  never presented as citable text. A publication gives its public passages
  first. Private podcast and video transcripts are still not searched.
- Public mode is unchanged: same schema, description and output, and research
  item ids are still refused as `unsupported_kind`.

## 1.37.0 — 2026-11-16

The Cluster Chronicles collection, with two new tools (38 core tools on stdio,
40 over HTTP), and fixes from a full test pass of the 38 tools through the
curator relay and a review of the 1.36.0 code.

### Cluster Chronicles

- **A new collection.** The cluster's writer-in-residence programme, catalogued
  on AMIRA on 16 November 2026 (item set 50105: 60 works by Elnathan John, Jean
  Luc Raharimanana, Umar Timol and Egara Kabaji), is a new snapshot corpus,
  `chronicles`, with two tools. `search_chronicles` filters by chronicler (or
  another credited or depicted person), form (essay, poem, still image, event,
  video), year, subject, place, language and keyword, reaching into the essays'
  and poems' verbatim text with a snippet; an unknown form or language returns
  `did_you_mean`. `get_chronicle` gives the credits with roles, the people a
  photograph depicts, linked and literal subjects and places, the related works
  and the video and podcast records they link to as typed ids, the images, and
  the text opt-in and pageable (`include_text`, `text_offset`,
  `text_max_chars`). Every abstract was written by a language model, and the
  record says so (`abstract_ai_generated`, `abstract_generated_by`).
- **The cross-cutting tools read it.** `get_collection_overview` counts it
  (`cluster_chronicles`, `chronicles_by_form`); `get_person` lists a person's
  works (`chronicles[]`, role `Depicted` for someone a photo shows) and counts
  shared works among collaborators (`shared_chronicles`); `find_related` counts
  chronicles in its subject, place and person pivots (`matched_chronicles`,
  `chronicle_count`, `related_chronicles` rows with ids); `get_entity_graph` has
  `chronicle` nodes and a `chronicle_count` on edges; `get_text_passages` takes
  `chronicle:` ids; `get_data_quality` counts essays and poems without text. A
  chronicle's people (credits and people depicted) are the same in all three
  people lists; a venue that is an institution's record and a relation to a
  video or podcast join that record's graph node. `fetch` does not serve
  chronicles (nor does `search` return them): it names `get_chronicle`.
- **Curator mode:** chronicles join the visibility index and counts; a private
  chronicle text is matched by `search_chronicles` (`matched_in:
  "restricted_text"`, flagged `has_restricted_text`) and paged under
  `restricted` by `get_chronicle`'s own `include_text` arguments.
- Snapshot schema v6: an older snapshot still loads (with no chronicles) and is
  reported stale, so a running server with live refresh recrawls it.

### Curator mode

- **Every cited record can be classified.** The curator crawl records the id of
  every private item on the instance, so records outside the crawled corpora
  (formats, podcast series, AI-model items, partner categories, venues that are
  not journals) carry `visibility` too, and a private one loses its public URL.
  Languages join the index and the overview's `visibility` counts. A curator
  cache written before this version has no list until its next full crawl.
- **Rows of the unified `search` and `fetch` documents** that cite a private
  record carry `visibility` and `citation_note`, not only the admin URL.
- **Media rows always carry `visibility`.** A private media row keeps its
  listing but has `url: null` and an `admin_url`; a thumbnail drawn from a
  private media is null; a private record has no `iiif_manifest`. More URL
  forms of a private record are rewritten inside strings (`http://`,
  `/api/items/<id>`, IIIF, `/files/…`).
- **A one-row JSONL export no longer gains the record's `restricted` block**;
  exports get the URL rewrite only.
- **Retired private duplicates no longer win name lookups.** A name shared by a
  public record and a private duplicate resolves to the public one, the private
  copy is listed after it and points to it with `possible_duplicate_of`.
- **Honest messages.** A private record is said to be never embedded, instead of
  "probably added since" the vector build (`get_data_quality` counts them apart
  as `private_not_embedded`); the ILAM full-text note no longer says the text is
  "never served here"; the instructions and prompts no longer promise an
  `amira_url` on every record. Results whose keyword also matched private full
  text say so (`restricted_match_note`, `curator_note` on `list_years`,
  `list_locations` and `compare_collections`). `restricted` says
  `has_fulltext: false` when asked for a full text the record lacks, marks
  truncated private values, and shares one size budget with the public window.
  Publications gain `has_restricted_fulltext`. `get_text_passages` explains that
  it does not search private full text.
- **The app views** show a private record as plain text marked "(private)", not
  as an empty link.

### Curator server and relay

- **The image no longer satisfies the explicit-cache check by itself.** It sets
  `AMIRA_DEFAULT_CACHE_DIR` instead of `AMIRA_CACHE_DIR`, so a curator container
  must set `AMIRA_CACHE_DIR` itself, and on Linux the image's own path is
  refused unless it is a tmpfs mount. Public containers cache where they did.
  **Deployments: add `AMIRA_CACHE_DIR` and `--tmpfs` to the curator service.**
- **A curator refresh keeps the full-text map and the semantic neighbours** when
  GitHub is unreachable, as the public refresh already did.
- **Tokens:** a name or hash repeated in the tokens file now grants nothing for
  it (appending a new line used to leave the old token valid): replace the line.
  Failed authentication is logged (never the token), and answered with 429 after
  20 failures a minute from one address; authenticated requests are limited per
  curator.
- **Omeka key:** a key file that stays unreadable for more than a minute is
  handled like a refused key. The fetch base is normalised once, so
  `AMIRA_API_BASE=http://web:80/api` no longer loses the key. An auth probe that
  could never pass (`items/123`) is refused at startup.
- **Lifecycle:** one crawl at a time, abortable at shutdown; the last
  confirmation time survives a restart; a store past its staleness limit retries
  on the fast schedule. An invalid `PORT` / `AMIRA_HTTP_PORT` refuses to start.
- **Relay:** a failed request is logged once and without the upstream body; each
  request has a deadline (`AMIRA_CURATOR_RELAY_TIMEOUT_SECONDS`, default 300); a
  non-MCP answer (a captive portal) gets its own message.
- **The image ships only `http.js` and `tokenCli.js`**, not the test library.

### Search, lists and detail tools

- **Keywords mean the same everywhere.** `search_projects`, `list_subjects`,
  `list_locations`, `list_collections`, `list_categories`, `list_journals`,
  `list_institutions` and `list_groups` match every word of a multi-word keyword
  and a quoted phrase exactly, as the instructions say; an empty quoted keyword
  is no keyword. Snippets show the terms together.
- **`get_text_passages`** matches one phrase with or without quotes, counts an id
  once whatever its spelling, and gives a reason per unavailable id.
- **`list_years`**: `dated_items` and `year_range` describe the `from`/`to`
  window. **`get_fulltext_map`**: years filter a group's articles and are refused
  on the overview. **`list_locations`** refuses impossible coordinates and
  inverted boxes. **`list_subjects`** gains `vocabulary: "unspecified"`.
  **`list_categories`** lists controlled format terms; free-text notes move to
  `category: "physical_notes"`.
- **Empty results explain themselves:** unknown universities, sections,
  languages, resource and publication types return `did_you_mean`; empty and
  past-the-end pages, empty exports, unknown typed ids get a hint.
- **Ids:** a bare id of another kind says what it is and which tool reads it;
  text that cannot be an id is `invalid_id`. `fetch` accepts bare ids, names the
  kinds it serves, and rejects `max_chars` below 1.
- **Text paging:** `*_next_offset` when truncated, a hint past the end, and a
  compact header on later full-text pages of `get_publication`.
- **`get_research_section`** matches "and" for "&" and refuses a conflicting
  `id` and `name`, as `get_person` now does. `get_snapshot_changes` says why
  history is unavailable and no longer links deleted records.

### People, organisations and the entity graph

- A full person name resolves in either order in `resolve_entity` and
  `find_related`. A place also used as a subject is one graph node. Related-item
  links are explicit edges, no longer co-occurrences that crowded out real ones.
- People lists agree across `get_person`, `find_related` and the graph:
  organisations and crew roles are left out, and the list carries a neutral note.
- `find_related`: a project value matching several projects is refused; pooled
  subjects and places are named in `matched_values`; sample lists follow a
  smaller `limit`; publication rows carry ids.
- `list_institutions` lists organisations that are neither institution nor group,
  and the overview counts them, so institutions + groups is every organisation.
  `list_cluster_partners` refuses an ambiguous category. `get_entity_graph`
  echoes capped bounds.
- **Removed:** `affiliated_persons` on `get_institution` (the same names are in
  `affiliated_person_refs`, whose rows now use `name` and `id`).

### Citations

- RIS dates are zero-padded. Working papers, theses and posts keep their venue
  beside a series (BibTeX `institution` / `school` / `howpublished`, RIS `T2`,
  CSL `container-title`); a report number is a `number`; BibTeX gains `address`
  and `keywords`; Wikidata ids are labelled as such.

### Packaging, release and docs

- A locally built `.mcpb` ships only the active snapshot generation.
- The release scans the image it publishes, attests CycloneDX SBOMs for the
  image and the bundle, and CI lints the workflows (zizmor). `mcp-publisher`
  1.8.9; Biome 2.6.8; `rimraf` and the direct `@hono/node-server` dependency are
  gone; `npm version` keeps `manifest.json` in step.
- `SECURITY.md` covers both modes; the roadmap carries curator step 2; the
  companion skill explains private records; tool counts in the citation metadata
  are tested against the registered tools; `server.json` in git is a placeholder
  stamped by the release.

### Settings and internals

- **Boolean settings accept the same spellings everywhere:** `1`/`true`/`yes`/`on`
  and `0`/`false`/`no`/`off`, in any case. `AMIRA_GUIDANCE=false` now turns the
  guidance off (it used to be ignored) and `AMIRA_SKILLS=on` works. An
  unrecognised value logs one warning naming the variable and keeps the
  default; the per-call settings treat an unsubstituted `${user_config.*}` as
  unset, like the others.
- No behaviour change, tool surface byte-identical: every setting is read
  through `src/env.ts`; the data layer is split into the store (`src/store.ts`)
  and its lifecycle (`src/storeLifecycle.ts`), the snapshot module into
  `src/snapshot/` (crawl, enrichments, probe, disk, HTTP); handlers read the
  store the policy bound for the call; each tool states its limit once
  (`limitParam`); the podcast and video tools share factories; error codes are a
  closed type; dead and test-only code is gone from the core.
- App views: the shared helpers, the router and the bootstrap are typechecked
  files instead of embedded strings; the views are formatted and checked in
  strict mode (null checks aside); the tools a view may call live in the view
  contract and are tested against the views. The token budgets and checks moved
  from `scripts/weigh.mjs` to `test/helpers/budget.mjs`.

## 1.36.0 — 2026-11-13

Curator access (#26, step 1): an internal, read-only curator mode that serves
private records to holders of a personal token, and a relay that lets the
Claude Desktop extension reach it. Without a curator token, the extension and
the public endpoint behave exactly as in 1.35.1.

- **The `.mcpb` relays to the curator server** (#26). Claude Desktop custom
  connectors can send no static header, so the extension gains an optional
  **Curator token** setting (`sensitive`: masked, kept in the OS keychain) and
  an advanced **Curator server URL** (default
  `https://data.africamultiple.uni-bayreuth.de/curator/mcp`), passed to the
  server as `AMIRA_CURATOR_TOKEN` and `AMIRA_CURATOR_URL`. With a token, the
  stdio process becomes a pure relay: a stdio MCP server on one side, a
  Streamable HTTP client of the curator endpoint (`Authorization: Bearer
  <token>`) on the other, forwarding every JSON-RPC message both ways
  unchanged. The client sees the curator server's own tools, resources,
  prompts, capabilities, instructions and `serverInfo`, in either protocol era,
  with its progress, logging and list-changed notifications; a cancellation
  aborts the forwarded request. It loads no snapshot, writes no cache and
  crawls nothing, so nothing private touches disk and no Omeka key is ever
  held locally.
- **The relay fails closed.** A rejected or revoked token (HTTP 401/403)
  answers the request, `initialize` included, with "curator token rejected or
  revoked; check the token in the extension settings, or clear it for the
  public dataset"; an unreachable server or another HTTP error gets its own
  clear message. Neither falls back to public data. The token is sent only in
  the header, removed from the process environment once read, and redacted
  from every log line and error. The URL must be `https://` (plain `http://` is
  accepted only for `localhost` and `127.0.0.1`, for tests) and carry no
  credentials. `AMIRA_CURATOR_TOKEN` is refused with `AMIRA_ACCESS=curator`, by
  the HTTP server and by `fetch-data`. An empty token, or the unsubstituted
  `${user_config.curator_token}` of an unset setting, is public mode: tool
  results, resources, prompts and `tools/list` are byte-identical to 1.35.1 on
  the released 1.35.1 snapshot.
- **Fixed: a curator server whose first crawl fails now retries on its own.**
  A transient failure with no data yet (Omeka unreachable, or a 502 while php
  restarts) used to be retried only when a curator request arrived, and the
  `/healthz` healthcheck sends none, so the container stayed unhealthy until
  restarted. It now retries on a timer, after 60 s and then backing off to
  every five minutes, and publishes the store once a crawl succeeds
  (`AMIRA_CURATOR_RETRY_SECONDS` sets the first delay). Public mode, whose
  first load reads local files only, is unchanged.
- **Curator mode with personal tokens** (#26, step 1). `AMIRA_ACCESS=curator`
  runs an internal, read-only endpoint for AMIRA's developers and data
  curators that also serves private records and private values. It crawls the
  Omeka API with a service key (`AMIRA_OMEKA_KEY_FILE`), added to each request
  inside the fetch and kept out of the API base, the manifest, errors, logs,
  `/healthz` and returned URLs. Clients authenticate with personal tokens:
  `AMIRA_MCP_TOKENS_FILE` lists one `name sha256hex` line per curator, compared
  in constant time and re-read every 2 s, so deleting a line revokes that
  curator without a restart; `node server/tokenCli.js <name>` generates a
  256-bit token. Each MCP request is audited with the curator's name and the
  tool, never a token or an argument. OAuth sign-in for the chat applications
  is the next step. See [docs/curator.md](docs/curator.md).
- **Curator mode fails closed.** It refuses to start without the key, the
  tokens, an explicit `AMIRA_CACHE_DIR` (meant for tmpfs) or a refresh interval
  shorter than `AMIRA_CURATOR_MAX_STALE_HOURS` (default 24); it refuses stdio
  and the `.mcpb` (which relay instead, above), `fetch-data` and a shared
  bearer token. A public server refuses
  to start with an Omeka key or a tokens file.
- **Private data is marked, never mixed in.** In curator mode every record
  carries `visibility`; a private record gets `admin_url` and a
  `citation_note` instead of `amira_url`, and its generated citation, BibTeX,
  RIS and CSL-JSON say it is private and link nothing public. Private values
  (`dre:mongoId`, `dre:security`, `dre:bitstream`, a private description, …)
  sit in a separate `restricted` block on detail results, never in the public
  fields. The private ILAM OCR full text (`bibo:content` on research items,
  read for the first time) and private publication full texts are searchable
  in `search_research_items` / `search_publications` and paged with
  `include_fulltext` on `get_research_item` (curator-only parameters) and
  `get_publication`. The overview and `amira://dataset` split counts into
  public and private.
- **Snapshots and caches are isolated by access mode.** The manifest records
  `access` (`public` for every new public snapshot; absent means public), the
  curator cache partition hashes the mode in (public partitions keep their
  hash, so existing caches stay valid), and each mode refuses the other's
  snapshot. Curator mode never loads the bundled snapshot, refuses data Omeka
  has not confirmed within the staleness limit, and drops its store, wipes its
  cache and refuses requests until a refresh succeeds when the key is not
  accepted. Its `/healthz` shows no counts.
- **`AMIRA_API_BASE`: a fetch base apart from the link base.** The crawl and
  refresh fetch from it (the full API URL, e.g. `http://web/api`), so a curator
  server beside Omeka keeps keyed requests on the internal network, and the
  key is only ever added to URLs under it. `AMIRA_SITE_BASE` remains the base
  of every returned link and of the snapshot identity (manifest, cache
  partition), so switching the fetch path orphans no cache; URLs Omeka builds
  from the internal host (`@id`, media files, thumbnails) are rewritten to the
  public site as they are read. An invalid value refuses to start. Unset, the
  fetch base is `AMIRA_SITE_BASE/api` as before.
- **A positive authentication probe.** Omeka answers an unknown, revoked or
  mistyped key with the anonymous data (HTTP 200), not an error, so a crawl
  alone would build a public-only snapshot labelled curator. Every curator
  crawl and refresh, and every cached snapshot older than the refresh
  interval, first requires a keyed `items?is_public=0&per_page=1`
  (`AMIRA_CURATOR_AUTH_PROBE`) to return a non-empty array; an empty one is
  treated like a 401/403 ("Omeka key not accepted or lacks view-all"). The
  service account needs `view-all` (a `reviewer` for now).
- **Public mode drops private content even if it arrives.** The crawl now
  splits every resource's private values off before transforming it and drops
  private resources, private media and links to them; loading a snapshot drops
  any private record or `restricted` block again. Omeka's anonymous API never
  sends these, so public output is unchanged: tool results, resources, exports
  and `tools/list` are byte-identical on the test fixture, and the new keys
  appear only in curator mode. The one visible difference is the `access`
  field in newly written snapshot manifests.

## 1.35.1 — 2026-11-10

A security release for the container image; the server itself is unchanged
from 1.35.0. Deployments that run the GHCR image should move to this one.

- **The container image ships without its fixable high and critical CVEs.**
  The 1.35.0 image carried ten, all inherited from `node:26-slim`: six in the
  copies of `brace-expansion` and `undici` that npm vendors, two in zlib and
  one in apt (counted for `apt` and `libapt-pkg7.0`). The runtime stage now
  applies Debian's security updates and removes npm, which the self-contained
  bundle never loads, and the base digest moves to the 5 November build. Trivy
  finds none left.
- **CI scans the image.** The container job fails on any fixable high or
  critical vulnerability, and a new weekly workflow (`image-scan.yml`) scans
  the published `latest` image and keeps an issue assigned to the maintainer
  open until a release clears it. Dependabot PRs are assigned to the
  maintainer too.

## 1.35.0 — 2026-11-07

The first published release since 1.33.0: the 1.34.0 tag never produced
release assets (its crawl ran while the upstream Omeka sync was writing), so
this release also ships everything listed under 1.34.0 below: explained
recommendations, `include_similar`, the `find_related` record pivot and
`get_semantic_map`. On top of it, a fix that brings the semantic tools back
on installs whose cache predates them, and a refactoring pass after the 1.33
and 1.34 semantic work: shared code where copies had begun to disagree, less
work and memory on the request path, a cheaper tool surface, and CI gates
that actually run. The refactor added or renamed no tool.

- **Semantic tools no longer go dark behind a newer cache.** At startup the
  newest snapshot wins, and a cache written by a server older than 1.33.0 (or
  while GitHub was unreachable) carries no neighbours: being newer than the
  bundled snapshot, it hid the bundled neighbours, and `get_similar_items`
  answered `semantic_unavailable` until the next upstream change, since a
  refresh only runs when Omeka changes. Startup now serves the best
  neighbours either snapshot holds (one with the semantic map first, then the
  newest build), and the next refresh writes them into the cache. Seen on a
  v1.33.0 install whose cache a v1.32 server had refreshed minutes earlier.
- **`AMIRA_SEMANTIC_RELEASE` is honoured at load.** `off` served the stored
  neighbours anyway and a pinned tag served whichever build a snapshot held;
  both now apply to every snapshot read, bundled or cached.
- **An unreadable `semantic_neighbours.json` costs the semantic tools, not the
  snapshot.** It used to reject the whole cache; the writer still verifies
  strictly, so a bad file is never published.
- **`get_semantic_map` explains neighbours without a map** (stored before
  1.34.0) instead of saying no corpus-vector release exists, and points to
  `get_similar_items`, which works.
- **Tool surface: about 1,000 fewer tokens per turn** (stdio 13,003 → 12,042,
  HTTP 13,896 → 12,841) with every field still documented. `tools/list` no
  longer repeats `$schema` (MCP reads a schema without one as 2020-12) or
  `propertyNames: string`, and output schemas drop `additionalProperties:
  false`; input schemas stay closed objects.
- **Semantic results share one record shape** (`title`, `type`, `omeka_id`,
  `amira_url`). `get_similar_items` and the `similar` block of the detail
  tools no longer return `id`, which repeated `omeka_id` as a string.
- **A typed id of the wrong kind names the right tool.** `get_podcast` with
  `video:540` is still `not_found`, now with `suggested_tool: get_video` and a
  message saying which kind the id is. All detail tools resolve ids through one
  registry of record kinds (`src/recordKinds.ts`).
- **Counts merge accent variants of unlinked values.** Facets keyed unlinked
  labels by `toLowerCase`, so `list_categories formats` listed "Vidéo/MP4"
  and "video/mp4" as two formats; every count now keys on the authority id or
  the folded label, as `find_related` already did. On the real snapshot every
  other `find_related`, `get_similar_items`, `get_semantic_map` and facet
  answer checked is unchanged.
- **Fixes:** `find_related entity_type=project` no longer matches the value
  `undefined` against items without a project; `get_semantic_map` reports
  `invalid_argument` like every other tool (it said `invalid_arguments`); the
  record resource (`amira://record/…`) follows the tool profile.
- **Faster and leaner.** The heavy indexes (record ids, semantic index,
  full-text map, entity graph) are built when a snapshot loads, and on a live
  refresh before the swap: the first `get_similar_items` call fell from 170 ms
  to 10 ms. `get_snapshot_changes` diffs per-record fingerprints
  (`fingerprints.json`, written with every snapshot) instead of keeping whole
  retained snapshots in memory. A refresh parses the new snapshot once, not
  three times. Each snapshot owns its folded-text cache. A server builds in
  0.3 ms instead of 2.8 ms (the HTTP transport builds one per request).
- **Tests and CI.** The real-bundle allowlist test now runs in CI (it skipped
  in every lane), and the Windows packaging step fails when it should.
  `weigh --check` fails when a probe stops being measured, and new probes
  cover `find_related@record`, `get_semantic_map@group` and
  `get_publication@fulltext+similar`. The evaluation set's identity questions
  run on every real crawl. The refresh tests no longer download from GitHub
  (`AMIRA_ENRICHMENT_BASE`, a test hook), and the unit suite went from 19 s to
  8 s. The app views' scripts moved to `src/ui/views/`, where Biome lints them
  and `npm run typecheck` checks them. CI reuses one crawl per week, and the
  release and data refresh share their gate (`.github/actions/verify-and-pack`)
  and no longer build twice.

## 1.34.0 — 2026-11-06

The second phase of semantic discovery (#12): recommendations that say why,
a pivot by meaning, and a map of the whole collection, all from the same
verified corpus vectors and still with no model at request time.

- **Explained recommendations** (#12, phase 2). Every neighbour that
  `get_similar_items` returns now says what the pair also shares in the
  catalogue: `shared` names up to three subjects, places (a place shares its
  country), people or the project, with `shared_counts` when there are more
  (research sections are too broad to count: nearly every pair shares one),
  and `basis: "wording_only"` marks a pair linked by wording alone. An agent can weigh a recommendation instead of
  reading similar wording as a link.
- **`include_similar`** on `get_research_item`, `get_publication`,
  `get_podcast`, `get_video` and `get_project` adds the same five explained
  neighbours as a `similar` block. A record without neighbours carries the
  reason there (`low_signal`, `not_in_release`, or the space unavailable at
  this exposure level or in this snapshot) instead of an error.
- **`find_related entity_type=record`**: a semantic pivot next to the
  subject, place, person and project pivots. The seed is any embedded record
  (an `omeka_id` or typed id); its 20 closest records by meaning, of any
  type, stand in for the matched records, and the `related_*` lists
  count what they share, per corpus (`video_count`, `podcast_count`,
  `project_count` and `section_count` join the usual research-item and
  publication counts on this pivot only). A seed without neighbours is a
  `no_neighbours` error that says why.
- **`get_semantic_map`**, a new tool: the collection as unnamed groups of
  records close in meaning. The crawl groups the clustered records by seeded
  spherical k-means over the same verified vectors (k-means++ starts, about a
  hundred records per group, at most 30 groups, low-signal records left out)
  and stores each group's member ids, nearest the centre first, in
  `semantic_neighbours.json`; `map.php` is not used, since the release
  checksum does not cover it. Without arguments the tool lists the groups,
  largest first, each with its type mix, most frequent subjects, countries
  and projects, and the records nearest its centre; `group` lists one
  group's records and `id` finds the group a record falls in. Groups are
  described by their contents, never named, and their ids hold for one
  snapshot. `get_data_quality` reports the number of groups. 36 core tools on
  stdio, 38 over HTTP; it joins the `discovery` profile.
- **Surface:** stdio `tools/list` 12,541 → 13,003 estimated tokens (+3.7%);
  the `discovery` profile's ceiling moves from 6,500 to 6,800 for its new
  tool. The token baseline is re-measured on the 6 November snapshot.

## 1.33.0 — 2026-11-06

Similarity by meaning across the whole collection, collections cited by their
project, and an explicit tier on every place.

- **`get_similar_items`**, a new tool (#12, phase 1): the records whose
  catalogue descriptions read most alike, across research items,
  publications, videos, podcasts, projects and research sections, with cosine
  scores and `amira_url`s. `types` narrows the answer exactly (the ten best of
  each type are kept), `limit` goes up to 10, and a record without neighbours
  says why: `low_signal` (too little own text, excluded by the producer) or
  `not_in_release` (newer than the vector build). It needs the `structured`
  exposure level, since the vectors encode subjects and places too, and joins
  the `research` and `discovery` profiles. 35 core tools on stdio, 37 over
  HTTP.
- **Verified corpus vectors, neighbours only in the bundle.** The crawl
  downloads the newest DRE Visualizations release
  `semantic-embeddings-v1-<build>` (`AMIRA_SEMANTIC_RELEASE` pins a tag or
  turns it `off`) and refuses it unless the model (`google/embeddinggemma-2`),
  768 dimensions, float32-le, L2-normalised rows, row count, byte length and
  SHA-256 all match its manifest. It then computes the neighbours of every
  record in the snapshot and stores them as `semantic_neighbours.json`, never
  the ~15 MB of vectors: no model and no vector at request time. Records
  absent from the snapshot are dropped before ranking and again at load, so a
  neighbour is always citable. The computation yields to the event loop, so a
  live refresh keeps serving; when no release verifies, the neighbours
  already served are kept. `get_data_quality` reports the release and its
  coverage per type, `amira://dataset` names the space
  (`amira:semantic_space`), and the release joins the snapshot id and the
  rolling-release signature. The crawl steps in CI and in the release and
  refresh workflows pass the read-only workflow token to list releases.
- **Collections are projects** (#18). Every research project exists in Omeka
  both as the project item and as the item set its records are filed in, and
  the set page now redirects to the project. The crawl reads each set's
  project (`dcterms:isPartOf`) and code (`dre:id`); older snapshots infer the
  project from the set's members. `list_collections` lists one row per
  project, cited by the project page, with `project_id`, `item_sets [{id,
  code}]` and the IIIF collection link (`project` only when its name differs
  from the set's title). The `collection` filter and `compare_collections`
  take a project id, `dre:id`, item-set id or code and all resolve to the same
  records. `get_research_item.collections`, export rows, the collection
  record, entity-graph nodes, snapshot changes and the ILAM full-text map cite
  the project page too. Membership follows each item's own project link, so
  nothing depends on the per-project item sets staying public.
- **`list_locations` rows carry `level`** (#3): `country` for a hierarchy root,
  `place` for everything under it (a city, region, province or site). An
  output field, not a filter, so stale connector schemas see it at once.
- **Surface and size:** stdio `tools/list` 12,223 → 12,541 estimated tokens
  (+2.6%); the `research` profile's ceiling moves from 10,450 to 10,700. The
  neighbours add about 0.6 MB compressed to the bundle (7.46 MB in 1.32.0).
  The token baseline is re-measured on the 6 November snapshot.

## 1.32.0 — 2026-11-04

The ILAM journal *African Music* (item set 27724) beyond its metadata. Its full
text is private in Omeka, so the public API never carries it and nothing here
reads or quotes it. DRE Visualizations v2.48.0 computed a full-text map from it
offline and committed only derived, public files; the server now serves them.

- **The map travels with the snapshot.** The crawl fetches two public files of
  DRE Visualizations at the pinned tag `v2.48.0` (`FULLTEXT_SOURCE` in
  `src/fulltextMaps.ts`): the map (ids, groups with AI-generated labels, the 8
  nearest neighbours by full-text embedding with cosine scores, and per-article
  country counts) and the word counts per year. Both are validated against
  their expected shape and stored, declared fields only, as
  `fulltext_maps.json` beside the snapshot; the manifest records the tag and
  article count, and a load fails if the two disagree. A failed fetch never
  blocks a refresh: the snapshot ships without the map, a live refresh keeps
  the files already served, and the surfaces below answer
  `fulltext_map_unavailable`. A snapshot from an older pin is stale. Every
  result is filtered to research items present in the snapshot and filed in
  the item set, and cites them by `amira_url`.
- **`get_research_item`** adds, for an article on the map,
  `closest_in_content` (its closest articles by full text, with titles, scores
  and `amira_url`s) and `full_text_map` (its content group, marked
  `label_ai_generated`, and the countries its text names, each with a note on
  method and limits). An ILAM article off the map says so.
- **`find_related entity_type=research_item`** pivots from an article to its
  closest articles by full text, with the subjects, people, countries and
  formats they share; the hub view names the seed by its title.
- **`mentions_country`**, a new research-item filter, keeps articles whose
  full text names a country at least three times (gazetteer counts, journal
  addresses excluded; country aliases apply), with `country_mentions` on each
  row. It is part of the shared selector, so `list_years`, `list_locations`,
  `compare_collections` and exports take it too.
- **`get_fulltext_map`**, a new tool: the content groups with sample articles
  and a caveat that their names are AI-generated (Claude Opus 5.5, from
  article titles) and experimental, the countries named across the journal,
  one group's articles (`group`), or the rate per 10,000 words per year of up
  to six words (`words`), with each year's word and article counts, years
  under 12,000 words or three articles marked `sparse`, and near forms
  suggested for words not counted (only words in 10 or more
  articles are). 34 core tools on stdio, 36 over HTTP; it joins the
  `research` profile.
- **Limits are stated where the data is served:** neighbour scores sit in a
  narrow band (compare ranks), a country mention is not a subject, and 657 of
  about 1,000 articles are on the map. Every surface needs the `descriptive`
  exposure level. Passage search over the text itself is a separate rights
  decision with ILAM and Rhodes University and is not offered.
- **Surface:** stdio `tools/list` 11,916 → 12,223 estimated tokens (+2.6%);
  the `research` profile's ceiling moves from 10,200 to 10,450 for its new
  tool. The token baseline is re-measured on the 4 November snapshot.

## 1.31.1 — 2026-10-29

The first published release of the 1.31 line. The v1.31.0 tag was never
published: its release build wrote `release-notes.md` into the checkout before
packing, and the packaging allowlist test stopped it, as it should. Under the
new immutability rule the fix ships as a new version rather than a moved tag.
Everything listed under 1.31.0 is in this release: one 181 KB app page for all
seven views with the selection shared with the model, a 242-token leaner tool
surface, structured content only where it is read, scrubbed output, a call
deadline, the skill's references visible without the Skills extension,
`/metrics` and an optional bearer token, immutable attested releases with a
published GHCR image, Biome lint, the Node 22.0.0 lane and the installed-bundle
check on Windows and macOS.

- **Release files stay out of the bundle.** `.mcpbignore` excludes
  `release-notes.md`, `*.sha256` and `*.tar`, which the release workflow writes
  into the checkout.
- **Tests run on the declared floor.** On Node 22.0.0 `fetch` is an accessor on
  `globalThis`, which `t.mock.method` refuses; the snapshot tests now replace it
  with a small restoring helper. The whole unit suite passes on Node 22.0.0.

## 1.31.0 — 2026-10-29 (tagged, not published)

What the IWAC server does well, carried over after a comparison of the two
servers on 28 October: one small app page, the selection shared with the model,
immutable and attested releases with a published image, and a leaner tool
surface. Tool names, arguments and result fields are unchanged; structured
content now travels only where a client reads it.

- **Apps: one page for all seven views.** Every app-rendering tool now points
  `_meta.ui.resourceUri` at `ui://amira/app.html`, which picks the view from the
  host's `toolInfo` (from the result's shape when a host sends none). The seven
  `ui://amira/<view>` resources are gone. Each had embedded its own copy of the
  Apps SDK and zod; together they weighed 4.7 MB (660–722 KB each). The one page
  is 181 KB, 471 KB once its script is decoded: zod's non-English locales are
  stubbed out of the browser bundle, the views script is minified, the map
  outline is written as integer relative moves, and the script ships
  gzip-compressed and is expanded by the browser's `DecompressionStream`. A unit
  test fails above 300 KB for the page or 500 KB for the decoded script. View
  CSS is scoped per view. The views, their table alternatives, keyboard use,
  allowlisted tool calls and theming are unchanged, and the page still loads
  nothing from the network. The resource is registered while any of the seven
  tools survives `AMIRA_TOOL_PROFILE`. The tools/list surface grows by 5
  characters.
- **Apps: the selection reaches the model.** The bibliography (filters and
  selected publications, or the page in view), the map (filters, the opened
  place and its research items) and the graph (centre, type chips, selected
  neighbour and the records behind its link) send a bounded summary through
  `ui/update-model-context` on hosts that advertise it: one update at a time,
  the newest winning, never a new turn, at most 25 records and 10,000 bytes,
  with cuts named in `truncated_fields`. Every record keeps its `amira_url`.
  Titles and filter values travel as JSON marked as research data, not
  instructions. On hosts that accept app messages, "Ask about this selection"
  sends a question carrying its own snapshot.
- **Leaner tool surface.** tools/list no longer carries the
  `±9007199254740991` bounds zod writes on every unbounded `.int()`:
  12,158 → 11,916 estimated tokens per turn on stdio (13,099 → 12,809 over
  HTTP). Validation is unchanged.
- **Structured content where it is read.** Tools with an output schema or an
  app keep `structuredContent`; the others return their compact JSON text
  alone, instead of the same bytes twice.
- **Clean output.** Control and private-use characters are scrubbed from every
  result, so a stray one in an Omeka field cannot break a link or a citation key.
- **Call deadline.** A tool call that has not answered within 60 seconds returns
  a `deadline_exceeded` error instead of holding the client.
- **The skill's references are visible without the extension.**
  `resources/list` names all four skill files with a title and a one-line
  summary, and the instructions (2,005 characters) point at
  `skill://amira-mcp/SKILL.md`; hosts without the Skills extension can now find
  and read the workflow and its references.
- **Prompts budget their calls.** Each prompt asks to batch independent calls
  (hosts stop after roughly 20 rounds) and to open with an evidence ledger.
- **HTTP: `/metrics` and an optional bearer token.** `/metrics` reports the
  request count and p50/p95 latency of recent `/mcp` requests, rate-limit
  buckets and refresh state. `AMIRA_MCP_BEARER_TOKEN` (or
  `AMIRA_MCP_TOKEN_FILE`) makes `/mcp` and `/metrics` require a token, for a
  reverse proxy that adds the header; `/healthz` stays open.
- **Immutable, attested releases and a published image.** A release guard
  refuses a version already published on GitHub or the MCP Registry; the
  release is created as a draft with this changelog section as its notes,
  filled with bytes whose SHA-256 the build job recorded, and only then made
  public. The tested image goes to
  `ghcr.io/am-digital-research-environment/amira-mcp-server` with build
  provenance, and the Registry publisher is pinned and checksum-verified.
- **CI.** Biome lint (rules only), `@types/node` held to the Node 22 floor, a
  Node 22.0.0 lane, and the packed `.mcpb` unpacked and smoke-tested on Windows
  and macOS (`scripts/mcpb.mjs unpack`). Agent worktrees under
  `.claude/worktrees/` stay out of local packs and the image build context.
- **Retrieval evaluation.** `npm run evaluate-retrieval` scores search tools
  against researcher-authored judgments (precision, recall, nDCG and MRR at k).

## 1.30.0 — 2026-10-28

The rest of the collaborator fix from the review of 1.27.0 answers. One
researcher's profile listed 51 collaborators; on the same snapshot it now
lists 7, the people the researcher recognised.

- **Publications pair people in the same role.** Two people share a
  publication only as co-authors or as co-editors. The editors of a volume are
  no longer collaborators of its chapter authors, and co-editing counts once
  per volume, although chapter records repeat the volume's editors.
  `top_collaborators` adds `shared_authorships` and `shared_editorships`;
  `shared_publications` is now their sum.
- **Large-team works add no collaborators.** Publications with more than ten
  authors stay listed but no longer feed `top_collaborators`;
  `large_team_publication_count` reports how many there are. A 25-author
  position paper had made 24 people one researcher's collaborators.
- **`collaborators_note`** (guidance on) says the list shows shared credits,
  not a measure of collaboration, and that `shared_recordings` counts joint
  podcast or video appearances. With the two new fields, `get_person` grows by
  about 100 tokens (25%) on the weigh sample.
- **Publication repository links** come from the linked identifiers.
  MongoDB2OmekaS now writes each ERef/EPub id as a `dcterms:identifier` link
  (label `eref-N`, the permalink as its target) and keeps only the URN in
  `bibo:uri`. `urls` takes the permalinks from there (from `bibo:uri` on older
  records) and then the URN, so citation and repository links keep the
  ERef/EPub page.

## 1.29.0 — 2026-10-27

Fixes from a review of 1.27.0 answers by the researchers they described.

- **`get_person` collaborators share the work.** A record links two people
  only when both hold a collaborative role on it. Production crew and
  custodial or sponsoring credits (sound engineer, transcriber, repository,
  sponsor, publisher, provider, copyright holder, owner, former owner, patron)
  no longer make collaborators, in either direction: a podcast's sound
  engineer had been listed among the speakers' collaborators. The records
  themselves are still listed under the person's podcasts and items.
- **The coverage note states the harvest's selection.** `coverage_note` now
  says that only works from 2019 on filed under the Cluster (its repository
  division or the EXC 2052 grant) are harvested, so a Bayreuth researcher's
  other publications are absent too, and asks that the profile be presented as
  a summary of the records. Told only the source, a researcher asked why the
  answer had not completed the list from ERef. The `person_profile` caveat and
  `docs/publications.md` say the same. `get_person` grows by about 50 tokens
  (15%) on the weigh sample.

## 1.28.1 — 2026-10-26

- **Dependencies:** `fast-uri` 3.1.9 (through `ajv`), for four moderate
  advisories (GHSA-w74x-v6f9-j3xg, GHSA-xhq7-xmqj-769h, GHSA-wjr9-j795-jxcr,
  GHSA-333x-w4r6-6crp). `npm audit` reports no vulnerabilities. No tool
  changes.

## 1.28.0 — 2026-10-26

Fixes from a test pass through the installed 1.27.0 connector.

- **`get_institution`** resolves a name made of whole words of one
  institution's name or variant, so an acronym in parentheses ("LACC") now
  finds the record `list_institutions` lists. When the words belong to several
  names, it returns `ambiguous_entity` with up to ten candidates. A fragment
  ("LAC") stays `not_found`.
- **Citation links on team lists.** `get_project` and `get_research_section`
  add `principal_investigator_refs` and `member_refs`, and `get_institution`
  adds `affiliated_person_refs` and an `amira_url` on each project. Each ref is
  `{label, omeka_id, amira_url}`, as `author_refs` on publications are. The name
  arrays stay unchanged. `get_research_section` grows by about 20% on the
  weigh sample.
- **`find_related` pivots on one person.** A `person` value matching several
  authority records ("Vierke") now returns `ambiguous_entity` with their ids,
  where it used to pool everyone matched into one set of counts. A full name or
  `person:<id>` pivots on that record, by id on linked credits. A name with no
  authority record keeps the old name match.
- **`get_person` collaborators are people.** Groups and institutions credited
  on the same record ("Institute of African Studies") no longer appear in
  `top_collaborators` or `collaborator_count`.
- **`search_projects`**: the `principal_investigator` example names a PI
  (`Alber, Erdmute`); `Baumann, Oliver` leads no project, so the old example
  found nothing.

## 1.27.0 — 2026-10-26

- **MCP TypeScript SDK 2.4.0**: `@modelcontextprotocol/server` and `client`
  2.4.0, `node` 2.1.2. `@hono/node-server` becomes a direct dependency pinned to
  2.x (2.1.5); it was a transitive 1.19.17.
- **The companion skill is served by the SDK's Skills extension**
  (`@modelcontextprotocol/server/ext/skills`), which replaces our own
  `skills/list`, `skills/get` and `resources/directory/read` handlers and the
  hand-declared capability. The SDK computes digests and sizes, checks every
  `resources/read` against the published entry, pages directory reads and
  declares the capability when it attaches. The build validates the skill
  through the same SDK loader, so a catalog the build accepts is one the server
  serves. For the same files, the skill URIs (`skill://amira-mcp/…`), the
  digests and the directory levels are identical to 1.26.0's, and the Inspector's
  `skills/list --verify --require-digests` passes. `AMIRA_SKILLS=0` still
  withdraws the whole surface. A host may notice the following:
  - `resources/list` lists the skill's `SKILL.md` alone, named `amira-mcp`
    with its description. The reference files stay readable through the new
    `skill://{+path}` resource template.
  - Directory entries carry each file's `size`.
  - `ttlMs` and `cacheScope` on skill results are sent on 2026-07-28
    connections only, where those fields exist.
  - A directory URI must be sent as listed, without a trailing slash.
  - Errors for an unknown skill or directory keep `-32602`, with the SDK's
    wording.
- **HTTP:** every 405 from `/mcp` now carries `Allow: POST`, an SDK fix that a
  test now pins.
- The skill tests and both smoke scripts read the skill through the client
  SDK's `SkillsClient`, which re-hashes every file against its digest.

## 1.26.0 — 2026-10-26

- **`get_person`** returns a `coverage_note` saying how to read its counts: they
  describe the records AMIRA holds, not the person's full work, and publications
  are harvested from University of Bayreuth repositories (EPub, ERef), so a
  partner-centre researcher's publications appear only if deposited there and a
  zero is not evidence that none exist. Until now only the `person_profile`
  prompt said this, and hosts rarely invoke prompts: in a traced answer about a
  partner-centre researcher, the zero reached the answer without its reason. The
  note is curatorial guidance, so `AMIRA_GUIDANCE=off` drops it; the tool list
  and its token baseline are unchanged.
- **Development:** happy-dom 21.0.4 replaces 20.x, closing a high-severity
  advisory (GHSA-834v-8h66-3h79) that failed `npm audit` and with it the first
  1.26.0 build. It only renders the MCP Apps in tests.

## 1.25.0 — 2026-10-20

- **`get_entity_graph`** takes `types`, a list of entity types to keep among the
  neighbours, applied before the node and edge bounds: a people-only graph used to
  lose its people to high-count languages, formats and subjects before the bounds
  were reached. Every graph now reports `neighbour_types`, the number of distinct
  neighbours of each type, so a filtered view says what it leaves out.
- **Entity-graph app** redrawn on the co-occurrence hub's encoding: one labelled
  sector per entity type, spoke length growing with the records behind a
  neighbour's strongest link, and labels on a common ring, so they no longer
  collide. Type chips filter through `types`. Selecting a spoke now lists that
  neighbour's links and opens the records behind the strongest one directly under
  the diagram; re-centring the graph is a separate button. The centre shows the
  seed's name rather than its type.
- **App preview** takes `seed`, `types` and `pseudonymise` URL parameters, for
  reproducible and anonymised figures of the graph.

## 1.24.0 — 2026-10-19

- **Person profiles are records, not assessments.** The `person_profile` prompt
  now states that a profile is compiled from the records AMIRA holds and
  reflects what the platform catalogues, not the person's full work, role or
  standing; that it is not an evaluation of the person or their scholarship;
  that gaps come from cataloguing and harvesting (the bibliography is harvested
  from University of Bayreuth repositories, so partner-centre publications may
  be missing) and absence of a record is not proof of absence; and that the
  answer should present records with their AMIRA links, open by saying it is
  not an assessment, and not rank, rate or judge the person. The server
  instructions carry a one-sentence version (1,943 of Claude Code's 2,048
  characters). Both are guidance, so `AMIRA_GUIDANCE=off` drops them; the tool
  list is unchanged.

## 1.23.0 — 2026-10-08

- **`get_person`** reports research-section roles in `as_section_principal_investigator`
  and `as_section_member`, each with its funding phase. It used to read projects
  only, so a section PI who leads no project came back as PI on nothing.
- **`get_person`** lists podcast episodes and videos the person speaks in or
  hosts (`podcasts`, `videos`, with role and totals). People who share them count
  as collaborators (`shared_recordings`), and a name credited only on a podcast
  or video now resolves.

## 1.22.0 — 2026-10-08

- **Guidance switch.** `AMIRA_GUIDANCE=off` serves the same tools without the
  curatorial guidance, for an evaluation's guidance-ablation condition: no
  server instructions, prompts or companion skill; no tool or resource titles
  and descriptions, no parameter descriptions and no
  `anthropic/alwaysLoad` hint; errors keep their `code` and a terse message
  without `suggested_tool`, `available_values` or advice; results drop the
  `*_hint` fields, the export `note` and person suggestions. Names, schemas and
  data are unchanged, and the default (`on`) changes nothing. The tool list
  weighs 12,040 estimated tokens on stdio with guidance and 8,485 without; the
  token baseline now records both.
- **Near-miss person suggestions.** A `search_persons` keyword or a
  `resolve_entity` query with `type=person` that matches nobody returns up to
  five authority names a typo away, in either name order and ignoring accents,
  each with its typed id and `amira_url`, plus a one-line `hint`: "Rudigr Seeman"
  now offers `Seesemann, Rüdiger`. Searches that match are unchanged.
  `resolve_entity`'s output schema gains the optional `suggestions` and `hint`
  (+60 tokens), so the `research` profile's surface gate rises from 10,000 to
  10,100.
- **Empty-result guidance.** `resolve_entity` without a `type` also offers
  person near misses when nothing resolves, and `get_person` lists them in
  `available_values` after the partial matches when a full name is not found.
  A filtered `search_*` call (research items, projects, publications, podcasts,
  videos, persons) that finds nothing carries a one-line `hint` to drop or
  broaden filters one at a time. Searches that match are unchanged, and no
  surface tokens are added. With `AMIRA_GUIDANCE=off` these go, and so do
  `search_research_items`' relaxation `suggestions` and place `did_you_mean`.

## 1.21.0 — 2026-10-08

- **Apps:** filter fields offer their values. In the bibliography, Language is a
  dropdown counted for the current search and Author suggests every catalogued
  name. In the timeline, Project ID becomes a Project dropdown by name and
  Subject suggests headings. In the map, Country is a dropdown. The widgets load
  these lists themselves through allowlisted tools (`search_projects` and
  `list_subjects` are new to the allowlist), so they add no model tokens. A field
  stays a text input until its list arrives or if the host refuses the call.

## 1.20.0 — 2026-10-07

- **Removed:** WissKI. `get_research_item` no longer returns `wisski_url`, and
  the snapshot no longer captures `dre:wisskiUrl`.
- **Capabilities:** `tools`, `prompts` and `resources` declare
  `listChanged: false`, since the lists never change while a process runs.
  2026-07-28 clients no longer hold a listen stream open for them.
- **Conformance:** the MCP conformance job runs against
  `conformance-baseline.yml`. Its 31 entries are checks that need the suite's
  own reference fixtures. Any other failure, or a baselined check that starts
  passing, fails the job.

## 1.19.0 — 2026-10-07

Implements the 6 October review, except WissKI links and licence/access-rights
filters, which were set aside.

- **Matching.** `country` compares the chain root exactly, with aliases
  (Côte d'Ivoire = Ivory Coast, DRC, Eswatini, …): `country=Niger` went from 390
  items to 86. `location` matches exactly, then by word prefix, with
  `did_you_mean` on a miss. Typed ids are accepted in both vocabularies
  (`item:`/`research_item:`, `pub:`/`publication:`) by every tool. `get_person`
  refuses name fragments. Folding covers curly quotes, dashes, œ/æ/ß. String
  arguments are trimmed. Multi-word keywords AND their words (`"quoted phrases"`
  stay literal). BibTeX escapes LaTeX specials.
- **Host fit.** Instructions shrink to 1,781 characters, under Claude Code's
  2,048 cut, with the citation rules first. Pages stop under 40,000 characters.
  Errors are text-only. Entry tools are always loaded. Profiles remove tools
  through the SDK and register only their apps. Limits clamp and echo on every
  tool. Behind a proxy, rate limiting keys on `X-Real-IP` or the right-hand
  `X-Forwarded-For` hop.
- **Snapshot schema v5.** Subject authorities (646 LCSH headings, 2,438 tags),
  media files on 1,419 items, record timestamps, contributor affiliation at the
  time, typed identifiers, provenance as linked institutions, GND identifiers,
  organisation name variants, every abstract with its language, podcast duration
  and transcript model, video thumbnails.
- **New capabilities.** Five prompts with argument completion; resources for
  records, the dataset and exports (`resource_link` from the search tools'
  `export` parameter); IIIF manifest and collection links; `has_media`,
  `added_since`/`modified_since`, podcast `language`, `vocabulary=lcsh|tag` and
  `near`/`bbox` filters; collaborators. The `search` ranker now matches word starts,
  weights by IDF and interleaves corpora on ties.
- **Engineering.** Hermetic tests (278), dated evaluation replay, Node 22/24/26
  plus Windows CI, SHA-pinned actions, least-privilege release with build
  attestations, a non-blocking conformance job, MCP Registry publication, a
  leaner `.mcpb` (6.96 MB), MCP SDK 2.3.1, Node ≥ 22.

Contract changes: error results carry no `structuredContent`; podcast/video `id`
is a string with a numeric `omeka_id`; `get_research_item.identifiers` and
`.provenance` are objects; pages may hold fewer than `limit` rows
(`response_limited`).

## 1.18.1 — 2026-10-05

Replaces the MCPB CLI's unused signing and editor stack with a focused unsigned
ZIP packer and the official manifest schema. This removes the unpatched
node-forge dependency that blocked the 1.18.0 release; both audits are clean.

## 1.18.0 — 2026-10-05

Implements the 5 October review.

- **Six research tools:** `resolve_entity`, `get_entity_graph`,
  `get_text_passages`, `compare_collections`, `get_data_quality`,
  `get_snapshot_changes`, all bounded and exposure-gated (33 core / 35 HTTP tools).
- **Seven MCP Apps** on the official Apps SDK: graph, map and bibliography join
  overview, sections, related and timeline.
- **Durable refresh:** immutable snapshot generations behind an atomic pointer,
  a cross-process writer lock, item-set signatures and a weekly forced crawl.
- **Identity:** typed graph ids, homonyms kept apart, deduplicated related
  counts, pageable snapshot-pinned evidence per edge.
- Shared query layer and snapshot-owned indexes (overview 15.6 → 0.4 ms median,
  snapshot load 437 → 198 ms). Tool profiles. Discovery ceiling raised to 14,000
  tokens.

## 1.17.0 — 2026-09-09

Publication RIS and CSL-JSON alongside BibTeX, bounded bibliography exports
through `search_publications`, and richer publication detail: conference
descriptions, page extent, supplementary links, access and rights statements,
thesis advisers, linked contributor and publisher ids.

## 1.16.0 — 2026-09-09

- `list_publication_facets` (27 core / 29 HTTP tools); language and subject
  filters shared by publication search and facets; ERef/EPub identifier aliases
  and series metadata preserved.
- BibTeX respects exposure settings. `fetch` error signalling and health recovery
  fixed. MCP App messages accepted only from the parent frame. Local HTTP binds
  to `127.0.0.1` by default. Snapshot counts and unique ids validated.

## 1.15.0 — 2026-09-04

Maps the nine new EP3 publication classes (newspaper articles, translations,
habilitations, master's and bachelor's theses, …) before they reach the snapshot,
ahead of the bibliography growing from 277 to 562 publications.

## 1.14.0 — 2026-08-12

Research items generate their own citations: `get_research_item` returns
`generated_citation` plus BibTeX, RIS or CSL-JSON, with tiered creator roles,
brace-protected corporate names and exposure-aware fallbacks.

## 1.13.0 — 2026-08-12

Skills over MCP (then the SEP-2640 draft): the companion skill is served over the
connection (`skills/list`, `skills/get`, skill files as resources) from a
build-time catalog with SHA-256 digests. Zero cost to the tool surface;
`AMIRA_SKILLS=0` withdraws it.

## 1.12.0 — 2026-08-04

Token budgets are measured and gated: `scripts/weigh.mjs` measures the
`tools/list` surface and every tool's response at its maximum limit against a
committed baseline (`test/token-baseline.json`).

## 1.11.0 — 2026-07-31

Pull-request CI across Node versions, manifest validation, dependency audit,
stdio/HTTP smoke tests; Origin and Host validation and graceful shutdown on HTTP;
strict input schemas; `isError` on tool failures.

## 1.10.0 — 2026-07-29

MCP TypeScript SDK v2. The server negotiates the 2026-07-28 revision
(`server/discover`, `resultType`) on both transports, keeps 2025-era clients
working, and emits public cache hints.

## 1.9.0 – 1.9.2 — 2026-07-27

- **1.9.2:** `get_video`/`get_podcast` accept string ids; the companion skill has
  one source of truth (`.claude/skills/amira-mcp/`).
- **1.9.1:** the unit suite no longer crawls the live API or writes to
  `~/.amira-mcp`.
- **1.9.0:** funding-phase Gantt (`list_research_sections`) and co-occurrence hub
  (`find_related`) apps.

## 1.7.0 – 1.8.0 — 2026-07-27

- **1.8.0:** collection-overview dashboard app; shared app chassis; palette
  sourced from DREVisualizations.
- **1.7.1:** an unset MCPB setting no longer leaks `${user_config.…}` into every
  `amira_url`.
- **1.7.0:** accent-insensitive matching everywhere; `fetch` pages text honestly;
  faster search; HTTP rate limiting; lighter tool surface; first MCP App
  (timeline).

## 1.6.0 — 2026-07-05

Publication full text (`bibo:content`) and `list_journals`; `AMIRA_EXPOSURE`
levels for the benchmark; in-process tool-layer test harness. Also ships
`list_cluster_partners` and periodic live refresh (1.5.0 was never tagged).

## 1.4.0 – 1.4.5 — 2026-06-18 to 2026-06-20

- **1.4.3–1.4.5:** Omeka ids and AMIRA links polish; release hygiene.
- **1.4.2:** `fetch` accepts the same transcript paging as `get_video`/`get_podcast`.
- **1.4.1:** `country` restored as a real filter; `fetch` omits video transcripts
  by default.
- **1.4.0:** opt-in transcripts, flat locations, zero-result relaxation hints,
  effective-limit echoes, structured errors.

## 1.2.0 – 1.3.0 — 2026-06-17

- **1.3.0:** remote Streamable HTTP transport with ChatGPT `search`/`fetch`.
- **1.2.0:** `list_years`; companion skill renamed `amira-mcp`.

## 1.0.0 – 1.1.0 — 2026-06-10

- **1.1.0:** `list_collections`, `collection` filter, thumbnails (snapshot
  schema v3).
- **1.0.0:** re-sourced from the public Omeka S API; renamed
  `amira-mcp-server`; `amira_url` citations; podcasts and YouTube videos with
  transcript search; subjects and tags merged.

## 0.1.0 – 0.2.0 — 2026-06-01

The `africa-multiple-mcp-server` era: 18 tools over the AMIRA dashboard's static
JSON. 0.2.0 added research-section funding phases and order-independent
person-name matching.
