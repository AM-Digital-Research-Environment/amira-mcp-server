# Tools by task

All 38 core tools are read-only. Results are compact JSON. Search/list tools return a pagination envelope:
`{ count, total_matches, offset, has_more, next_offset?, results[] }` (plus a `filters` echo of the
filters you actually passed). Every tool clamps an excess `limit` and echoes `requested_limit` /
`effective_limit`; a page that would exceed 40,000 characters stops early with `response_limited: true`
(keep following `next_offset`). `search_research_items` adds `also_by_subject` (items only a subject heading finds), `suggestions` (which filter to drop) and
`did_you_mean` (stored place names) when a strict combination matches nothing. Errors are tool results
with `isError` whose text is `{ error: { code, message, suggested_tool?, available_values? } }`.
String arguments are trimmed; a blank optional filter is ignored. Typed ids work in both vocabularies
(`item:`/`research_item:`, `pub:`/`publication:`, `section:`, `person:`, `organisation:`, `project:`,
`video:`, `podcast:`, `chronicle:`), including as the `id` of `get_*` tools. Every record carries a citable `amira_url`
(on the curator server, a private record carries `admin_url` and `citation_note` instead).

**Curator server only:** `search_research_items` and `search_publications` also match private full
text (rows say `matched_in: "restricted_fulltext"`), and `search_chronicles` a private chronicle text
(`matched_in: "restricted_text"`); `get_research_item` gains `include_fulltext`, `fulltext_offset`,
`fulltext_max_chars` for it, and `get_publication`'s same parameters (`get_chronicle`'s `include_text`,
`text_offset`, `text_max_chars`) reach private texts too. `get_text_passages` takes `research_item:`
(`item:`) ids there and searches the private full text of research items and publications and the
private text of chronicles: such passages say `matched_in` (`"restricted_fulltext"` /
`"restricted_text"`), their offsets index the private text, and `restricted_match_note` marks their
`text` as private even on a public record.

## Scoping

| Task | Tool | Notes |
| --- | --- | --- |
| Understand the whole collection | `get_collection_overview` | No args. Counts (incl. podcasts/videos), breakdowns, content date range, snapshot freshness. Call first. |

## Research items (~4,000, produced or documented by the projects)

