// Omeka JSON-LD items → snapshot records. One function per
// corpus; all evidence for the term choices is scripts/census-report.json.
// Used by the build-time fetcher and the runtime live refresh alike.

import {
  allStrings,
  classId,
  annotationRef,
  annotationValues,
  authorityIds,
  firstLinked,
  languageTagged,
  firstString,
  itemSetIds,
  linkedRefs,
  oid,
  omekaTitle,
  systemDate,
  thumbnailUrl,
  uriValues,
  values,
  valueText,
  vocabTerms,
  yearOf,
  type OmekaItem,
} from "./omekaJSON.js";
import type {
  ChronicleRec,
  Contributor,
  ItemDates,
  ItemSetRec,
  JournalRec,
  LanguageRec,
  LinkedRef,
  LocationRec,
  MediaRec,
  OrganisationRec,
  PersonRec,
  PlaylistRec,
  PodcastRec,
  ProjectRec,
  PublicationRec,
  RelatedRef,
  ResearchItemRec,
  SectionRec,
  SubjectRec,
  University,
  VideoRec,
} from "./types.js";

/** Labels/terms the transform needs from the API, resolved once per crawl. */
export interface TransformContext {
  /** marcrel:aut -> "author" etc. (from /api/properties). */
  roleLabel(term: string): string | null;
  /** resource-class o:id -> term, e.g. 297 -> "fabio:JournalArticle". */
  classTerm(id: number | null): string | null;
}

/** An ERef/EPub eprint permalink. */
const REPOSITORY_PERMALINK = /^https?:\/\/(eref|epub)\.uni-bayreuth\.de\/id\/eprint\/\d+/i;

export function uniFromDreId(dreId: string | null | undefined): University {
  const id = dreId ?? "";
  if (id.startsWith("UBT_")) return "ubt";
  if (id.startsWith("ULG_")) return "unilag";
  if (id.startsWith("UJKZ_")) return "ujkz";
  if (id.startsWith("UFB_")) return "ufba";
  return "external";
}

const cap = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** All marcrel:* credits on an item, with readable role labels. */
function contributorsOf(item: OmekaItem, ctx: TransformContext): Contributor[] {
  const out: Contributor[] = [];
  for (const term of vocabTerms(item)) {
    if (!term.startsWith("marcrel:")) continue;
    const role = cap(ctx.roleLabel(term) ?? term.slice("marcrel:".length));
    for (const v of values(item, term)) {
      const name = valueText(v);
      if (!name) continue;
      // The sync annotates a credit with the contributor's affiliation at the time.
      const affiliation = annotationRef(v, "dcterms:isPartOf");
      out.push({ name, role, o_id: typeof v.value_resource_id === "number" ? v.value_resource_id : null, ...(affiliation ? { affiliation } : {}) });
    }
  }
  return out;
}

/** o:created / o:modified, the record-level timestamps "what's new" filters use. */
function stamps(item: OmekaItem): { created: string | null; modified: string | null } {
  return { created: systemDate(item, "o:created"), modified: systemDate(item, "o:modified") };
}

/** The model that generated a transcript (`dre:generatedBy` on bibo:content). */
function transcriptGeneratedBy(item: OmekaItem): LinkedRef | null {
  for (const v of values(item, "bibo:content")) {
    const ref = annotationRef(v, "dre:generatedBy");
    if (ref) return ref;
  }
  return null;
}

// --- research items -----------------------------------------------------------

/** Date term -> short key. Rights/admin dates are exposed but do not drive content-year ranges. */
const DATE_TERMS: Record<string, string> = {
  "dcterms:created": "created",
  "fabio:hasDateCollected": "collected",
  "dcterms:issued": "issued",
  "dcterms:dateCopyrighted": "copyrighted",
  "dcterms:date": "date",
  "dcterms:available": "available",
  "dcterms:valid": "valid",
  "dcterms:modified": "modified",
};
const NON_CONTENT_DATE_KEYS = new Set(["copyrighted", "available", "valid", "modified"]);

const RELATED_TERMS: Record<string, string> = {
  "dcterms:replaces": "replaces",
  "dcterms:isReplacedBy": "replaced by",
  "dcterms:hasVersion": "has version",
  "dcterms:isVersionOf": "version of",
  "dcterms:hasFormat": "has format",
};

