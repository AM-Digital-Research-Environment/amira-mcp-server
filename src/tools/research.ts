import { schemaOnce } from "./schemaOnce.js";
import type { ToolMap } from "./policy.js";
import { citedUrl } from "../visibility.js";
import { z } from "zod";
import { refreshStatus } from "../data.js";
import { callStore } from "./callStore.js";
import { allowFullText, allowStructured } from "../exposure.js";
import { CORPORA } from "../types.js";
import { entityGraph, entityEdges, entitySchema, entityTypes, edgeSchema, evidenceSchema, graphIndex, resolveEntities, resolvedEntitySchema } from "../entityGraph.js";
import { researchFilterError, researchFilters, selectResearchItems } from "../researchItemQuery.js";
import { foldCached, fold, foldedMatches } from "../text.js";
import { APP_UI_META } from "./apps.js";
import { snapshotId } from "../snapshotIdentity.js";
import { retainedSnapshots, snapshotDiff } from "../snapshotHistory.js";
import { itemUrl } from "../urls.js";
import { canonicalTypedId, parseTypedId, stripTypedId } from "../typedIds.js";
import { itemsOfCollection, resolveCollection } from "../collections.js";
import { semanticCoverage } from "../semantic.js";
import { literalPhrase } from "../matching.js";
import { config } from "../config.js";
import { guidanceEnabled } from "../guidance.js";
import { findRecord } from "../recordKinds.js";
import { READ_ONLY, capLimit, capOffset, limitParam, offsetParam, queryErrorResult, textResult, errorResult, exposureRestrictedResult, pageOf, type ReplyFor, type Server } from "./_shared.js";
import { refreshSchema } from "./outputSchemas.js";
import { personSuggestions } from "./people.js";
import { pastEndHint, unresolvedQueryHint } from "./listHints.js";

const LIMITS = {
  resolve_entity: limitParam(20, 50, null),
  graph_evidence: limitParam(20, 50, "Evidence page size, default 20, max 50"),
  get_text_passages: limitParam(10, 20),
  get_snapshot_changes: limitParam(30, 100),
};
const querySchema = z.string().trim().min(1).max(1000);
const pageShape = { count: z.number(), total_matches: z.number(), offset: z.number(), has_more: z.boolean(), next_offset: z.number().optional(),
  requested_limit: z.number().optional(), effective_limit: z.number().optional(), response_limited: z.boolean().optional() };
const counts = z.record(z.string(), z.number());

/** Matches scanned per document; `scanned_matches_capped` says when it was hit. */
const MATCH_CAP = 10_000;

/** Why get_text_passages cannot read an id of another kind, and what to use instead. */
function unsupportedNote(kind: string): string {
  if (kind === "research_item") return "Research items carry no public full text; read the record with get_research_item.";
  return "Only publication, video, podcast and Cluster Chronicles texts are searched.";
}

const PASSAGES_DESCRIPTION = "Find accent-insensitive passages of one literal phrase (quotes optional; words are not matched separately) in selected publication/video/podcast/chronicle IDs. Original UTF-16 offsets, bounded context, citations. Requires full text exposure.";
/**
 * Curator mode only (#26): the private full text of research items (the ILAM
 * OCR text) and publications, the private text of chronicles and private podcast
 * and video transcripts are searched too. A passage from one carries the `matched_in` value the search tools give a
 * row matched only there, so the single decoration step (src/tools/curator.ts)
 * adds `restricted_match_note`. Absent from the public surface.
 */
const CURATOR_PASSAGES = " Curator mode: research_item: ids too, and private texts and transcripts; their passages say matched_in and are not on the public site.";
const PRIVATE_MATCHED_IN = { research_item: "restricted_fulltext", publication: "restricted_fulltext", chronicle: "restricted_text",
  podcast: "restricted_transcript", video: "restricted_transcript" } as const;

// Output schemas, hoisted so each tool's callback can be typed against its
// schema (ReplyFor, src/tools/responses.ts). schemaOnce still builds each
// one once per process, on first use.
const resolveEntityOut = () => z.object({ ...pageShape, results: z.array(resolvedEntitySchema), ambiguous: z.boolean(), snapshot_id: z.string(),
  suggestions: z.array(z.object({ id: z.string(), name: z.string(), amira_url: citedUrl() })).optional(), hint: z.string().optional() });
