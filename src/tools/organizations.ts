import { schemaOnce } from "./schemaOnce.js";
import { recordArg } from "./records.js";
import type { ToolMap } from "./policy.js";
import { z } from "zod";
import { callStore } from "./callStore.js";
import type { DataStore } from "../data.js";
import type { LinkedRef, OrganisationRec, PublicationRec, ResearchItemRec } from "../types.js";
import { allowStructured } from "../exposure.js";
import {
  READ_ONLY,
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
  textParam,
  textResult,
  type Server,
} from "./_shared.js";
import { itemUrl } from "../urls.js";
import { type KeywordQuery, keywordMatches, parseKeyword } from "../matching.js";
import { newestFirst } from "../publicationQuery.js";
import { fold } from "../text.js";
import { duplicatePointer, publicFirst, publicNamesakeOf, withoutPrivateNamesakes } from "../namesakes.js";
import { pastEndHint } from "./listHints.js";

/** list_institutions and list_groups page alike. */
const LIMIT = limitParam(50, 200);

type PartnerCategoryKey ="amrc" | "privileged" | "cooperation" | "global";

interface PartnerCategory {
  key: PartnerCategoryKey;
  name: string;
  o_id: number;
  description: string;
}

const PARTNER_CATEGORIES: PartnerCategory[] = [
  {
    key: "amrc",
    name: "Africa Multiple Research Centres",
    o_id: 37685,
    description:
      "AMRC/coordinating host institutions represented in Omeka's partner-category authority.",
  },
  {
    key: "privileged",
    name: "Privileged partner",
    o_id: 39073,
    description: "Privileged partner institution; Bahia/CEAO belongs here, not under AMRCs.",
  },
  {
    key: "cooperation",
    name: "Cooperation partners",
    o_id: 39072,
    description: "Africa Multiple cooperation partners.",
  },
  {
    key: "global",
    name: "Global partner Centres of African Studies",
    o_id: 39071,
    description: "Global partner centres of African Studies.",
  },
];

const PARTNER_CATEGORY_NAMES: Record<PartnerCategoryKey, string[]> = {
  amrc: [
    "University of Bayreuth",
    "Université Joseph Ki-Zerbo",
    "Moi University",
    "Rhodes University",
    "University of Lagos",
  ],
  privileged: ["Center for Afro-Oriental Studies"],
  cooperation: [
    "Les Afriques dans le monde",
    "Council for the Development of Social Science Research in Africa",
    "Université d’Abomey Calavi",
    "University of Dar es Salaam",
    "Mohammed V University of Rabat",
    "University of Sousse",
    "Eduardo Mondlane University",
    "Institute of African Studies, Hankuk University of Foreign Studies",
    "Centre for African Studies, Jawaharlal Nehru University",
    "Point Sud — Centre for Research on Local Knowledge",
    "Merian Institute for Advanced Studies in Africa",
  ],
  global: [
    "Université de Montréal",
    "University of Toronto",
    "African Studies Program, Indiana University Bloomington",
    "Universidad de Oriente (Santiago de Cuba)",
    "Universidad de Costa Rica",
    "Universidad de Cartagena",
    "Center for African Area Studies, Kyoto University",
    "Curtin University",
    "African Institute in Indigenous Knowledge Systems, University of KwaZulu-Natal",
  ],
};

/** The categories `input` names: an exact key or label first, else every label containing it.
 * Taking the first partial match silently answered "partner" with one of three categories. */
function partnerCategoryMatches(input: string): PartnerCategory[] {
  const q = fold(input).trim();
  if (!q) return [];
  const exact = PARTNER_CATEGORIES.filter((c) => c.key === q || fold(c.name) === q);
  return exact.length ? exact : PARTNER_CATEGORIES.filter((c) => fold(c.name).includes(q));
}

/** Match a linked organisation reference by Omeka id when present, else by name. */
function matchesOrgRef(
  ref: { o_id: number | null; label?: string; name?: string } | null | undefined,
  org: OrganisationRec,
): boolean {
  if (!ref) return false;
  return ref.o_id != null ? ref.o_id === org.o_id : equalsCI(ref.label ?? ref.name, org.name);
}