function datesOf(item: OmekaItem): { dates: ItemDates; year_min: number | null; year_max: number | null } {
  const dates: ItemDates = {};
  const years: number[] = [];
  for (const [term, key] of Object.entries(DATE_TERMS)) {
    const texts = allStrings(item, term);
    if (texts.length === 0) continue;
    dates[key] = texts.join("; ");
    if (NON_CONTENT_DATE_KEYS.has(key)) continue;
    for (const t of texts) {
      // timestamps ("2013-01-01") and intervals ("2021-07-01/2023-01-31") alike
      for (const m of t.matchAll(/\d{4}/g)) {
        const y = yearOf(m[0]);
        if (y != null) years.push(y);
      }
    }
  }
  return {
    dates,
    year_min: years.length ? Math.min(...years) : null,
    year_max: years.length ? Math.max(...years) : null,
  };
}

export function transformResearchItem(
  item: OmekaItem,
  ctx: TransformContext,
  universityOfProject: (projectOId: number | null) => University,
): ResearchItemRec {
  const formats: LinkedRef[] = [];
  const formatNotes: string[] = [];
  for (const v of values(item, "dcterms:format")) {
    const label = valueText(v);
    if (!label) continue;
    if (typeof v.value_resource_id === "number") formats.push({ label, o_id: v.value_resource_id });
    else formatNotes.push(label);
  }

  const related: RelatedRef[] = [];
  for (const [term, relation] of Object.entries(RELATED_TERMS)) {
    for (const ref of linkedRefs(item, term)) related.push({ relation, ref });
  }

  const project = firstLinked(item, "dcterms:isPartOf");
  const { dates, year_min, year_max } = datesOf(item);

  return {
    o_id: oid(item),
    dre_id: firstString(item, "dre:id") ?? `omeka-${oid(item)}`,
    title: omekaTitle(item),
    alt_titles: [
      ...allStrings(item, "fabio:hasTranslatedTitle"),
      ...allStrings(item, "fabio:hasSubtitle"),
      ...allStrings(item, "dcterms:alternative"),
    ],
    type: firstString(item, "dcterms:type"),
    project,
    subjects: linkedRefs(item, "dcterms:subject"),
    places: linkedRefs(item, "dcterms:spatial"),
    languages: linkedRefs(item, "dcterms:language"),
    formats,
    format_notes: formatNotes,
    contributors: contributorsOf(item, ctx),
    dates,
    year_min,
    year_max,
    description: allStrings(item, "dcterms:description").join("\n") || null,
    abstract: firstString(item, "dcterms:abstract"),
    toc: firstString(item, "dcterms:tableOfContents"),
    audiences: allStrings(item, "dcterms:audience"),
    sponsors: allStrings(item, "frapo:isFundedBy"),
    provenance: allStrings(item, "dcterms:provenance"),
    provenance_refs: linkedRefs(item, "dcterms:provenance"),
    access_rights: allStrings(item, "dcterms:accessRights"),
    license: firstString(item, "dcterms:license"),
    identifiers: allStrings(item, "dcterms:identifier"),
    typed_identifiers: values(item, "dcterms:identifier")
      .map((v) => ({ value: valueText(v), type: annotationValues(v, "dcterms:type").map(valueText).find(Boolean) ?? null }))
      .filter((v) => v.value),
    doi: uriValues(item, "bibo:doi")[0]?.url ?? null,
    urls: uriValues(item, "fabio:hasURL").map((u) => u.url),
    collection_url: uriValues(item, "dre:collectionUrl")[0]?.url ?? null,
    related,
    citation: allStrings(item, "dcterms:bibliographicCitation"),
    has_media: Array.isArray(item["o:media"]) && item["o:media"].length > 0,
    thumbnail: thumbnailUrl(item),
    item_sets: itemSetIds(item),
    university: universityOfProject(project?.o_id ?? null),
    ...stamps(item),
    extent: firstString(item, "dcterms:extent"),
    rdspace_handle: firstString(item, "dre:rdspaceHandle"),
    media: [],
  };
}