const getEntityGraphOut = () => z.object({ snapshot_id: z.string(), seed: z.string(), nodes: z.array(entitySchema).optional(), edges: z.array(edgeSchema).optional(),
  total_edges: z.number().optional(), truncated: z.boolean().optional(), bounds: z.object({ max_nodes: z.number(), max_edges: z.number(), hops: z.number() }).optional(),
  requested_bounds: z.object({ max_nodes: z.number().optional(), max_edges: z.number().optional() }).optional(),
  neighbour_types: z.record(z.string(), z.number()).optional(), types: z.array(z.string()).optional(),
  results: z.array(evidenceSchema).optional(), count: z.number().optional(), total_matches: z.number().optional(), offset: z.number().optional(),
  has_more: z.boolean().optional(), next_offset: z.number().optional(), requested_limit: z.number().optional(), effective_limit: z.number().optional(),
  response_limited: z.boolean().optional() });
const getTextPassagesOut = () => z.object({ ...pageShape, results: z.array(z.object({ id: z.string(), title: z.string(), amira_url: citedUrl(),
  ...(config.access === "curator" ? { matched_in: z.enum(["restricted_fulltext", "restricted_text", "restricted_transcript"]).optional() } : {}),
  start: z.number(), end: z.number(), match_start: z.number(), match_end: z.number(), text: z.string() })),
  snapshot_id: z.string(), scanned_matches_capped: z.boolean(), unavailable_ids: z.array(z.string()),
  unavailable: z.array(z.object({ id: z.string(), reason: z.string(), note: z.string().optional() })).optional() });
const compareCollectionsOut = () => z.object({ snapshot_id: z.string(), overlap_note: z.string(), cohorts: z.array(z.object({ type: z.string(), id: z.number(), name: z.string(),
  amira_url: citedUrl(), total_items: z.number(), matched_items: z.number(), missing: counts, resource_types: counts, languages: counts,
  date_range: z.object({ earliest: z.number(), latest: z.number() }).nullable() })) });
const getDataQualityOut = () => z.object({ snapshot_id: z.string(), fetched_at: z.string(), schema_version: z.number(), counts, missing: counts,
  unresolved_entities: z.number(), literal_entities: z.number(), refresh: refreshSchema,
  semantic_neighbours: z.record(z.string(), z.unknown()).nullable() });
const getSnapshotChangesOut = () => z.object({ status: z.enum(["ready", "history_unavailable"]), snapshots: z.array(z.object({ id: z.string(), fetched_at: z.string() })),
  reason: z.string().optional(), hint: z.string().optional(),
  from_id: z.string().optional(), to_id: z.string().optional(), results: z.array(z.object({ corpus: z.string(), id: z.number(),
    change: z.enum(["added", "updated", "deleted"]), title: z.string(), amira_url: z.string().optional() })).optional(),
  count: z.number().optional(), total_matches: z.number().optional(), offset: z.number().optional(), has_more: z.boolean().optional(), next_offset: z.number().optional(),
  requested_limit: z.number().optional(), effective_limit: z.number().optional(), response_limited: z.boolean().optional() });