| Task | Tool | Key params |
| --- | --- | --- |
| Find items about a subject | `search_research_items` | `subject` (e.g. "Islam", "Architecture") — tags are merged into subjects |
| Find items from a place | `search_research_items` | `location` — any level, a country OR a city (hierarchy-aware: "Nigeria" includes Lagos items); or `country` for the country level, exact name or alias ("Côte d'Ivoire" = "Ivory Coast"; "Niger" ≠ Nigeria) |
| Find items with media files | `search_research_items` | `has_media=true`; summaries show `has_media` and `media_types` |
| What's new | `search_research_items` | `added_since` / `modified_since` (ISO date) — record timestamps in AMIRA, not content dates |
| Hand over a whole result set | `search_research_items` | `export=csv` or `jsonl` → a `resource_link` to read with `resources/read` |
| Find items by a contributor | `search_research_items` | `contributor` (either name order) |
| Items in a project / section / university | `search_research_items` | `project_id` (Omeka id preferred), `research_section`, `university` |
| By media type / language / format | `search_research_items` | `resource_type`, `language` (name or any ISO code incl. legacy `fre`/`ger`), `genre` (format descriptors) |
| By date | `search_research_items` | `year_from`, `year_to` (overlaps the item's derived content-date range; rights/admin dates are not used; inverted ranges return `invalid_range`) |
| Free text | `search_research_items` | `keyword` (titles, description, abstract, ToC, identifiers); every word must match, `"quoted phrase"` matches literally |
| Full record of one item | `get_research_item` | `id` / `omeka_id` (e.g. `9902`) or `research_item:9902` — includes typed `dates`, place hierarchy, affiliation at the time, provenance links, typed identifiers, `media[]`, `iiif_manifest`, related items |
| ILAM articles that write about a country | `search_research_items` | `mentions_country` — *African Music* articles whose (private) full text names the country 3+ times; rows carry `country_mentions`. Works in `list_years` / `list_locations` / `compare_collections` `filters` too |
| Cite one item | `get_research_item` | Same call: `generated_citation` (ready to paste) + `bibtex`; `citation_format=ris` / `csl-json` swaps the export for `ris` / `csl_json`. The curated `citation[]` exists on only 31 items — prefer it verbatim when present |

Filters are AND-combined and all optional. Default `limit` 20 (max 100).

## Projects

| Task | Tool | Key params |
| --- | --- | --- |
| Find projects | `search_projects` | `keyword`, `university`, `research_section`, `principal_investigator`, `member` (either name order), `institution` (funder) |
| Full project detail | `get_project` | Omeka `id` (e.g. `37700`) or `project:37700` — item breakdown, items with media, top subjects, ten sample items; `include_publications=true` adds `team_publications`, the works its leaders and members wrote or edited |

`item_count` distinguishes projects with research items from registry-only entries.

## Research sections

| Task | Tool |
| --- | --- |
| List the cluster's thematic sections (+ funding phase, PIs, counts) | `list_research_sections` |
| One section's description, website, and projects | `get_research_section` (`name` or `id`) |

## People & organisations

| Task | Tool | Key params |
| --- | --- | --- |
| Search people | `search_persons` | `keyword` (either name order), `affiliation` |
| Full person profile (project and section PI/member, contributor, author, podcast/video speaker, chronicler or person depicted) | `get_person` | `id` for exact identity, or a complete `name` (homonyms and fragments return candidates) — either order resolves to 'Surname, Forename'; adds `identifiers` (GND…) and `top_collaborators` |
| List / detail institutions | `list_institutions` / `get_institution` | `keyword` / `name` or `id`; acronyms such as "UJKZ" resolve (get_institution also resolves groups); the profile lists its projects, people, items and the newest 25 publications it published, funded, wrote or granted a degree for |
| Africa Multiple partner institutions by category | `list_cluster_partners` | Optional `category` (`amrc`, `privileged`, `cooperation`, `global`) |
| List research groups | `list_groups` | `keyword` |

## Discovery facets (vocabulary)

| Task | Tool | Notes |
| --- | --- | --- |
| Subjects ranked by item count | `list_subjects` | Tags merged in; each subject links to its own authority page and says whether it is an LCSH heading (with `authority_uri`) or a free tag; `vocabulary=lcsh|tag` filters |
| Places ranked by item count | `list_locations` | Flat list of every place — countries and the places under them together (hierarchy rolled up, so an item from Lagos counts toward both Lagos and Nigeria); `level` is `country` or `place` (city, region or site); optional exact `country`, `near: {latitude, longitude, km}` or `bbox: [west, south, east, north]`; returns coordinates and Wikidata ids |
| Collections ranked by item count | `list_collections` | One row per project collection (cluster and external), cited by the project page, with its item set(s), collection `code` and IIIF links; feed the id, code or title into the `collection` filter of search_research_items |
| Formats / languages / resource types | `list_categories` | `category` ∈ formats (alias: genres) / languages / resource_types |
| Coverage over time (date histogram) | `list_years` | `bucket` = year/decade; `from`/`to` window; `sort` = chronological/count; ranged items count in every year they span; rights/admin dates are not used. Renders as an interactive chart in MCP Apps hosts; the JSON is identical everywhere else |

**Charts (MCP Apps).** Seven tools render inline in hosts that support the `io.modelcontextprotocol/ui`
extension. They share one app resource, `ui://amira/app.html`, which picks the view from the tool:

| Tool | View |
|---|---|
| `get_collection_overview` | stat tiles + ranked breakdowns |
| `list_years` | year/decade histogram |
| `list_research_sections` | funding-phase Gantt with a "now" marker |
| `find_related` | radial co-occurrence hub, including publication-only seeds |
| `get_entity_graph` | bounded typed graph, node navigation and paginated evidence |
| `list_locations` | offline map, country filtering, missing coordinates and item evidence |
| `search_publications` | filters, persistent selection (25 max) and host-mediated BibTeX/RIS/CSL-JSON downloads |

This changes nothing about how you call them or what you read: the JSON payload is byte-identical and
the rendering is a host-side affordance. Do not describe the chart in prose as if it were the answer —
read the numbers from the payload and cite as usual.

## Bibliography & journals

| Task | Tool | Key params |
| --- | --- | --- |
| Search publications — incl. INSIDE full text | `search_publications` | `keyword` (title, abstract, venue, subjects, and the extracted full text of open-access PDFs — full-text hits flagged `matched_in: "fulltext"` + a `fulltext_snippet`), `author`, `type`, `venue`, `subject`, `language`, `has_fulltext`, `year_from`/`year_to`, `added_since`; `include_abstract=true` adds the abstract (first 1,200 chars) and subjects to each row; `sort=relevance` puts the best keyword matches first (default newest) |
| Full publication + citation export (full text opt-in) | `get_publication` | Omeka `id` or repository alias; `citation_format=bibtex` (default), `ris`, or `csl-json`; linked authors/editors/publisher/venue, conference details, page extent, access statements and thesis advisers. `include_fulltext=true` + `fulltext_offset`/`fulltext_max_chars` for extracted text (cap 25k chars/call); `fulltext_section_offsets` gives the offsets of the introduction, the conclusion and the back matter |
| Which projects stand behind a publication? | `get_publication` | `include_projects=true` adds `author_projects`: the projects its authors and editors lead (`led_by`) or belong to (`members`), best supported first, `named_in_text` when the full text names the project. AMIRA has no direct link, so say that it is through the person |
| Export a filtered bibliography | `search_publications` | Simplest: `export=bibtex` (or `ris`, `csl-json`, `csv`, `jsonl`) returns one `resource_link` to the whole file. Inline alternative: `citation_format=…` replaces summaries with entries, max 25 records and 44,000 UTF-8 bytes per page; follow `next_offset` even when `count` is below the requested limit (`response_limited` marks byte-limited pages) |
| Count publication types, years, languages, subjects, authors/editors or venues | `list_publication_facets` | `facet` plus the same filters as `search_publications`; counts cover the complete filtered corpus, not just a search page. One publication counts once per value; `missing_values` reports missing metadata |
| Journals the cluster publishes in | `list_journals` | `keyword`; ranked by publication count, with ISSN + country; feed `journal:ID` (that one journal) or the title into the `venue` filter |

## Podcasts, YouTube videos & Cluster Chronicles

| Task | Tool | Key params |
| --- | --- | --- |
| Find podcast episodes | `search_podcasts` | `keyword`, `series`, `person`, `language`, year range; results carry `date_status` and `duration` |
| One episode (transcript opt-in) | `get_podcast` | `id` (from search, or `podcast:ID`); duration, audio file, `transcript_generated_by` (the model that transcribed it); `include_transcript=true` + `transcript_offset`/`transcript_max_chars` for the text |
| Find Cluster Chronicles works (writer-in-residence) | `search_chronicles` | `person` (chronicler, other credit or person depicted), `form` (essay, poem, still image, event, video), `year_from`/`year_to`, `subject`, `place` (any level, or a literal venue), `language`, `keyword` (text hits carry `matched_in: "text"` + `text_snippet`). `people`, on the first page, says who made the works found |
| One chronicle (text opt-in) | `get_chronicle` | `id` (from search, or `chronicle:ID`); credits with roles, `depicts`, subjects/places (literal ones have `amira_url: null`), `related` works/videos/podcasts as typed ids, media, `abstract_ai_generated` + `abstract_generated_by`; `include_text=true` + `text_offset`/`text_max_chars` for the text |
| Find videos — incl. INSIDE transcripts | `search_videos` | `keyword` (transcript hits flagged `matched_in` + a `transcript_snippet`), `playlist`, `speaker`, `language`, year range |
| One video (transcript opt-in) | `get_video` | `id` (from search; string or number both work); `include_transcript=true` to include it, paged via `transcript_offset`/`transcript_max_chars` (cap 25k chars/call) |

**Paging large text.** On the `get_*` tools the window is exactly what you asked for. On the remote
`fetch` tool it is sized to what `max_chars` leaves after the record's metadata header, so always
advance by the reported `*_returned_chars` rather than by your requested size. If `max_chars` is too
small to fit any of the text, `fetch` says so (`*_included: false` + a hint) instead of returning a
silently truncated slice.

**Accents are folded everywhere.** All keyword/subject/place/venue/title matching is
accent-insensitive: `Côte d'Ivoire` and `Cote d'Ivoire` are the same query in every tool. Do not
re-run a search in a second spelling.

## Cross-entity discovery

| Task | Tool | Key params |
| --- | --- | --- |
| What connects to X? | `find_related` | `entity_type` (subject/location/person/project) + `value`; a person is a full name or `person:<id>` (a surname shared by several people returns their ids), and the projects they lead or belong to come with it |
| What themes does the collection fall into? | `get_semantic_map` | No arguments: the groups (largest first) with size, `by_type`, `top_subjects`, `top_countries`, `top_projects` and `closest_to_centre`; `group` lists one group's records (nearest the centre first, `types` to narrow); `id` finds the group a record falls in, with its `rank_in_group`. Groups are unnamed and renumbered per build |
| What surrounds this record, by meaning? | `find_related` | `entity_type=record`, `value` = an `omeka_id` or typed id: its 20 closest records by meaning, of any type, stand in for the matched set; `related_*` counts what they share, per corpus (`research_item_count`, `publication_count`, `video_count`, `podcast_count`, `chronicle_count`, `project_count`, `section_count`) |
| Which ILAM articles are closest in content? | `find_related` | `entity_type=research_item`, `value` = an *African Music* article id: its closest articles by full text (`closest_in_content`), with what they share in the `related_*` lists |
| What reads like this record, in any corpus? | `get_similar_items` | `id` = an `omeka_id` or typed id (`publication:29919`) of a research item, publication, video, podcast, project or section; `types` to narrow (e.g. `["podcast","video"]`); `limit` ≤ 10. Cosine scores over EmbeddingGemma 2 vectors of catalogue descriptions. Each result has `basis`: `shared_metadata` with `shared` {subjects, places, people, project} it also shares, or `wording_only`. No neighbours → `no_neighbours` = `low_signal` (too little own text) or `not_in_release` (newer than the vector build) |
| Recommendations while reading one record | `get_research_item` / `get_publication` / `get_podcast` / `get_video` / `get_project` | `include_similar: true` adds a `similar` block: the same five explained neighbours, or why there are none |

Returns ranked related projects, sections, subjects, people, countries (rolled up to each place's
top-level country), formats (with co-occurrence counts) plus slim sample items. For subject/person
seeds the bibliography joins in: `matched_publications` + up to 10 `related_publications`. The go-to
tool for relational questions. Matching: subject = substring on labels (incl. former tags); person =
name in either order; location = any hierarchy level; project = id/label. The rule is echoed in
`matching`, and `matched_items` counts *items* (so it can differ from a `list_subjects` heading count).

## The ILAM full-text map

The full text of ILAM's journal *African Music* (collection 27724) is private: no public tool reads or
quotes it. DRE Visualizations derived public numbers from it offline, and the server serves those.
(The curator server pages it in `restricted`: private in AMIRA, not on the public site; whether to
quote it is up to the curator.)

| Task | Tool | Key params |
| --- | --- | --- |
| What does the journal cover, by content? | `get_fulltext_map` | No args: content groups with sizes and two sample articles each, unclustered count, countries named across the journal (articles and mentions), coverage |
| Articles in one content group | `get_fulltext_map` | `group` (id from the overview or from `get_research_item`'s `full_text_map.group`) |
| How a word's use changed over time | `get_fulltext_map` | `words` (1–6 single words, case-insensitive), optional `year_from` / `year_to`: counts and rates per 10,000 words per year, with each year's words and articles; `not_counted` words get `similar` forms |
| An article's neighbours and group | `get_research_item` | `closest_in_content` (up to 8, cosine scores) and `full_text_map` (`group`, `countries_named`) |

Read the caveats each response carries: group names are **AI-generated** and experimental (say so
whenever you show one, and judge a group by its articles); neighbour scores sit in a narrow band, so
compare ranks; country counts come from a gazetteer (3+ mentions, journal addresses excluded) and a
mention is not a subject; word counts cover words in 10+ articles, without stemming, and `sparse`
years give unstable rates. Only 657 articles are on the map; an ILAM article off it says so
(`full_text_map.on_map: false`). Unavailable map → `fulltext_map_unavailable`.

## Prompts and resources

| Prompt | Arguments | Use |
| --- | --- | --- |
| `literature_review` | `topic`, `year_from?`, `year_to?` | Bibliography + research data on a topic |
| `project_dossier` | `project` | One project's team, holdings, places, periods and connections |
| `person_profile` | `name` | Disambiguation, profile, graph and publications of one person |
| `place_report` | `place` | What the collection holds about a place |
| `transcript_evidence` | `query` | Quoted passages from transcripts and open-access full texts |

Arguments autocomplete from the snapshot's authority names in hosts that support completion.

| Resource | Content |
| --- | --- |
| `amira://record/{kind}/{id}` | Any record as JSON (`research_item`, `publication`, `project`, `section`, `person`, `organisation`, `podcast`, `video`, `chronicle`, `location`, `subject`, `collection`, `journal`, `playlist`) |
| `amira://export/{corpus}/{format}/{query}` | The file behind an `export` link |
| `amira://dataset` | schema.org Dataset description of the snapshot, for citing the data set |

## Worked patterns

- *"What does the collection hold on Islam in West Africa?"* → `get_collection_overview` →
  `list_subjects keyword=Islam` → `search_research_items subject=Islam` (+ `country`) →
  `get_research_item` on the best hits → cite each `amira_url`.
- *"Map a person's footprint."* → `get_person name="Ulli Beier"` (projects, items, publications).
- *"Where is decoloniality discussed in cluster talks?"* → `search_videos keyword=decolonial` →
  `get_video` for the transcript context → cite the AMIRA `amira_url`; add the watch `url` only as a
  secondary link if useful.
- *"How do Arts & Aesthetics projects relate to a place?"* → `search_projects research_section="Arts & Aesthetics"`
  → `find_related entity_type=location value="Nigeria"`.
- *"Which *African Music* articles are closest to 'Elephantiasis and music'?"* →
  `search_research_items keyword="Elephantiasis and music" collection=27724` → `get_research_item`
  (`closest_in_content`) or `find_related entity_type=research_item` → cite each `amira_url`, and
  say the neighbours were computed from full text this server cannot show.
- *"How did *African Music* write about the mbira over time?"* → `get_fulltext_map words=["mbira"]`
  (flag `sparse` years) → `search_research_items mentions_country="Zimbabwe" collection=27724`.
- *"What do cluster publications say about migration control?"* →
  `search_publications keyword="migration control"` (watch for `matched_in: "fulltext"`) →
  `get_publication include_fulltext=true fulltext_max_chars=25000` and page onward → cite the
  `amira_url`, with the DOI as a secondary link.

## Identity, evidence and comparisons

| Task | Tool | Key params and bounds |
| --- | --- | --- |
| Disambiguate a label or resolve a typed ID | `resolve_entity` | `query`, optional `type`, `limit` ≤50, `offset`. Read `ambiguous`, `resolved`, `omeka_id`, `amira_url`; literals have no fabricated authority URL |
| Follow one entity's relationships | `get_entity_graph` | `seed` from resolver (or `item:`/`pub:` ids); optional `types` keeps only those neighbour types, applied before the bounds (`neighbour_types` counts all); ≤100 nodes, ≤200 edges, 42,000 JSON bytes. Edges distinguish explicit links from per-corpus co-occurrence; one source sample each, `truncated` marks omitted edges |
| Read all evidence for an edge | `get_entity_graph` | Same `seed`, `edge_id`, returned `snapshot_id`, `offset`, `limit` ≤50. `snapshot_changed` means restart from a new graph |
| Find cited passages in chosen documents | `get_text_passages` | `ids` (1–10 typed publication/video/podcast/chronicle IDs; `pub:` works too), `keyword`, context `radius` ≤500, `limit` ≤20. Original UTF-16 offsets; every match reachable via `next_offset` (10,000 per document cap, flagged); requires full exposure. Curator server: `research_item:` ids and private texts too, passages marked `matched_in` |
| Compare projects or collections | `compare_collections` | `cohorts` (2–4 `{type: project/collection, id}` objects), common `filters`. Each cohort has total/matched items, missingness, date range and top type/language counts |
| Check metadata coverage | `get_data_quality` | No args; snapshot provenance, missingness, text availability, unresolved references and refresh state |
| Inspect local snapshot changes | `get_snapshot_changes` | Optional `from_id`, `to_id`, `corpus`, `offset`, `limit` ≤100; pin IDs for paging. `history_unavailable` is expected with fewer than two retained same-source snapshots |

`list_locations` and `list_years` accept nested `filters` with the shared research-item
selector. `location_id` selects an exact place authority and its descendants; `location`
remains a label search. Map counts are per distinct item/place and include ancestors,
so they overlap. Countries without finer metadata are not city observations.

`find_related` remains a broad label pivot. Each related row now has `omeka_id`,
`amira_url`, `research_item_count`, `publication_count`, and their sum `count`.
Contributor roles and repeated city/country references count once per source record.
`seed_candidates` exposes ambiguous seeds; use the exact graph tool for identity-sensitive work.