/** An item set (collection) — fetched from /api/item_sets, not /api/items. */
export function transformItemSet(itemSet: OmekaItem): ItemSetRec {
  const project = linkedRefs(itemSet, "dcterms:isPartOf").find((ref) => ref.o_id != null) ?? null;
  const code = firstString(itemSet, "dre:id");
  // Registry sets ("Persons", "Languages") carry neither; keep their records minimal.
  return { o_id: oid(itemSet), title: omekaTitle(itemSet), ...(project ? { project } : {}), ...(code ? { code } : {}) };
}

/** A media record and the item it belongs to (/api/media). */
export function transformMedia(media: OmekaItem): { owner: number | null; record: MediaRec } {
  const item = media["o:item"];
  const owner = item && typeof item === "object" && typeof (item as Record<string, unknown>)["o:id"] === "number"
    ? (item as Record<string, number>)["o:id"]! : null;
  const str = (key: string): string | null => {
    const v = media[key];
    return typeof v === "string" && v.trim() ? v.trim() : null;
  };
  const size = media["o:size"];
  return {
    owner,
    record: {
      o_id: oid(media),
      type: str("o:media_type"),
      url: str("o:original_url"),
      source: str("o:source"),
      size: typeof size === "number" && Number.isFinite(size) ? size : null,
    },
  };
}

// --- authorities & registry corpora -------------------------------------------

export function transformPerson(item: OmekaItem): PersonRec {
  return {
    o_id: oid(item),
    name: omekaTitle(item),
    affiliations: linkedRefs(item, "dcterms:isPartOf"),
    identifiers: authorityIds(item, "dcterms:identifier"),
    alt_names: allStrings(item, "dcterms:alternative"),
  };
}

/** A subject authority (template 6, item set 1852): LCSH heading or free tag. */
export function transformSubject(item: OmekaItem): SubjectRec {
  return {
    o_id: oid(item),
    name: omekaTitle(item),
    vocabulary: firstString(item, "dcterms:type"),
    uri: uriValues(item, "dcterms:identifier")[0]?.url ?? null,
  };
}

/**
 * A Wikidata URI in the entity form every other record uses
 * (`http://www.wikidata.org/entity/Q…`): one location carried the page URL
 * (`https://www.wikidata.org/wiki/Q…`). Any other URI is returned unchanged.
 */
export function wikidataUri(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = /^https?:\/\/(?:www\.)?wikidata\.org\/(?:wiki|entity)\/(Q\d+)\/?$/i.exec(url.trim());
  return m ? `http://www.wikidata.org/entity/${m[1]!.toUpperCase()}` : url;
}

export function transformOrganisation(item: OmekaItem): OrganisationRec {
  const type = (firstString(item, "dcterms:type") ?? "").toLowerCase();
  const lat = Number.parseFloat(firstString(item, "geo:lat") ?? "");
  const lng = Number.parseFloat(firstString(item, "geo:long") ?? "");
  return {
    o_id: oid(item),
    name: omekaTitle(item),
    kind: type === "institution" ? "institution" : type === "group" ? "group" : "organisation",
    part_of: linkedRefs(item, "dcterms:isPartOf"),
    latitude: Number.isFinite(lat) ? lat : null,
    longitude: Number.isFinite(lng) ? lng : null,
    wikidata: wikidataUri(uriValues(item, "dcterms:identifier").find((u) => /wikidata\.org/i.test(u.url))?.url
      ?? uriValues(item, "dcterms:identifier")[0]?.url),
    alt_names: allStrings(item, "dcterms:alternative"),
    identifiers: authorityIds(item, "dcterms:identifier"),
  };
}

export function transformLocation(item: OmekaItem): LocationRec {
  const lat = Number.parseFloat(firstString(item, "geo:lat") ?? "");
  const lng = Number.parseFloat(firstString(item, "geo:long") ?? "");
  return {
    o_id: oid(item),
    name: omekaTitle(item),
    latitude: Number.isFinite(lat) ? lat : null,
    longitude: Number.isFinite(lng) ? lng : null,
    parent: firstLinked(item, "dcterms:isPartOf"),
    wikidata: wikidataUri(uriValues(item, "dcterms:identifier")[0]?.url),
    place_type: firstString(item, "dcterms:type"),
  };
}

/** dcterms:temporal numeric:interval "2019-01-01/2025-12-31" -> {start, end}. */
function temporalRange(item: OmekaItem): { start: string | null; end: string | null } {
  const t = firstString(item, "dcterms:temporal");
  if (!t) return { start: null, end: null };
  const [start, end] = t.split("/").map((s) => s.trim());
  return { start: start || null, end: end || null };
}