export function registerResearchTools(server: Server, tools: ToolMap): void {
  tools.resolve_entity = server.registerTool("resolve_entity", {
    title: "Resolve an entity", annotations: READ_ONLY,
    description: "Resolve a label or typed ID to cited candidates. Returns ambiguity instead of merging names. Use a returned id with get_entity_graph or get_* tools.",
    inputSchema: schemaOnce("resolve_entity:in", () => z.strictObject({ query: querySchema, type: z.enum(entityTypes).optional(),
      limit: LIMITS.resolve_entity.schema, offset: offsetParam })),
    outputSchema: schemaOnce("resolve_entity:out", resolveEntityOut),
  }, async (args): ReplyFor<ReturnType<typeof resolveEntityOut>> => {
    if (!allowStructured()) return exposureRestrictedResult("structured", "resolve_entity");
    const store = callStore();
    const { limit, echo } = LIMITS.resolve_entity.resolve(args.limit);
    const found = resolveEntities(store, args.query, args.type);
    const page = pageOf(found, capOffset(args.offset), limit, (e) => e,
      { ambiguous: found.length > 1, snapshot_id: snapshotId(store.manifest), ...echo });
    // A name that resolves to nothing may be a misspelt person: offer near
    // misses, unless the query asked for another type.
    const personQuery = !args.type || args.type === "person";
    if (found.length) return textResult({ ...page, ...pastEndHint(page) });
    const why = unresolvedQueryHint(args.query);
    return textResult(!personQuery || "hint" in why ? { ...page, ...why } : { ...page, ...personSuggestions(store.persons, args.query) });
  });

  tools.get_entity_graph = server.registerTool("get_entity_graph", {
    title: "Explore an entity graph", annotations: READ_ONLY,
    _meta: APP_UI_META,
    description: "One-hop graph from a typed ID: explicit catalogue links and derived co-occurrence with distinct-record counts and cited evidence. types filters neighbours before the bounds. Pass edge_id to page its evidence; pin snapshot_id across pages.",
    inputSchema: schemaOnce("get_entity_graph:in", () => z.strictObject({ seed: z.string().min(1).max(256), max_nodes: z.number().int().min(2).optional().describe("Default 40, max 100"),
      max_edges: z.number().int().min(1).optional().describe("Default 50, max 200"),
      types: z.array(z.enum(entityTypes)).min(1).max(entityTypes.length).optional(),
      edge_id: z.string().max(64).optional(), snapshot_id: z.string().max(64).optional(), offset: offsetParam,
      limit: LIMITS.graph_evidence.schema })),
    outputSchema: schemaOnce("get_entity_graph:out", getEntityGraphOut),
  }, async (args): ReplyFor<ReturnType<typeof getEntityGraphOut>> => {
    if (!allowStructured()) return exposureRestrictedResult("structured", "get_entity_graph");
    const store = callStore();
    const id = snapshotId(store.manifest);
    if (args.snapshot_id && args.snapshot_id !== id) {
      // A string that is not a snapshot id, or one no retained snapshot carries, was never valid here.
      const retained = /^[0-9a-f]{24}$/.test(args.snapshot_id) && (await retainedSnapshots(store)).some((s) => s.id === args.snapshot_id);
      if (!retained) {
        return errorResult("invalid_id", `Unknown snapshot id '${args.snapshot_id}'. Pass the snapshot_id a graph response returned (currently ${id}), or omit it.`,
          { terse: `Unknown snapshot id '${args.snapshot_id}'.` });
      }
      return errorResult("snapshot_changed", "The snapshot changed. Reload the graph before paging evidence.", { terse: "The snapshot changed." });
    }
    // `item:` / `pub:` ids from search and fetch work as seeds too.
    const seed = canonicalTypedId(args.seed);
    if (!graphIndex(store).entities.has(seed)) return errorResult("not_found", "Use a typed id returned by resolve_entity (e.g. person:123, research_item:9902).", { suggested_tool: "resolve_entity",
      terse: "Unknown seed; expected a typed id such as person:123 or research_item:9902." });
    if (args.edge_id) {
      const edge = entityEdges(store, seed).find((e) => e.edge.id === args.edge_id);
      if (!edge) return errorResult("not_found", "This edge is absent from the seed's current graph.");
      const { limit, echo } = LIMITS.graph_evidence.resolve(args.limit);
      return textResult(pageOf([...edge.evidence.values()], capOffset(args.offset), limit, (e) => e,
        { seed, snapshot_id: id, ...echo }));
    }
    const maxNodes = capLimit(args.max_nodes, 40, 100), maxEdges = capLimit(args.max_edges, 50, 200);
    // Like a list's requested/effective limit: say when a bound was capped.
    const capped = { ...(args.max_nodes != null && args.max_nodes > 100 ? { max_nodes: args.max_nodes } : {}),
      ...(args.max_edges != null && args.max_edges > 200 ? { max_edges: args.max_edges } : {}) };
    return textResult({ ...entityGraph(store, seed, maxNodes, maxEdges, args.types), ...(Object.keys(capped).length ? { requested_bounds: capped } : {}) });
  });

  tools.get_text_passages = server.registerTool("get_text_passages", {
    title: "Find cited text passages", annotations: READ_ONLY,
    description: config.access === "curator" ? PASSAGES_DESCRIPTION + CURATOR_PASSAGES : PASSAGES_DESCRIPTION,
    inputSchema: schemaOnce("get_text_passages:in", () => z.strictObject({ ids: z.array(z.string().max(64)).min(1).max(10)
      .describe(config.access === "curator" ? "publication:, video:, podcast:, chronicle: or research_item: ids" : "publication:, video:, podcast: or chronicle: ids"),
      keyword: querySchema, radius: z.number().int().min(20).max(500).optional(), offset: offsetParam,
      limit: LIMITS.get_text_passages.schema })),
    outputSchema: schemaOnce("get_text_passages:out", getTextPassagesOut),
  }, async (args): ReplyFor<ReturnType<typeof getTextPassagesOut>> => {
    if (!allowFullText()) return exposureRestrictedResult("full", "get_text_passages");
    const store = callStore();
    const { limit, echo } = LIMITS.get_text_passages.resolve(args.limit);
    const offset = capOffset(args.offset);
    const radius = args.radius ?? 160;
    // One literal phrase: quote marks are syntax, so `"oral arts"` = `oral arts`.
    const phrase = literalPhrase(args.keyword);
    if (!phrase) return errorResult("invalid_argument", "The keyword is empty once quote marks are removed.");
    const needle = fold(phrase);
    const unavailable: { id: string; reason: string; note?: string }[] = [];
    const seen = new Set<string>();
    // Count every document's matches first (cheap: memoised folded copies),
    // then materialise offsets only for the requested page.
    // A record can give two documents in curator mode: its public text, then its
    // private one (`matched_in` set), each with offsets into its own text.
    const docs: { id: string; title: string; o_id: number; text: string; total: number; matched_in?: string }[] = [];
    const curator = config.access === "curator";
    let capped = false;
    for (const raw of args.ids) {
      const parsed = parseTypedId(raw);
      if (!parsed) { unavailable.push({ id: raw, reason: "malformed_id", note: "Expected a typed id such as publication:123." }); continue; }
      const id = `${parsed.kind}:${parsed.key}`;
      // Deduplicate on the parsed id: publication:41915 and pub:41915 are one document.
      if (seen.has(id)) continue;
      seen.add(id);
      const kind = parsed.kind;
      if (kind !== "publication" && kind !== "video" && kind !== "podcast" && kind !== "chronicle" && !(curator && kind === "research_item")) {
        unavailable.push({ id: raw, reason: "unsupported_kind", note: unsupportedNote(kind) });
        continue;
      }
      const rec = findRecord(store, kind, parsed.key);
      if (!rec) { unavailable.push({ id: raw, reason: "not_found" }); continue; }
      // And on the record: an alias (publication:eref-94882) and its Omeka id are one document too (#53).
      const recordKey = `${kind}#${rec.o_id}`;
      if (seen.has(recordKey)) continue;
      seen.add(recordKey);
      const sources: { text: string; matched_in?: string }[] = [];
      const publicText = "fulltext" in rec ? rec.fulltext : "transcript" in rec ? rec.transcript : "text" in rec ? rec.text : null;
      if (publicText) sources.push({ text: publicText });
      // Every kind's private text, podcast and video transcripts included: get_podcast / get_video page them (#26).
      const privateKind = curator ? kind : null;
      const privateText = privateKind ? rec.restricted?.fulltext : undefined;
      if (privateKind && privateText) sources.push({ text: privateText, matched_in: PRIVATE_MATCHED_IN[privateKind] });
      if (!sources.length) {
        unavailable.push({ id: raw, reason: kind === "publication" || kind === "research_item" ? "no_fulltext" : kind === "chronicle" ? "no_text" : "no_transcript" });
        continue;
      }
      for (const { text, matched_in } of sources) {
        if (!foldCached(text).includes(needle)) continue;
        const { total, capped: hit } = foldedMatches(text, phrase, { take: 0, cap: MATCH_CAP });
        capped ||= hit;
        docs.push({ id, title: rec.title, o_id: rec.o_id, text, total, ...(matched_in ? { matched_in } : {}) });
      }
    }
    const total = docs.reduce((n, d) => n + d.total, 0);
    const results = [];
    let skip = offset;
    for (const doc of docs) {
      if (results.length >= limit) break;
      if (skip >= doc.total) { skip -= doc.total; continue; }
      const { ranges } = foldedMatches(doc.text, phrase, { skip, take: limit - results.length, cap: MATCH_CAP });
      skip = 0;
      for (const match of ranges) {
        const start = Math.max(0, match.start - radius), end = Math.min(doc.text.length, match.end + radius);
        results.push({ id: doc.id, title: doc.title, amira_url: itemUrl(doc.o_id), ...(doc.matched_in ? { matched_in: doc.matched_in } : {}),
          start, end, match_start: match.start, match_end: match.end, text: doc.text.slice(start, end) });
      }
    }
    const hasMore = offset + results.length < total;
    return textResult({ count: results.length, total_matches: total, offset, has_more: hasMore,
      ...(hasMore ? { next_offset: offset + results.length } : {}), ...echo,
      results, snapshot_id: snapshotId(store.manifest), scanned_matches_capped: capped, unavailable_ids: unavailable.map((u) => u.id),
      ...(unavailable.length ? { unavailable } : {}) });
  });

  tools.compare_collections = server.registerTool("compare_collections", {
    title: "Compare project collections", annotations: READ_ONLY,
    description: "Compare 2–4 projects or collections (id or code from list_collections) with identical research-item filters. Reports denominators, missingness, dates and top types/languages.",
    inputSchema: schemaOnce("compare_collections:in", () => z.strictObject({ cohorts: z.array(z.strictObject({ type: z.enum(["project", "collection"]), id: z.string().min(1).max(256) })).min(2).max(4),
      filters: researchFilters.optional() })),
    outputSchema: schemaOnce("compare_collections:out", compareCollectionsOut),
  }, async (args): ReplyFor<ReturnType<typeof compareCollectionsOut>> => {
    if (!allowStructured()) return exposureRestrictedResult("structured", "compare_collections");
    const store = callStore();
    const refused = researchFilterError(args.filters ?? {}, store);
    if (refused) return queryErrorResult(refused);
    const selected = new Set(selectResearchItems(store, args.filters ?? {}).filtered.map((it) => it.o_id));
    const cohorts = [];
    for (const cohort of args.cohorts) {
      // A collection resolves to its project (by project id, dre:id, item-set id
      // or code), so both cohort types count the same records and cite the project page.
      const key = stripTypedId(cohort.id, cohort.type === "project" ? ["project"] : ["collection", "project"]);
      const collection = cohort.type === "collection" ? resolveCollection(store, key) : undefined;
      const project = cohort.type === "project" ? store.getProject(key) : undefined;
      const rec = project ? { o_id: project.o_id, name: project.name, amira_url: itemUrl(project.o_id) }
        : collection && { o_id: collection.omeka_id, name: collection.title, amira_url: collection.amira_url };
      if (!rec) return errorResult("not_found", `Unknown ${cohort.type} id: ${cohort.id}`);
      const all = project ? store.itemsForProject(project.o_id) : itemsOfCollection(store, collection!);
      const items = all.filter((it) => selected.has(it.o_id));
      const types = new Map<string, number>(), languages = new Map<string, number>();
      const missing = { date: 0, language: 0, place: 0, resource_type: 0, media: 0 };
      const years: number[] = [];
      for (const it of items) {
        if (it.type) types.set(it.type, (types.get(it.type) ?? 0) + 1); else missing.resource_type++;
        for (const label of new Set(it.languages.map((l) => l.label))) languages.set(label, (languages.get(label) ?? 0) + 1);
        if (!it.languages.length) missing.language++;
        if (!it.places.length) missing.place++;
        if (!it.has_media) missing.media++;
        if (it.year_min == null) missing.date++; else years.push(it.year_min, it.year_max ?? it.year_min);
      }
      const ranked = (map: Map<string, number>) => Object.fromEntries([...map].sort((a, b) => b[1] - a[1]).slice(0, 30));
      cohorts.push({ type: cohort.type, id: rec.o_id, name: rec.name,
        amira_url: rec.amira_url, total_items: all.length, matched_items: items.length,
        missing, resource_types: ranked(types), languages: ranked(languages), date_range: years.length ? { earliest: Math.min(...years), latest: Math.max(...years) } : null });
    }
    return textResult({ snapshot_id: snapshotId(store.manifest), cohorts, overlap_note: "Counts are distinct items within each cohort; cohorts may overlap. Language totals may exceed items; category lists show the top 30." });
  });

  tools.get_data_quality = server.registerTool("get_data_quality", {
    title: "Inspect data coverage", annotations: READ_ONLY,
    description: "Snapshot coverage and missing metadata, unresolved loaded-authority links, semantic-neighbour coverage and sanitized refresh status. Missing catalogue metadata is not evidence of real-world absence.",
    inputSchema: schemaOnce("get_data_quality:in", () => z.strictObject({})),
    outputSchema: schemaOnce("get_data_quality:out", getDataQualityOut),
  }, async (): ReplyFor<ReturnType<typeof getDataQualityOut>> => {
    if (!allowStructured()) return exposureRestrictedResult("structured", "get_data_quality");
    const store = callStore();
    const quality = store.cached("quality", () => {
      const entities = [...graphIndex(store).entities.values()];
      return { snapshot_id: snapshotId(store.manifest), fetched_at: store.manifest.fetchedAt, schema_version: store.manifest.schemaVersion,
        counts: Object.fromEntries(CORPORA.map((c) => [c, store.manifest.counts[c] ?? 0])),
        missing: { item_date: store.items.filter((i) => i.year_min == null).length,
          item_place: store.items.filter((i) => !i.places.length).length, item_language: store.items.filter((i) => !i.languages.length).length,
          item_media: store.items.filter((i) => !i.has_media).length,
          location_coordinates: store.locations.filter((l) => l.latitude == null || l.longitude == null).length,
          person_identifier: store.persons.filter((p) => !p.identifiers?.length).length,
          publication_fulltext: store.publications.filter((p) => !p.fulltext).length,
          podcast_transcript: store.podcasts.filter((p) => !p.transcript).length, video_transcript: store.videos.filter((v) => !v.transcript).length,
          // Only essays and poems carry a text; a photograph or an event has none to miss.
          chronicle_text: store.chronicles.filter((c) => (c.form === "essay" || c.form === "poem") && !c.text).length },
        unresolved_entities: entities.filter((e) => e.omeka_id != null && !e.resolved).length,
        literal_entities: entities.filter((e) => e.omeka_id == null).length,
        // Records with neighbours, low-signal ones (none by design) and ones the vector build predates (#12).
        semantic_neighbours: semanticCoverage(store) };
    });
    return textResult({ ...quality, refresh: refreshStatus() });
  });

  tools.get_snapshot_changes = server.registerTool("get_snapshot_changes", {
    title: "Compare retained snapshots", annotations: READ_ONLY,
    description: "Page added/updated/deleted records between retained snapshots from this Omeka instance. Lists available snapshot IDs when fewer than two exist. For recent additions without history, use added_since on the search tools.",
    inputSchema: schemaOnce("get_snapshot_changes:in", () => z.strictObject({ from_id: z.string().max(64).optional(), to_id: z.string().max(64).optional(),
      corpus: z.enum(CORPORA).optional(), offset: offsetParam, limit: LIMITS.get_snapshot_changes.schema })),
    outputSchema: schemaOnce("get_snapshot_changes:out", getSnapshotChangesOut),
  }, async (args): ReplyFor<ReturnType<typeof getSnapshotChangesOut>> => {
    if (!allowStructured()) return exposureRestrictedResult("structured", "get_snapshot_changes");
    const store = callStore();
    const available = await retainedSnapshots(store);
    const meta = available.map((s) => ({ id: s.id, fetched_at: s.fetchedAt }));
    const unknown = [args.from_id, args.to_id].filter((v): v is string => !!v && !available.some((s) => s.id === v));
    if (unknown.length) {
      return errorResult("snapshot_unavailable",
        `Unknown or no longer retained snapshot id${unknown.length > 1 ? "s" : ""}: ${[...new Set(unknown)].join(", ")}. Retained: ${meta.map((s) => s.id).join(", ") || "none"}.`,
        { terse: `Unknown snapshot id: ${unknown.join(", ")}.` });
    }
    if (available.length < 2) {
      return textResult({ status: "history_unavailable" as const, snapshots: meta,
        reason: "Only the served snapshot is retained here; a diff needs two (history accumulates as refreshes replace the snapshot).",
        ...(guidanceEnabled() ? { hint: "For recent additions, use added_since (or modified_since) on search_research_items or search_publications." } : {}) });
    }
    const toId = args.to_id ?? available[0]!.id, fromId = args.from_id ?? available[1]!.id;
    const before = available.find((s) => s.id === fromId)!, after = available.find((s) => s.id === toId)!;
    const changes = snapshotDiff(before, after, args.corpus ? [args.corpus] : CORPORA);
    const { limit, echo } = LIMITS.get_snapshot_changes.resolve(args.limit);
    return textResult(pageOf(changes, capOffset(args.offset), limit, (c) => c,
      { status: "ready" as const, snapshots: meta, from_id: fromId, to_id: toId, ...echo }));
  });
}
