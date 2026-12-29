import { schemaOnce } from "./schemaOnce.js";
import { recordArg } from "./records.js";
import type { ToolMap } from "./policy.js";
import { z } from "zod";
import { includeSimilarSchema, similarBlock } from "./similar.js";
import { includePublicationsSchema, teamPublicationsBlock } from "./projectLinks.js";
import { UNIVERSITY_LABELS } from "../data.js";
import { callStore } from "./callStore.js";
import { accessContact } from "../accessContact.js";
import { allowStructured } from "../exposure.js";
import {
  READ_ONLY,
  anyContainsCI,
  capOffset,
  emptySearchHint,
  equalsCI,
  errorResult,
  exposureRestrictedResult,
  filtersEcho,
  idParam,
  itemRef,
  limitParam,
  offsetParam,
  pageOf,
  projectSummary,
  refLabels,
  refLinks,
  textParam,
  textResult,
  type Server,
} from "./_shared.js";
import { itemUrl } from "../urls.js";
import { personMatches } from "../names.js";
import { matchesUniversity, resolveSectionLoose, universityValues } from "../researchItemQuery.js";
import { closestValues, keywordPredicate } from "../matching.js";
import { guidanceEnabled } from "../guidance.js";
import type { ProjectRec } from "../types.js";
import { fold } from "../text.js";

const SEARCH_LIMIT = limitParam(25, 100);

export function registerProjectTools(server: Server, tools: ToolMap): void {
  // === search_projects ======================================================
  tools.search_projects = server.registerTool(
    "search_projects",
    {
      title: "Search research projects",
      description: "Search project names, descriptions and membership. Returns cited summaries and item counts; use get_project for detail.",
      annotations: READ_ONLY,
      inputSchema: schemaOnce("search_projects:in", () => z.strictObject({
        keyword: textParam().optional().describe("Every word must occur in the name, an acronym or the description; quote a phrase"),
        university: textParam()
          .optional()
          .describe("ubt | unilag | ujkz | ufba | external — code or name. A data facet, not a full AMRC list"),
        research_section: textParam().optional().describe("Name or id, e.g. 'Knowledges'"),
        principal_investigator: textParam().optional().describe("A PI name; either order works ('Erdmute Alber' finds 'Alber, Erdmute')"),
        member: textParam().optional().describe("A project member's name; either order works"),
        institution: textParam().optional().describe("Funding/affiliated institution name, partial"),
        limit: SEARCH_LIMIT.schema,
        offset: offsetParam,
      })),
    },
    async (args) => {
      const store = callStore();
      if (!allowStructured()) return exposureRestrictedResult("structured", "search_projects");
      const { limit, echo } = SEARCH_LIMIT.resolve(args.limit);
      const offset = capOffset(args.offset);
      const { keyword, university, research_section: sectionArg, principal_investigator: pi, member, institution } = args;
      // A section by name or id; projects link to it by id (their label may be stale).
      const section = sectionArg
        ? resolveSectionLoose(store, sectionArg)
        : undefined;
      // Word semantics, as the server instructions promise: every word of a
      // multi-word keyword somewhere in the name, a variant or the description.
      const keywordOk = keywordPredicate(keyword);
      const inSection = (p: ProjectRec, name: string) => section
        ? p.sections.some((s) => s.o_id != null ? s.o_id === section.o_id : fold(s.label) === fold(section.name))
        : p.sections.some((s) => equalsCI(s.label, name));

      const filtered = store.projects.filter((p) => {
        if (keyword && !keywordOk([p.name, p.description, ...(p.alt_names ?? [])])) return false;
        if (university && !matchesUniversity(p.university, university)) return false;
        if (sectionArg && !inSection(p, sectionArg)) return false;
        if (pi && !p.pis.some((x) => personMatches(x.label, pi))) return false;
        if (member && !p.members.some((x) => personMatches(x.label, member))) return false;
        if (institution && !anyContainsCI(refLabels(p.funded_by), institution)) return false;
        return true;
      });

      // A closed-vocabulary value no project carries: name the valid ones.
      const didYouMean: { filter: string; values: string[] }[] = [];
      const suggest = (filter: string, values: string[]) => { if (values.length) didYouMean.push({ filter, values }); };
      if (!filtered.length && guidanceEnabled()) {
        if (university && !store.projects.some((p) => matchesUniversity(p.university, university))) {
          suggest("university", closestValues(university, universityValues()));
        }
        if (sectionArg && !store.projects.some((p) => inSection(p, sectionArg))) {
          suggest("research_section", closestValues(sectionArg, store.sections.map((s) => s.name)));
        }
      }

      return textResult({
        ...pageOf(filtered, offset, limit, (p) => projectSummary(p, store.itemsForProject(p.o_id).length), {
          ...echo,
          ...filtersEcho(args),
          ...(didYouMean.length ? { did_you_mean: didYouMean } : {}),
        }),
        ...emptySearchHint(filtered.length, args),
      });
    },
  );

  // === get_project ==========================================================
  tools.get_project = server.registerTool(
    "get_project",
    {
      title: "Get project detail",
      description: "Project description, team, sections, funders, item counts by type, top subjects and ten sample research items, with citation links.",
      annotations: READ_ONLY,
      inputSchema: schemaOnce("get_project:in", () => z.strictObject({
        id: idParam(256).describe("Project Omeka id (e.g. 37700) or typed id project:37700"),
        include_similar: includeSimilarSchema,
        include_publications: includePublicationsSchema,
      })),
    },
    async ({ id, include_similar, include_publications }) => {
      const store = callStore();
      if (!allowStructured()) return exposureRestrictedResult("structured", "get_project");
      const found = recordArg(store, id, "project",
        () => errorResult("not_found", `No project with id '${id}'.`, { suggested_tool: "search_projects" }));
      if ("error" in found) return found.error;
      const p = found.record;
      const items = store.itemsForProject(p.o_id);

      const byType: Record<string, number> = {};
      const subjectCounts = new Map<string, number>();
      let withMedia = 0;
      for (const it of items) {
        const t = it.type || "Unknown";
        byType[t] = (byType[t] ?? 0) + 1;
        if (it.has_media) withMedia++;
        for (const s of it.subjects) subjectCounts.set(s.label, (subjectCounts.get(s.label) ?? 0) + 1);
      }
      const topSubjects = [...subjectCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 15)
        .map(([subject, count]) => ({ subject, item_count: count }));

      return textResult({
        id: String(p.o_id),
        omeka_id: p.o_id,
        name: p.name,
        ...(p.alt_names?.length ? { name_variants: p.alt_names } : {}),
        university: UNIVERSITY_LABELS[p.university],
        research_sections: refLabels(p.sections),
        principal_investigators: refLabels(p.pis),
        members: refLabels(p.members),
        principal_investigator_refs: refLinks(p.pis),
        member_refs: refLinks(p.members),
        funded_by: refLabels(p.funded_by),
        description: p.description,
        date: p.date,
        website: p.url,
        access_contact: accessContact(p),
        item_count: items.length,
        items_with_media: withMedia,
        items_by_resource_type: Object.fromEntries(Object.entries(byType).sort((a, b) => b[1] - a[1])),
        top_subjects: topSubjects,
        sample_items: items.slice(0, 10).map(itemRef),
        ...(include_publications ? { team_publications: teamPublicationsBlock(store, p) } : {}),
        ...(include_similar ? { similar: similarBlock(store, "project", p.o_id) } : {}),
        amira_url: itemUrl(p.o_id),
      });
    },
  );
}