export function transformProject(item: OmekaItem): ProjectRec {
  const dreId = firstString(item, "dre:id") ?? `omeka-${oid(item)}`;
  return {
    o_id: oid(item),
    dre_id: dreId,
    name: omekaTitle(item),
    description: firstString(item, "dcterms:abstract"),
    sections: linkedRefs(item, "dcterms:isPartOf"),
    pis: linkedRefs(item, "dcterms:creator"),
    members: linkedRefs(item, "foaf:member"),
    funded_by: linkedRefs(item, "frapo:isFundedBy"),
    date: temporalRange(item),
    url: uriValues(item, "fabio:hasURL")[0]?.url ?? null,
    university: uniFromDreId(dreId),
    alt_names: allStrings(item, "dcterms:alternative"),
    access_contacts: linkedRefs(item, "dcterms:mediator"),
  };
}

export function transformSection(item: OmekaItem): SectionRec {
  return {
    o_id: oid(item),
    name: omekaTitle(item),
    description: firstString(item, "dcterms:abstract"),
    date: temporalRange(item),
    pis: linkedRefs(item, "dcterms:creator"),
    members: linkedRefs(item, "foaf:member"),
    spokesperson: firstString(item, "marcrel:spk"),
    url: uriValues(item, "fabio:hasURL")[0]?.url ?? null,
  };
}

// --- publications --------------------------------------------------------------

// Every publication resource class the sync writes → the normalized type the
// tools filter and cite on. Keep exhaustive: the fallback below de-namespaces
// and lowercases the class term, which happens to be right for `fabio:Preprint`
// and wrong for everything else (`fabio:MastersThesis` → "mastersthesis",
// `bibo:Document` → "bibo:document" — the regex only strips a `fabio:` prefix).
// Templates 24-32 were added upstream in 2026-09; see the africa-multiple-data
// skill's publications reference for the EP3 type → template mapping.
const PUB_CLASS_TO_TYPE: Record<string, string> = {
  "fabio:JournalArticle": "article",
  "fabio:Book": "book",
  "fabio:BookChapter": "chapter",
  "fabio:ConferencePaper": "conference",
  "fabio:DoctoralThesis": "doctoral_thesis",
  "fabio:WorkingPaper": "working_paper",
  "fabio:JournalIssue": "journal_issue",
  "fabio:BookReview": "book_review",
  "fabio:BlogPost": "online_post",
  "fabio:Dataset": "research_data",
  "fabio:Preprint": "preprint",
  "fabio:NewspaperArticle": "newspaper_article",
  // A contribution in a German juristischer Kommentar — an entry in a
  // reference work, which is what fabio:Entry denotes.
  "fabio:Entry": "legal_commentary",
  "fabio:ReferenceEntry": "encyclopedia_entry",
  // Deliberately the neutral class upstream: an ERef "Übersetzung" may be a
  // translated book or a translated article.
  "bibo:Document": "translation",
  // Editorship of a book series *or* a journal, hence fabio:Series.
  "fabio:Series": "series_editorship",
  "fabio:Thesis": "habilitation",
  "fabio:MastersThesis": "masters_thesis",
  "fabio:BachelorsThesis": "bachelors_thesis",
};

