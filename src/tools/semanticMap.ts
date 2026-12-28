// get_semantic_map (#12, phase 2): the collection as groups of records close in
// meaning. The groups come from seeded spherical k-means over the verified
// corpus vectors, computed at crawl time (src/semantic.ts); this tool only
// describes them. Groups are UNNAMED: each is described by its size, type mix,
// most frequent subjects, countries and projects, and the records closest to
// its centre, so an agent characterises a group from its contents instead of
// inventing a label. Group ids hold for one snapshot only.
import { schemaOnce } from "./schemaOnce.js";
import { z } from "zod";
import type { ToolMap } from "./policy.js";
import type { DataStore } from "../data.js";
import { callStore } from "./callStore.js";
import { allowStructured } from "../exposure.js";
import { guidanceEnabled } from "../guidance.js";
import { RefTally } from "../matching.js";
import { recordLinks } from "../recordLinks.js";
import { SEMANTIC_KINDS, semanticIndex, semanticRef, semanticSpace, type SemanticRecord } from "../semantic.js";
import { itemUrl } from "../urls.js";
import { READ_ONLY, capOffset, errorResult, exposureRestrictedResult, limitParam, offsetParam, pageOf, textResult, type Server } from "./_shared.js";
import { noNeighboursReason, resolveSemanticSeed, semanticUnavailable } from "./similar.js";

/** One `limit` argument, read as a page of groups or, with group/id, of records. */
const GROUPS_LIMIT = limitParam(10, 30, "Groups (default 10, max 30) or records (default 20, max 100)");
const RECORDS_LIMIT = limitParam(20, 100, null);

const TOP = 5;
const EXAMPLES = 3;

/** The most frequent values of a tally, each cited when it is an authority. */
const top = (tally: RefTally, n: number) =>
  tally.top(n).map((r) => ({ name: r.label, count: r.count, ...(r.o_id != null ? { amira_url: itemUrl(r.o_id) } : {}) }));

/** What a group holds, read from its members' catalogue links (src/recordLinks.ts). */
function describeGroup(store: DataStore, id: number, members: SemanticRecord[]) {
  return store.cachedRecent("semantic-group", String(id), () => {
    const byType: Record<string, number> = {};
    const subjects = new RefTally(), countries = new RefTally(), projects = new RefTally();
    for (const r of members) {
      byType[r.kind] = (byType[r.kind] ?? 0) + 1;
      const links = recordLinks(store, r.kind, r.o_id);
      subjects.add(links.subjects);
      countries.add(links.countries);
      projects.add(links.projects);
    }
    return {
      group: id,
      size: members.length,
      by_type: byType,
      top_subjects: top(subjects, TOP),
      top_countries: top(countries, 3),
      top_projects: top(projects, 3),
      closest_to_centre: members.slice(0, EXAMPLES).map(semanticRef),
    };
  }, 128);
}

const NOTE = "Groups of records whose catalogue descriptions read alike (k-means over EmbeddingGemma 2 vectors). They are unnamed: " +
  "describe a group by its subjects, countries, projects and records, and do not present it as a curated category. Group ids hold for this snapshot only.";

export function registerSemanticMapTools(server: Server, tools: ToolMap): void {
  tools.get_semantic_map = server.registerTool("get_semantic_map", {
    title: "Semantic map of the collection",
    description: "Thematic clusters across the collection: unnamed groups of records close in meaning (k-means, EmbeddingGemma 2) with size, " +
      "type mix, top subjects, countries, projects and central records. `group` lists one; `id` locates a record.",
    annotations: READ_ONLY,
    inputSchema: schemaOnce("get_semantic_map:in", () => z.strictObject({
      group: z.number().int().min(1).optional().describe("A group id: list its records, nearest the centre first"),
      id: z.union([z.string().min(1).max(256), z.number().int().positive()]).optional().describe("A record (omeka_id or typed id): its group"),
      types: z.array(z.enum(SEMANTIC_KINDS)).min(1).max(SEMANTIC_KINDS.length).optional().describe("With group/id: only these record types"),
      limit: GROUPS_LIMIT.schema,
      offset: offsetParam,
    })),
  }, async (args) => {
    if (!allowStructured()) return exposureRestrictedResult("structured", "get_semantic_map");
    const store = callStore();
    const index = semanticIndex(store);
    if (!index) return semanticUnavailable("semantic map", "get_collection_overview");
    if (!index.groups.size) {
      // Neighbours without a map: a snapshot written before 1.34.0, kept because no newer release verified.
      return errorResult("semantic_unavailable", `This snapshot's neighbours (${index.source.tag}) were stored without a semantic map; ` +
        "get_similar_items works, and the map returns with the next verified corpus-vector release.", { suggested_tool: "get_similar_items" });
    }
    if (args.group !== undefined && args.id !== undefined) {
      return errorResult("invalid_argument", "Pass `group` or `id`, not both.");
    }
    if (args.group === undefined && args.id === undefined && args.types) {
      return errorResult("invalid_argument", "`types` applies with `group` or `id`, not to the overview.");
    }
    const offset = capOffset(args.offset);
    const note = guidanceEnabled() ? { note: NOTE } : {};

    let groupId = args.group;
    let seed: SemanticRecord | undefined;
    if (args.id !== undefined) {
      const found = resolveSemanticSeed(store, args.id, "get_semantic_map");
      if ("error" in found) return found.error;
      seed = found.record;
      groupId = index.groupOf.get(seed.o_id);
      if (groupId === undefined) {
        const reason = noNeighboursReason(index, seed.o_id) ?? "It is not in any group of this build.";
        return errorResult("not_on_map", `'${seed.title}' is on no group of the semantic map. ${reason}`, { suggested_tool: "get_semantic_map" });
      }
    }

    if (groupId === undefined) {
      const { limit, echo } = GROUPS_LIMIT.resolve(args.limit);
      const all = [...index.groups.entries()];
      const clustered = all.reduce((n, [, m]) => n + m.length, 0);
      return textResult(pageOf(all, offset, limit, ([id, members]) => describeGroup(store, id, members), {
        space: semanticSpace(index), groups: all.length, records_on_map: clustered, low_signal_records: index.lowSignal.size,
        ...echo, ...note,
      }));
    }

    const members = index.groups.get(groupId);
    if (!members) {
      return errorResult("not_found", `No group ${groupId}; groups run from 1 to ${Math.max(...index.groups.keys())}.`, {
        suggested_tool: "get_semantic_map",
      });
    }
    const { limit, echo } = RECORDS_LIMIT.resolve(args.limit);
    const wanted = args.types ? new Set<string>(args.types) : null;
    const listed = members.filter((r) => !wanted || wanted.has(r.kind));
    return textResult(pageOf(listed, offset, limit, semanticRef, {
      space: semanticSpace(index),
      ...describeGroup(store, groupId, members),
      ...(seed ? { record: { ...semanticRef(seed), rank_in_group: members.findIndex((r) => r.o_id === seed.o_id) + 1 } } : {}),
      ...echo, ...note,
    }));
  });
}
