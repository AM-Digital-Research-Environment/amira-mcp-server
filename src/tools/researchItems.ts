import { schemaOnce } from "./schemaOnce.js";
import { recordArg } from "./records.js";
import type { ToolMap } from "./policy.js";
import { isoDate, researchFilterError, selectResearchItems, type ResearchFilters } from "../researchItemQuery.js";
import { z } from "zod";
import { includeSimilarSchema, similarBlock } from "./similar.js";
import type { ResearchItemRec } from "../types.js";
import { UNIVERSITY_LABELS, type DataStore } from "../data.js";
import { callStore } from "./callStore.js";
import {
  READ_ONLY,
  capOffset,
  capText,
  containsCI,
  emptyExportHint,
  emptySearchHint,
  equalsCI,
  errorResult,
  filtersEcho,
  idParam,
  itemRef,
  itemSummary,
  limitParam,
  offsetParam,
  pageOf,
  queryErrorResult,
  refLabels,
  textParam,
  textResult,
  yearLabel,
  type Server,
} from "./_shared.js";
import { iiifManifestUrl, itemUrl, itemUrlOrNull } from "../urls.js";
import { collectionFields, collectionsOfItem } from "../collections.js";
import { allowDescriptive, allowStructured } from "../exposure.js";
import { guidanceEnabled } from "../guidance.js";
import { generateItemCitation } from "../citation.js";
import { stripTypedId } from "../typedIds.js";
import { exportLink, EXPORT_FORMATS } from "../resources.js";
import { matchSnippet, placeAliases } from "../matching.js";
import { config } from "../config.js";
import {
  countriesNote, countryNames, fulltextIndex, groupLabelNote, inMappedCollection, neighboursNote, sourceRef, excludedCount,
} from "../fulltextMaps.js";

const SEARCH_LIMIT = limitParam(20, 100);
const MAX_HEADING_WORDS = 4;

/** `keyword` does not read subject headings: "manuscripts" is in no title or description, and the
 * heading of 395 items. An empty or short result then reads as if AMIRA held nothing more. */