export function transformPublication(item: OmekaItem, ctx: TransformContext, classOId: number | null): PublicationRec {
  const term = ctx.classTerm(classOId);
  const date = firstString(item, "dcterms:date");
  const pageStart = firstString(item, "bibo:pageStart");
  const pageEnd = firstString(item, "bibo:pageEnd");
  // dcterms:isPartOf is a resource link when the venue is a Journal authority
  // item (template 23); series/book titles remain literals. Keep both faces.
  const venueRef = firstLinked(item, "dcterms:isPartOf");
  return {
    o_id: oid(item),
    pub_id: firstString(item, "dcterms:identifier") ?? `omeka-${oid(item)}`,
    identifiers: allStrings(item, "dcterms:identifier"),
    series: allStrings(item, "dre:series"),
    conference_details: allStrings(item, "bibo:presentedAt"),
    num_pages: firstString(item, "bibo:numPages"),
    external_links: uriValues(item, "fabio:hasURL"),
    access_rights: allStrings(item, "dcterms:accessRights"),
    rights: allStrings(item, "dcterms:rights"),
    // The publications sync writes the licence as a uri value with a label
    // ("CC BY 4.0"); dcterms:rights is kept as the older fallback (#45).
    license: firstString(item, "dcterms:license"),
    license_url: uriValues(item, "dcterms:license")[0]?.url ?? null,
    advisers: linkedRefs(item, "marcrel:ths"),
    degree_granting_institutions: linkedRefs(item, "marcrel:dgg"),
    publisher_ref: firstLinked(item, "dcterms:publisher"),
    type: (term && PUB_CLASS_TO_TYPE[term]) ?? (term ? term.replace(/^fabio:/, "").toLowerCase() : "publication"),
    title: omekaTitle(item),
    date,
    year: yearOf(date),
    authors: linkedRefs(item, "bibo:authorList"),
    editors: linkedRefs(item, "bibo:editorList"),
    venue: venueRef?.label ?? null,
    venue_ref: venueRef?.o_id != null ? venueRef : null,
    volume: firstString(item, "bibo:volume"),
    issue: firstString(item, "bibo:issue"),
    pages: firstString(item, "bibo:pages") ?? (pageStart && pageEnd ? `${pageStart}-${pageEnd}` : pageStart),
    publisher: firstString(item, "dcterms:publisher"),
    doi: uriValues(item, "bibo:doi")[0]?.url ?? null,
    isbn: firstString(item, "bibo:isbn13") ?? firstString(item, "bibo:isbn"),
    issn: firstString(item, "bibo:issn"),
    abstract: firstString(item, "bibo:abstract"),
    subjects: linkedRefs(item, "dcterms:subject"),
    language: firstString(item, "dcterms:language"),
    // Repository permalinks first: each ERef/EPub id links its permalink on
    // dcterms:identifier (MongoDB2OmekaS, 27 Oct 2026; bibo:uri before),
    // then the URN. The Wikidata link is not a repository URL.
    urls: [
      ...uriValues(item, "dcterms:identifier").filter((u) => REPOSITORY_PERMALINK.test(u.url)),
      ...uriValues(item, "bibo:uri"),
    ].map((u) => u.url).filter((url, i, all) => all.indexOf(url) === i),
    status: firstString(item, "bibo:status"),
    funders: linkedRefs(item, "frapo:isFundedBy"),
    places_of_publication: linkedRefs(item, "marcrel:pup"),
    relations: allStrings(item, "dcterms:relation"),
    fulltext: firstString(item, "bibo:content"),
    has_media: Array.isArray(item["o:media"]) && item["o:media"].length > 0,
    thumbnail: thumbnailUrl(item),
    abstracts: languageTagged(item, "bibo:abstract"),
    languages: allStrings(item, "dcterms:language"),
    ...stamps(item),
    media: [],
  };
}

/** A publication venue — Journal authority item (template 23, set 41268). */
export function transformJournal(item: OmekaItem): JournalRec {
  return {
    o_id: oid(item),
    title: omekaTitle(item),
    issn: firstString(item, "bibo:issn"),
    country: firstLinked(item, "dcterms:spatial"),
    url: uriValues(item, "dcterms:identifier")[0]?.url ?? null,
  };
}

// --- podcasts / videos / playlists / languages ----------------------------------

export function transformPodcast(item: OmekaItem, ctx: TransformContext): PodcastRec {
  const date = firstString(item, "dcterms:date");
  const episode = Number.parseInt(firstString(item, "bibo:number") ?? "", 10);
  return {
    o_id: oid(item),
    title: omekaTitle(item),
    series: firstLinked(item, "dcterms:isPartOf"),
    episode: Number.isFinite(episode) ? episode : null,
    date,
    year: yearOf(date),
    abstract: firstString(item, "dcterms:abstract"),
    people: contributorsOf(item, ctx),
    url: uriValues(item, "fabio:hasURL")[0]?.url ?? null,
    transcript: firstString(item, "bibo:content"),
    languages: linkedRefs(item, "dcterms:language"),
    duration: firstString(item, "dcterms:extent"),
    transcript_generated_by: transcriptGeneratedBy(item),
    ...stamps(item),
    media: [],
  };
}