function partnerCategoriesFor(store: DataStore, org: OrganisationRec): PartnerCategory[] {
  if (org.kind !== "institution") return [];
  const parentRefs = org.part_of ?? [];
  const fromRefs = PARTNER_CATEGORIES.filter((c) =>
    parentRefs.some((p) => (p.o_id != null ? p.o_id === c.o_id : equalsCI(p.label, c.name))),
  );
  if (fromRefs.length > 0) return fromRefs;
  // A retired private duplicate with empty part_of must not inherit its public
  // namesake's partner status; nor should a namesake whose counterpart already carries part_of.
  if (publicNamesakeOf(store, org, "organisation")) return [];
  if (store.organisations.some((o) => o.o_id !== org.o_id && equalsCI(o.name, org.name) && (o.part_of?.length ?? 0) > 0)) return [];

  // Older bundled snapshots (and institutions without part_of yet) mirror MongoDB2OmekaS CLUSTER_PARTNER_GROUPS.
  return PARTNER_CATEGORIES.filter((c) => PARTNER_CATEGORY_NAMES[c.key].some((name) => equalsCI(org.name, name)));
}

function partnerSummary(org: OrganisationRec): Record<string, unknown> {
  return {
    id: String(org.o_id),
    omeka_id: org.o_id,
    name: org.name,
    ...(org.latitude != null ? { latitude: org.latitude, longitude: org.longitude } : {}),
    wikidata: org.wikidata,
    amira_url: itemUrl(org.o_id),
  };
}

function projectCountFor(store: DataStore, org: OrganisationRec): number {
  return store.projects.filter((p) =>
    p.funded_by.some((f) => matchesOrgRef(f, org)),
  ).length;
}

/** Items crediting each organisation, by Omeka id for linked credits and by folded
 * name for unlinked credits only — built once per snapshot (#58). */
function contributorIndex(store: DataStore): { byId: Map<number, ResearchItemRec[]>; byName: Map<string, ResearchItemRec[]> } {
  return store.cached("org-contributions", () => {
    const byId = new Map<number, ResearchItemRec[]>(), byName = new Map<string, ResearchItemRec[]>();
    const push = <K>(map: Map<K, ResearchItemRec[]>, key: K, it: ResearchItemRec) => {
      const list = map.get(key);
      if (!list) map.set(key, [it]); else if (list[list.length - 1] !== it) list.push(it);
    };
    for (const it of store.items) {
      for (const c of it.contributors) {
        if (c.o_id != null) push(byId, c.o_id, it);
        else push(byName, fold(c.name), it);
      }
    }
    return { byId, byName };
  });
}

/** The items crediting the organisation, by id or by unlinked name, each once. */
function contributedSet(store: DataStore, org: OrganisationRec): Set<ResearchItemRec> {
  const { byId, byName } = contributorIndex(store);
  return new Set([...(byId.get(org.o_id) ?? []), ...(byName.get(fold(org.name)) ?? [])]);
}

/** `contributedSet` in collection order. */
function contributedItems(store: DataStore, org: OrganisationRec): ResearchItemRec[] {
  const found = contributedSet(store, org);
  return store.items.filter((it) => found.has(it));
}

/** The organisation's credit role on an item it is credited on ("Publisher", "Performer"…). */
function creditRole(org: OrganisationRec, it: ResearchItemRec): string | null {
  const credit = it.contributors.find((c) => matchesOrgRef(c, org));
  return credit?.role || null;
}

/** What an organisation can be to a publication. */
const PUBLICATION_ROLES: [string, (p: PublicationRec) => (LinkedRef | null | undefined)[]][] = [
  ["Publisher", (p) => [p.publisher_ref]], ["Degree-granting institution", (p) => p.degree_granting_institutions ?? []],
  ["Funder", (p) => p.funders], ["Author", (p) => p.authors], ["Editor", (p) => p.editors],
];
const PUBLICATION_CAP = 25;

/** The publications naming the organisation, newest first, each with what it was to them. Most
 * publishers are in no project and on no item: their profile was empty without these. */