function alsoBySubject(store: DataStore, { keyword, ...others }: ResearchFilters, found: ResearchItemRec[]) {
  let subject = keyword?.replace(/["“”]/g, "").trim();
  if (!subject || !allowStructured() || (others.subject && equalsCI(others.subject, subject))) return {};
  const listed = new Set(found);
  const rest = selectResearchItems(store, others).filtered.filter((it) => !listed.has(it));
  const under = (heading: string) => new Set(selectResearchItems(store, { subject: heading }).filtered);
  const headed = under(subject);
  let items = rest.filter((it) => headed.has(it));
  const words = subject.split(/\s+/).filter((w) => w.length > 3);
  if (!items.length && words.length > 1 && words.length <= MAX_HEADING_WORDS) {
    // "early modern manuscripts" is two headings: the items under both, and the rarer one to call with.
    const [rarest, ...more] = words.map((word) => ({ word, items: under(word) })).sort((a, b) => a.items.size - b.items.size);
    items = rest.filter((it) => rarest!.items.has(it) && more.every((m) => m.items.has(it)));
    subject = items[0]?.subjects.find((s) => containsCI(s.label, rarest!.word))?.label ?? rarest!.word;
  }
  if (!items.length) return {};
  // Records and not only their number: models passed over the number.
  const examples = [...new Map(items.map((it) => [it.title, it])).values()].slice(0, 5)
    .map((it) => ({ ...itemRef(it), project: store.projectOf(it)?.name ?? null }));
  return { also_by_subject: { subject, items: items.length,
    hint: "These match by subject heading, which keyword does not read. Call again with this subject and no keyword to list them.", examples } };
}

export function registerResearchItemTools(server: Server, tools: ToolMap): void {
  // === search_research_items ================================================
  tools.search_research_items = server.registerTool(
    "search_research_items",
    {
      title: "Search research items",
      description: "Search the projects' research items (texts, images, film, audio): mostly metadata, some with media. AND filters; empty hits suggest relaxations. export links all matches as a file.",
      annotations: READ_ONLY,
      inputSchema: schemaOnce("search_research_items:in", () => z.strictObject({
        keyword: textParam().optional()
          .describe("Every word must occur in the title, description, abstract, contents or identifiers; quote a phrase to match it exactly"),
        subject: textParam().optional()
          .describe("Subject heading, partial (e.g. 'Architecture'). Subjects absorb the former free-form tags — there is no tag filter"),
        location: textParam().optional()
          .describe("A place at ANY level of the city→country hierarchy: 'Nigeria' finds Lagos items, 'Lagos' finds only Lagos"),
        location_id: z.number().int().positive().optional().describe("Exact location authority ID, including descendants; avoids homonym matches"),
        country: textParam().optional()
          .describe("Country only, exact name or common alias ('Côte d'Ivoire' = 'Ivory Coast'). Use `location` for cities"),
        contributor: textParam().optional().describe("A person/organisation credited on the item; either name order works"),
        project_id: idParam(1000).optional().describe("Project Omeka id"),
        research_section: textParam().optional().describe("e.g. 'Arts & Aesthetics', 'Mobilities'"),
        university: textParam().optional().describe("ubt | unilag | ujkz | ufba | external — code or full name"),
        resource_type: textParam().optional().describe("e.g. 'Image', 'Text', 'Audio', 'Moving image'"),
        genre: textParam().optional().describe("Format term or physical note, partial (e.g. 'interview', 'photograph')"),
        collection: textParam().optional().describe("Collection id, code or partial title from list_collections"),
        language: textParam().optional().describe("Name or ISO code — 'French', 'fr', 'fra' and legacy 'fre' all match"),
        mentions_country: textParam().optional()
          .describe("ILAM African Music articles whose full text names this country 3+ times"),
        year_from: z.number().int().min(0).max(2200).optional().describe("Keep items whose content dates overlap from this year"),
        year_to: z.number().int().min(0).max(2200).optional().describe("Keep items whose content dates overlap up to this year"),
        has_media: z.boolean().optional().describe("true: only items with media files"),
        added_since: isoDate.optional().describe("Added to AMIRA on or after this ISO date"),
        modified_since: isoDate.optional().describe("Changed on or after this ISO date"),
        export: z.enum(EXPORT_FORMATS.research_items).optional().describe("Return a file link instead of rows"),
        limit: SEARCH_LIMIT.schema,
        offset: offsetParam,
      })),
    },
    async (args) => {
      const store = callStore();
      const { limit, echo } = SEARCH_LIMIT.resolve(args.limit);
      const offset = capOffset(args.offset);
      const { export: format, limit: _l, offset: _o, ...filters } = args;
      // Structured-metadata filters are refused under restricted exposure, so a
      // benchmark model cannot narrow by fields it is not allowed to see.
      const refused = researchFilterError(filters, store);
      if (refused) return queryErrorResult(refused);

      const { filtered, suggestions, did_you_mean, fulltextOnly } = selectResearchItems(store, filters);
      if (format) return emptyExportHint(exportLink("research_items", format, filters, filtered.length), filtered.length);

      // Relaxation counts, spellings and the hint are guidance (AMIRA_GUIDANCE).
      const guided = guidanceEnabled();
      // With mentions_country, each row says how often its full text names the country.
      const index = filters.mentions_country ? fulltextIndex(store) : null;
      const named = index ? countryNames(index, placeAliases(filters.mentions_country!)) : null;
      const summary = (it: (typeof filtered)[number]) => fulltextOnly.has(it.o_id)
        // Curator mode: matched only in the private full text, which the snippet quotes.
        ? { ...itemSummary(it, store), matched_in: "restricted_fulltext", fulltext_snippet: matchSnippet(it.restricted?.fulltext, args.keyword!) }
        : itemSummary(it, store);
      const row = (it: (typeof filtered)[number]) => {
        if (!index || !named) return summary(it);
        const mentions = index.articles.get(it.o_id)?.countries.filter((c) => named.has(c.country)) ?? [];
        return { ...summary(it), country_mentions: Object.fromEntries(mentions.map((c) => [c.country, c.mentions])) };
      };
      return textResult({
        ...(index ? { mentions_note: countriesNote(index) } : {}),
        ...pageOf(filtered, offset, limit, row, {
          ...echo,
          ...filtersEcho(filters),
          ...(suggestions && guided ? { suggestions } : {}),
          ...(did_you_mean && guided ? { did_you_mean } : {}),
          ...(guided && !offset ? alsoBySubject(store, filters, filtered) : {}),
        }),
        ...emptySearchHint(filtered.length, filters),
      });
    },
  );

  // === get_research_item ====================================================
  tools.get_research_item = server.registerTool(
    "get_research_item",
    {
      title: "Get research item detail",
      description: "Research-item metadata, linked entities, rights, media files, IIIF manifest and a generated citation (BibTeX/RIS/CSL-JSON). Long fields cap at 25,000 characters.",
      annotations: READ_ONLY,
      inputSchema: schemaOnce("get_research_item:in", () => z.strictObject({
        id: idParam(1000)
          .describe("Omeka id (the number ending its amira_url, e.g. 9902) or a typed id such as research_item:9902"),
        citation_format: z
          .enum(["bibtex", "ris", "csl-json"])
          .optional()
          .describe("Export format for the generated citation: bibtex (default) → `bibtex`, ris → `ris`, csl-json → `csl_json`"),
        include_similar: includeSimilarSchema,
        // Curator mode only (#26): page the private full text in `restricted`.
        // Absent from the public schema, so the public tool surface is unchanged.
        ...(config.access === "curator"
          ? {
              include_fulltext: z.boolean().optional().describe("Curator mode: include the private full text (restricted.fulltext)"),
              fulltext_offset: z.number().int().min(0).optional().describe("Start offset into the private full text (chars)"),
              fulltext_max_chars: z.number().int().min(1).optional().describe("Max private full-text characters (default/max 25000)"),
            }
          : {}),
      })),
    },
    async ({ id, citation_format, include_similar }) => {
      const store = callStore();
      const found = recordArg(store, id, "research_item", () => errorResult("not_found",
        `No research item with id '${stripTypedId(String(id), ["research_item"])}'.`, { suggested_tool: "search_research_items" }));
      if ("error" in found) return found.error;
      const it = found.record;
      const project = store.projectOf(it);
      // The citation names the collection the item is filed under: a real
      // item-set title only, never the project name standing in for one.
      const cite = generateItemCitation(
        it,
        {
          collection: collectionsOfItem(store, it).flatMap((c) => c.sets.map((s) => s.title))[0] ?? null,
          project: project?.name ?? null,
        },
        citation_format ?? "bibtex",
      );
      const description = allowDescriptive() && it.description ? capText(it.description) : null;
      const abstract = allowDescriptive() && it.abstract ? capText(it.abstract) : null;
      const toc = allowDescriptive() && it.toc ? capText(it.toc) : null;
      const provenance = it.provenance_refs?.length ? it.provenance_refs : it.provenance.map((label) => ({ label, o_id: null }));
      const fulltext = allowDescriptive() ? fulltextFields(store, it) : {};

      return textResult({
        id: String(it.o_id),
        omeka_id: it.o_id,
        title: it.title,
        alternative_titles: it.alt_titles,
        type: it.type,
        dates: it.dates,
        date: yearLabel(it),
        ...(allowStructured()
          ? {
              university: UNIVERSITY_LABELS[it.university],
              project: project ? { id: String(project.o_id), omeka_id: project.o_id, name: project.name, amira_url: itemUrl(project.o_id) } : null,
              research_sections: store.sectionsOfItem(it),
              contributors: it.contributors.map((c) => ({
                name: c.name,
                role: c.role,
                ...(c.o_id != null ? { amira_url: itemUrl(c.o_id) } : {}),
                // The affiliation recorded for this credit, which can differ from today's.
                ...(c.affiliation ? { affiliation_at_time: c.affiliation.label, affiliation_amira_url: itemUrlOrNull(c.affiliation.o_id) } : {}),
              })),
              subjects: it.subjects.map((s) => ({ label: s.label, amira_url: itemUrlOrNull(s.o_id) })),
              places: it.places.map((p) => ({
                name: p.label,
                within: store.locationAncestors(p.o_id),
                amira_url: itemUrlOrNull(p.o_id),
              })),
              languages: refLabels(it.languages),
              formats: refLabels(it.formats),
              physical_notes: it.format_notes,
              audiences: it.audiences,
              sponsors: it.sponsors,
              provenance: provenance.map((p) => ({ name: p.label, amira_url: itemUrlOrNull(p.o_id) })),
              related_items: it.related.map((r) => ({
                relation: r.relation,
                title: r.ref.label,
                amira_url: itemUrlOrNull(r.ref.o_id),
              })),
              collections: collectionsOfItem(store, it).map((c) => ({ title: c.title, ...collectionFields(c) })),
            }
          : {}),
        access_rights: it.access_rights,
        license: it.license,
        identifiers: it.typed_identifiers?.length ? it.typed_identifiers : it.identifiers.map((value) => ({ value, type: null })),
        doi: it.doi,
        external_urls: it.urls,
        collection_url: it.collection_url,
        rdspace_handle: it.rdspace_handle ?? null,
        extent: it.extent ?? null,
        ...(allowDescriptive() ? { citation: it.citation } : {}),
        generated_citation: cite.citation,
        [cite.field]: cite.export,
        description: description?.text ?? null,
        description_truncated: description?.truncated || undefined,
        abstract: abstract?.text ?? null,
        abstract_truncated: abstract?.truncated || undefined,
        table_of_contents: toc?.text ?? null,
        table_of_contents_truncated: toc?.truncated || undefined,
        has_media: it.has_media,
        media: (it.media ?? []).map((m) => ({ type: m.type, url: m.url, source: m.source, size: m.size, ...(m.visibility ? { visibility: m.visibility } : {}) })),
        iiif_manifest: it.has_media ? iiifManifestUrl(it.o_id) : null,
        thumbnail: it.thumbnail,
        created: it.created ?? null,
        modified: it.modified ?? null,
        ...fulltext,
        ...(include_similar ? { similar: similarBlock(store, "research_item", it.o_id) } : {}),
        amira_url: itemUrl(it.o_id),
      });
    },
  );
}

/**
 * For an article of the journal the full-text map describes: its closest
 * articles by full text, its content group and the countries its text names.
 * Derived numbers only; the text itself is private and never read here.
 */
function fulltextFields(store: DataStore,it: ResearchItemRec): Record<string, unknown> {
  const index = fulltextIndex(store);
  if (!index || !inMappedCollection(index, it)) return {};
  const article = index.articles.get(it.o_id);
  const source = sourceRef(index);
  if (!article) {
    return { full_text_map: { on_map: false, source,
      note: `Not on the full-text map: no full text, or one of ${excludedCount(index)} articles with full text excluded as shared section text, journal furniture or under 300 words.` } };
  }
  const group = index.groups.get(article.group);
  return {
    closest_in_content: article.neighbours.map(({ id, score }) => {
      const n = store.getItem(String(id))!;
      return { title: n.title, date: yearLabel(n), score, omeka_id: n.o_id, amira_url: itemUrl(n.o_id) };
    }),
    full_text_map: {
      on_map: true,
      group: group ? { id: group.id, label: group.label, label_ai_generated: true, articles: group.members.length } : null,
      ...(group ? { group_note: groupLabelNote(index) } : { group_note: "Not assigned to a content group (unclustered)." }),
      countries_named: article.countries,
      neighbours_note: neighboursNote(index),
      countries_note: countriesNote(index),
      source,
    },
  };
}