export function transformVideo(item: OmekaItem, ctx: TransformContext): VideoRec {
  const date = firstString(item, "dcterms:date");
  return {
    o_id: oid(item),
    title: omekaTitle(item),
    abstract: firstString(item, "dcterms:abstract"),
    playlists: linkedRefs(item, "dcterms:isPartOf"),
    date,
    year: yearOf(date),
    speakers: contributorsOf(item, ctx),
    languages: linkedRefs(item, "dcterms:language"),
    url: uriValues(item, "fabio:hasURL")[0]?.url ?? null,
    transcript: firstString(item, "bibo:content"),
    thumbnail: thumbnailUrl(item),
    duration: firstString(item, "dcterms:extent"),
    transcript_generated_by: transcriptGeneratedBy(item),
    ...stamps(item),
  };
}

// --- Cluster Chronicles -----------------------------------------------------------

/** Resource class → the friendly form a chronicle is filtered by. */
const CHRONICLE_FORMS: Record<string, string> = {
  "fabio:Essay": "essay",
  "fabio:Poem": "poem",
  "fabio:StillImage": "still image",
  "bibo:Event": "event",
  "bibo:AudioVisualDocument": "video",
};

/** The item's resource-class term: resolved by id, else read from its JSON-LD `@type`. */
function classTermOf(item: OmekaItem, ctx: TransformContext, classOId: number | null): string | null {
  const resolved = ctx.classTerm(classOId);
  if (resolved) return resolved;
  const types = item["@type"];
  return Array.isArray(types) ? (types.find((t): t is string => typeof t === "string" && !t.startsWith("o:")) ?? null) : null;
}

/** "fabio:ConferencePaper" → "conference paper" for a class without a mapped form. */
const formOfTerm = (term: string | null): string =>
  term ? (CHRONICLE_FORMS[term] ?? term.slice(term.indexOf(":") + 1).replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()) : "other";

export function transformChronicle(item: OmekaItem, ctx: TransformContext, classOId: number | null = classId(item)): ChronicleRec {
  const date = firstString(item, "dcterms:date");
  const number = Number.parseInt(firstString(item, "bibo:number") ?? "", 10);
  const term = classTermOf(item, ctx, classOId);
  const abstract = values(item, "dcterms:abstract").find((v) => valueText(v));
  return {
    o_id: oid(item),
    title: omekaTitle(item),
    title_language: languageTagged(item, "dcterms:title")[0]?.lang ?? null,
    alt_titles: allStrings(item, "dcterms:alternative"),
    form: formOfTerm(term),
    resource_class: term,
    series: firstLinked(item, "dcterms:isPartOf"),
    number: Number.isFinite(number) ? number : null,
    date,
    year: yearOf(date),
    people: contributorsOf(item, ctx),
    depicts: linkedRefs(item, "foaf:depicts"),
    subjects: linkedRefs(item, "dcterms:subject"),
    places: linkedRefs(item, "dcterms:spatial"),
    languages: linkedRefs(item, "dcterms:language"),
    relations: linkedRefs(item, "dcterms:relation"),
    urls: uriValues(item, "fabio:hasURL").map((u) => u.url),
    identifier: firstString(item, "dcterms:identifier"),
    abstract: abstract ? valueText(abstract) : null,
    abstract_generated_by: abstract ? annotationRef(abstract, "dre:generatedBy") : null,
    description: firstString(item, "dcterms:description"),
    text: firstString(item, "bibo:content"),
    thumbnail: thumbnailUrl(item),
    ...stamps(item),
    media: [],
  };
}

export function transformPlaylist(item: OmekaItem): PlaylistRec {
  return {
    o_id: oid(item),
    title: omekaTitle(item),
    url: uriValues(item, "dcterms:identifier")[0]?.url ?? null,
    description: firstString(item, "dcterms:description"),
  };
}

export function transformLanguage(item: OmekaItem): LanguageRec {
  return {
    o_id: oid(item),
    name: omekaTitle(item),
    code: firstString(item, "dcterms:alternative"),
  };
}

/** Max o:modified across a batch of raw items (freshness probe input, D11). */
export function maxModified(items: OmekaItem[], current: string | null = null): string | null {
  let max = current;
  for (const it of items) {
    const m = systemDate(it, "o:modified");
    if (m && (!max || m > max)) max = m;
  }
  return max;
}