function publicationsOf(store: DataStore, org: OrganisationRec): Record<string, unknown> {
  const rows = store.publications.flatMap((p) => {
    const roles = PUBLICATION_ROLES.filter(([, refs]) => refs(p).some((r) => matchesOrgRef(r, org)));
    return roles.length ? [{ p, role: roles.map(([name]) => name).join(", ") }] : [];
  }).sort((a, b) => newestFirst(a.p, b.p));
  if (!rows.length) return {};
  return {
    publication_count: rows.length,
    publications: rows.slice(0, PUBLICATION_CAP).map(({ p, role }) =>
      ({ role, id: String(p.o_id), omeka_id: p.o_id, title: p.title, type: p.type, year: p.year, amira_url: itemUrl(p.o_id) })),
    publications_truncated: rows.length > PUBLICATION_CAP || undefined,
  };
}

/** Every word of a multi-word keyword occurs in the name or a variant; a quoted phrase literally (src/matching.ts).
 * The whole keyword used to be one substring, so "University Lagos" matched nothing. */
const orgMatches = (o: OrganisationRec, keyword: KeywordQuery): boolean => keywordMatches(keyword, [o.name, ...(o.alt_names ?? [])]);

/** Organisations of one list, private ones (retired duplicates among them) after public ones in curator mode. */
function listedOrganisations(store: DataStore, inList: (o: OrganisationRec) => boolean, keyword: string | undefined): OrganisationRec[] {
  const query = keyword ? parseKeyword(keyword) : null;
  return publicFirst(store.organisations.filter((o) => inList(o) && (!query || orgMatches(o, query))));
}

const words = (s: string): string[] => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Every word of `query` is a whole word of the name or of one variant:
 * "LACC" matches "University of Lagos African Cluster Centre (LACC)", but a
 * fragment ("Lag") matches nothing, so get_institution never guesses. */
function orgWordsMatch(o: OrganisationRec, query: string): boolean {
  const q = words(query);
  if (!q.length) return false;
  return [o.name, ...(o.alt_names ?? [])].some((n) => {
    const have = new Set(words(n));
    return q.every((w) => have.has(w));
  });
}

export function registerOrganizationTools(server: Server, tools: ToolMap): void {
  // === list_institutions ====================================================
  tools.list_institutions = server.registerTool(
    "list_institutions",
    {
      title: "List institutions",
      description: "Browse institution authorities (and untyped organisations, marked kind) by name or acronym (e.g. 'UJKZ'), with project counts and citation links.",
      annotations: READ_ONLY,
      inputSchema: schemaOnce("list_institutions:in", () => z.strictObject({
        keyword: textParam().optional().describe("Name or acronym, partial; several words must all match"),
        limit: LIMIT.schema,
        offset: offsetParam,
      })),
    },
    async (args) => {
      const store = callStore();
      if (!allowStructured()) return exposureRestrictedResult("structured", "list_institutions");
      const { limit, echo } = LIMIT.resolve(args.limit);
      const offset = capOffset(args.offset);
      // Groups have their own list; an organisation of no recorded type would
      // otherwise be in neither, though the overview counts it.
      const filtered = listedOrganisations(store, (o) => o.kind !== "group", args.keyword);
      const page = pageOf(
        filtered,
        offset,
        limit,
        (o) => {
          const partners = partnerCategoriesFor(store, o);
          return {
            name: o.name,
            id: String(o.o_id),
            omeka_id: o.o_id,
            ...(o.kind === "organisation" ? { kind: o.kind } : {}),
            ...duplicatePointer(store, o, "organisation"),
            ...(o.alt_names?.length ? { name_variants: o.alt_names } : {}),
            project_count: projectCountFor(store, o),
            ...(partners.length ? { partner_categories: partners.map((c) => c.name) } : {}),
            ...(o.latitude != null ? { latitude: o.latitude, longitude: o.longitude } : {}),
            amira_url: itemUrl(o.o_id),
          };
        },
        { ...echo, ...filtersEcho(args) },
      );
      return textResult({ ...page, ...emptySearchHint(filtered.length, args), ...pastEndHint(page) });
    },
  );

  // === get_institution ======================================================
  tools.get_institution = server.registerTool(
    "get_institution",
    {
      title: "Get institution detail",
      description: "Institution or group profile: identifiers, members, funded projects, credited items and publications, with citation links.",
      annotations: READ_ONLY,
      inputSchema: schemaOnce("get_institution:in", () => z.strictObject({
        name: textParam().optional().describe("Institution or group name, or an acronym"),
        id: idParam(64).optional().describe("Omeka id or typed id organisation:1224"),
      })),
    },
    async ({ name, id }) => {
      const store = callStore();
      if (!allowStructured()) return exposureRestrictedResult("structured", "get_institution");
      if (id == null && !name) return errorResult("missing_entity", "Provide name or id.");
      const byId = id != null ? recordArg(store, id, "organisation",
        () => errorResult("not_found", `No institution or group with id '${id}'.`, { suggested_tool: "list_institutions" })) : undefined;
      if (byId && "error" in byId) return byId.error;
      const ambiguousOrg = (matches: OrganisationRec[]) =>
        errorResult("ambiguous_entity", `${matches.length} institutions or groups match '${name}'; use an exact name or id.`, {
          suggested_tool: "list_institutions",
          available_values: matches.slice(0, 10).map((o) => `${o.name} (organisation:${o.o_id})`),
          terse: "Several institutions or groups match; use an exact name or id.",
        });
      let record: OrganisationRec | undefined;
      if (byId) {
        record = byId.record;
      } else {
        // Exact Omeka id, then exact primary name, then exact recorded variant, then whole-word match.
        // Retired private duplicates give way to public records; multiple public matches are ambiguous.
        const preferPublic = (list: OrganisationRec[]) => {
          const cleaned = withoutPrivateNamesakes(store, list, "organisation");
          const pub = cleaned.filter((o) => o.visibility !== "private");
          return pub.length ? pub : cleaned;
        };
        const byNumeric = /^\d+$/.test(name!.trim()) ? store.getOrganisationByOId(Number(name!.trim())) : undefined;
        if (byNumeric) {
          record = byNumeric;
        } else {
          const byName = preferPublic(store.organisations.filter((o) => equalsCI(o.name, name!)));
          if (byName.length > 1) return ambiguousOrg(byName);
          if (byName.length === 1) {
            record = byName[0];
          } else {
            const byAlt = preferPublic(store.organisations.filter((o) => o.alt_names?.some((a) => equalsCI(a, name!))));
            if (byAlt.length > 1) return ambiguousOrg(byAlt);
            if (byAlt.length === 1) {
              record = byAlt[0];
            } else {
              const matches = withoutPrivateNamesakes(store, store.organisations.filter((o) => orgWordsMatch(o, name!)), "organisation");
              if (matches.length > 1) return ambiguousOrg(matches);
              record = matches[0];
            }
          }
        }
      }
      if (!record) {
        return errorResult("not_found", `No institution or group matching '${id ?? name}'.`, {
          suggested_tool: "list_institutions",
        });
      }
      const projects = store.projects.filter((p) =>
        p.funded_by.some((f) => matchesOrgRef(f, record)),
      );
      const items = contributedItems(store, record);
      const people = store.persons.filter((p) =>
        p.affiliations.some((a) => matchesOrgRef(a, record)),
      );

      return textResult({
        id: String(record.o_id),
        omeka_id: record.o_id,
        name: record.name,
        ...duplicatePointer(store, record, "organisation"),
        ...(record.alt_names?.length ? { name_variants: record.alt_names } : {}),
        kind: record.kind,
        part_of: (record.part_of ?? []).map((p) => ({
          id: p.o_id != null ? String(p.o_id) : null,
          omeka_id: p.o_id,
          name: p.label,
          amira_url: p.o_id != null ? itemUrl(p.o_id) : null,
        })),
        partner_categories: partnerCategoriesFor(store, record).map((c) => ({
          key: c.key,
          name: c.name,
          omeka_id: c.o_id,
          amira_url: itemUrl(c.o_id),
        })),
        ...(record.latitude != null ? { latitude: record.latitude, longitude: record.longitude } : {}),
        wikidata: record.wikidata,
        identifiers: record.identifiers ?? [],
        project_count: projects.length,
        projects: projects.map((p) => ({ id: String(p.o_id), omeka_id: p.o_id, name: p.name, amira_url: itemUrl(p.o_id) })),
        affiliated_person_count: people.length,
        affiliated_person_refs: people.slice(0, 50)
          .map((p) => ({ name: p.name, id: String(p.o_id), omeka_id: p.o_id, amira_url: itemUrl(p.o_id) })),
        affiliated_persons_truncated: people.length > 50 || undefined,
        contributed_item_count: items.length,
        contributed_items: items.slice(0, 50).map((it) => ({ role: creditRole(record, it), ...itemRef(it) })),
        contributed_items_truncated: items.length > 50 || undefined,
        ...publicationsOf(store, record),
        amira_url: itemUrl(record.o_id),
      });
    },
  );

  // === list_cluster_partners ===============================================
  tools.list_cluster_partners = server.registerTool(
    "list_cluster_partners",
    {
      title: "List cluster partner institutions",
      description: "Cluster partner institutions grouped by catalogue category, with citation links.",
      annotations: READ_ONLY,
      inputSchema: schemaOnce("list_cluster_partners:in", () => z.strictObject({
        category: textParam()
          .optional()
          .describe("Optional: amrc | privileged | cooperation | global, or a category label"),
      })),
    },
    async ({ category }) => {
      const store = callStore();
      if (!allowStructured()) return exposureRestrictedResult("structured", "list_cluster_partners");
      const matches = category ? partnerCategoryMatches(category) : [];
      if (category && matches.length !== 1) {
        const several = matches.length > 1;
        return errorResult(several ? "ambiguous_entity" : "invalid_category", several
          ? `${matches.length} partner categories match '${category}'; pass one key or full label.`
          : `Unknown partner category '${category}'.`, {
          suggested_tool: "list_cluster_partners",
          available_values: (several ? matches : PARTNER_CATEGORIES).map((c) => ({ key: c.key, name: c.name })),
        });
      }
      const selected = matches[0] ?? null;

      const categories = selected ? [selected] : PARTNER_CATEGORIES;
      const grouped = categories.map((c) => {
        const members = store.organisations
          .filter((o) => partnerCategoriesFor(store, o).some((pc) => pc.key === c.key))
          .sort((a, b) => a.name.localeCompare(b.name));
        return {
          key: c.key,
          name: c.name,
          omeka_id: c.o_id,
          description: c.description,
          member_count: members.length,
          amira_url: itemUrl(c.o_id),
          partners: members.map(partnerSummary),
        };
      });
      const uniquePartnerIds = new Set(grouped.flatMap((g) => g.partners.map((p) => p.omeka_id)));

      return textResult({
        source:
          "Organisation dcterms:isPartOf category links when present; MongoDB2OmekaS CLUSTER_PARTNER_GROUPS fallback for older offline snapshots.",
        ...(category ? { filters: { category } } : {}),
        category_count: grouped.length,
        partner_count: uniquePartnerIds.size,
        categories: grouped,
      });
    },
  );

  // === list_groups ==========================================================
  tools.list_groups = server.registerTool(
    "list_groups",
    {
      title: "List groups",
      description: "Browse group authorities by name, mostly performing ensembles credited on research items, with item counts and citation links.",
      annotations: READ_ONLY,
      inputSchema: schemaOnce("list_groups:in", () => z.strictObject({
        keyword: textParam().optional().describe("Name or acronym, partial; several words must all match"),
        limit: LIMIT.schema,
        offset: offsetParam,
      })),
    },
    async (args) => {
      const store = callStore();
      if (!allowStructured()) return exposureRestrictedResult("structured", "list_groups");
      const { limit, echo } = LIMIT.resolve(args.limit);
      const offset = capOffset(args.offset);
      const filtered = listedOrganisations(store, (o) => o.kind === "group", args.keyword);
      const page = pageOf(
          filtered,
          offset,
          limit,
          (g) => ({
            name: g.name,
            id: String(g.o_id),
            omeka_id: g.o_id,
            ...duplicatePointer(store, g, "organisation"),
            // The size only: no rescan of every item per listed group (#58).
            contributed_item_count: contributedSet(store, g).size,
            amira_url: itemUrl(g.o_id),
          }),
          { ...echo, ...filtersEcho(args) },
        );
      return textResult({ ...page, ...emptySearchHint(filtered.length, args), ...pastEndHint(page) });
    },
  );
}
