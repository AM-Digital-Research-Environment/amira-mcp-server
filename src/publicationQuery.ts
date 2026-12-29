// Shared publication selection for search, facets and the export resource.
// Counts always describe the complete filtered corpus, before pagination or
// summary formatting. Returns data and typed errors; the tools render them.
import { z } from "zod";
import { config } from "./config.js";
import type { DataStore } from "./data.js";
import type { PublicationRec } from "./types.js";
import { allowDescriptive, allowFullText, allowStructured, exposureLevel } from "./exposure.js";
import { personMatches } from "./names.js";
import { anyContainsCI, closestValues, containsCI, emptyKeyword, equalsCI, keywordMatchesFolded, parseKeyword, refLabels } from "./matching.js";
import { fold, foldCached } from "./text.js";
import { invalidDate, isoDate, sinceMatches, type QueryError } from "./researchItemQuery.js";
import { parseTypedId } from "./typedIds.js";
import { INVALID_YEAR_RANGE } from "./errorCodes.js";

export const publicationFilters = {
  keyword: z.string().max(1000).optional().describe("Title, abstracts, venue, subjects or full text; every word must match, quote a phrase"),
  author: z.string().max(1000).optional().describe("Author/editor name, either name order"),
  type: z.string().max(1000).optional().describe("Exact type; discover values with list_publication_facets"),
  venue: z.string().max(1000).optional().describe("Journal/book title, partial, or journal:ID"),
  subject: z.string().max(1000).optional().describe("Subject heading, partial"),
  language: z.string().max(1000).optional().describe("Language name or ISO code"),
  has_fulltext: z.boolean().optional().describe("Filter by extracted full-text availability"),
  year_from: z.number().int().min(0).max(2200).optional(),
  year_to: z.number().int().min(0).max(2200).optional(),
  added_since: isoDate.optional().describe("Added to AMIRA on or after this ISO date"),
};
export type PublicationFilters = z.infer<z.ZodObject<typeof publicationFilters>>;

export function publicationFilterError(args: PublicationFilters): QueryError | null {
  if (args.year_from !== undefined && args.year_to !== undefined && args.year_from > args.year_to) {
    return { code: "invalid_range", message: INVALID_YEAR_RANGE };
  }
  if (invalidDate(args.added_since)) return { code: "invalid_date", message: "`added_since` must be an ISO date such as 2026-09-01." };
  for (const key of ["author", "venue", "subject", "language"] as const) {
    if (args[key] && !allowStructured()) return { code: "exposure_restricted", needs: "structured", message: `The \`${key}\` filter is not available` };
  }
  return null;
}

/** The order publications are listed and exported in: newest first, then by title. */
export const newestFirst = (a: PublicationRec, b: PublicationRec): number =>
  (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title) || a.o_id - b.o_id;

/** Every abstract (all languages) — only the first used to be searchable. */
export function abstractsOf(p: PublicationRec): string[] {
  return p.abstracts?.length ? p.abstracts.map((a) => a.text) : p.abstract ? [p.abstract] : [];
}

/** Every catalogued language of a publication. */
export function languagesOf(p: PublicationRec): string[] {
  return p.languages?.length ? p.languages : p.language ? [p.language] : [];
}

interface FoldedMeta { title: string[]; about: string[]; venue: string[]; all: string[] }

/** Folded metadata fields per publication at the current exposure level, built once
 * per snapshot: the title, then what it is about (abstracts are descriptive,
 * subjects structured), then the venue; `all` holds the three together. */
function foldedMeta(store: DataStore): Map<number, FoldedMeta> {
  const folded = (fields: (string | null | undefined)[]) => fields.filter((s): s is string => !!s).map(fold);
  return store.cached(`publication-meta:${exposureLevel()}`, () => new Map(store.publications.map((p) => {
    const title = folded([p.title]), venue = folded(allowStructured() ? [p.venue] : []);
    const about = folded([...(allowDescriptive() ? abstractsOf(p) : []), ...(allowStructured() ? refLabels(p.subjects) : [])]);
    return [p.o_id, { title, about, venue, all: [...title, ...about, ...venue] }];
  })));
}

const LETTER = /[\p{L}\p{N}]/u;
/** Occurrences counted per text and needles per keyword: enough for any real query,
 * and a bound on what a keyword of fragments ("th he er …") can cost. */
const MAX_FITS = 500, MAX_NEEDLES = 20;

/** How well the occurrences of a folded word or phrase fit: 1 as a word or its
 * plural, 0.5 at the start of a longer word ("islam" in "islamic"), 0.25 inside
 * one ("oral" in "pastoral"). */
function fits(text: string, needle: string): { best: number; sum: number } {
  let best = 0, sum = 0;
  for (let i = text.indexOf(needle), n = 0; i >= 0 && n < MAX_FITS; i = text.indexOf(needle, i + needle.length), n++) {
    const end = i + needle.length;
    const after = text[text[end] === "s" ? end + 1 : end] ?? "";
    const fit = i > 0 && LETTER.test(text[i - 1]!) ? 0.25 : LETTER.test(after) ? 0.5 : 1;
    best = Math.max(best, fit);
    sum += fit;
  }
  return { best, sum };
}

/** What a keyword is weighed by: its words and quoted phrases, and at double weight
 * each two neighbouring words as typed, since "oral history" side by side says
 * more than "pastoral" and "history" chapters apart. */
function needlesOf(keyword: string): { needle: string; weight: number }[] {
  const { phrases, terms } = parseKeyword(keyword);
  const typed = fold(keyword).replace(/["\s]+/g, " ");
  const pairs = terms.slice(1).flatMap((term, i) => {
    const from = typed.indexOf(terms[i]!), to = typed.indexOf(term, from + terms[i]!.length);
    return from >= 0 && to > from && to - from <= 40 ? [typed.slice(from, to + term.length)] : [];
  });
  return [...[...phrases, ...terms].map((needle) => ({ needle, weight: 1 })), ...pairs.map((needle) => ({ needle, weight: 2 }))]
    .slice(0, MAX_NEEDLES);
}

/** A text shorter than this counts as this long: two mentions on three pages are not a subject. */
const DENSITY_FLOOR = 50_000;

/**
 * The order of `sort: "relevance"`: how prominent the keyword is in each
 * publication, newest first among equals. Every word counts by where it stands
 * (the title, then abstracts and subjects, then the venue) and by how densely the
 * full text uses it. Newest first, a search answers with the latest texts that
 * mention its words once: of the first ten for "climate change", one was about it.
 * Null without a usable keyword, when there is nothing to be relevant to. A change
 * here should come with `npm run evaluate-retrieval`.
 */
export function byRelevance(store: DataStore, keyword: string | undefined): ((a: PublicationRec, b: PublicationRec) => number) | null {
  const needles = keyword ? needlesOf(keyword) : [];
  if (!needles.length) return null;
  const meta = foldedMeta(store);
  const best = (fields: string[], needle: string) => Math.max(0, ...fields.map((f) => fits(f, needle).best));
  const scoreOf = (p: PublicationRec): number => {
    const { title, about, venue } = meta.get(p.o_id) ?? { title: [fold(p.title)], about: [], venue: [] };
    const raw = allowFullText() ? p.fulltext ?? (config.access === "curator" ? p.restricted?.fulltext : null) : null;
    const text = raw ? foldCached(raw) : "";
    return needles.reduce((score, { needle, weight }) => {
      const density = (10_000 * fits(text, needle).sum) / Math.max(DENSITY_FLOOR, text.length);
      const prominence = 3 * best(title, needle) + 1.5 * best(about, needle) + 0.5 * best(venue, needle) + (1.5 * density) / (density + 1);
      // The square root: all words fairly prominent beat one word very prominent.
      return score + weight * Math.sqrt(prominence);
    }, 0);
  };
  const scores = new Map<number, number>();
  const score = (p: PublicationRec): number => {
    const known = scores.get(p.o_id) ?? scoreOf(p);
    scores.set(p.o_id, known);
    return known;
  };
  return (a, b) => score(b) - score(a) || newestFirst(a, b);
}

/** What appeared in a venue: in that one journal or book for its typed id ("journal:520"),
 * else in any whose title contains the text. The title "Religion" is part of 15 others. */
function inVenue(value: string): (p: PublicationRec) => boolean {
  const typed = parseTypedId(value);
  const oId = typed && (typed.kind === "journal" || typed.kind === "publication") ? Number(typed.key) : Number.NaN;
  return Number.isSafeInteger(oId) ? (p) => p.venue_ref?.o_id === oId : (p) => containsCI(p.venue, value);
}

export function selectPublications(store: DataStore, args: PublicationFilters) {
  const fulltextOnly = new Set<number>();
  /** Curator mode (#26): matched only in a private full text. */
  const restrictedOnly = new Set<number>();
  const curator = config.access === "curator";
  const parsed = args.keyword ? parseKeyword(args.keyword) : null;
  const keyword = parsed && !emptyKeyword(parsed) ? parsed : null;
  const meta = keyword ? foldedMeta(store) : null;
  const ofVenue = args.venue ? inVenue(args.venue) : null;
  const records = store.publications.filter((p) => {
    if (args.type && !equalsCI(p.type, args.type)) return false;
    if (ofVenue && !ofVenue(p)) return false;
    if (args.subject && !anyContainsCI(refLabels(p.subjects), args.subject)) return false;
    if (args.language && !store.languageIndex.matches(languagesOf(p).map((label) => ({ label, o_id: null })), args.language)) return false;
    if (args.has_fulltext !== undefined && !!p.fulltext !== args.has_fulltext) return false;
    if (args.year_from !== undefined && (p.year ?? -Infinity) < args.year_from) return false;
    if (args.year_to !== undefined && (p.year ?? Infinity) > args.year_to) return false;
    if (args.added_since && !sinceMatches(p.created, args.added_since)) return false;
    if (args.author && ![...p.authors, ...p.editors].some((r) => personMatches(r.label, args.author!))) return false;
    if (keyword && meta) {
      const fields = meta.get(p.o_id)?.all ?? [fold(p.title)];
      if (!keywordMatchesFolded(keyword, fields)) {
        if (allowFullText() && p.fulltext && keywordMatchesFolded(keyword, [...fields, foldCached(p.fulltext)])) fulltextOnly.add(p.o_id);
        else if (curator && allowFullText() && p.restricted?.fulltext &&
          keywordMatchesFolded(keyword, [...fields, foldCached(p.restricted.fulltext)])) restrictedOnly.add(p.o_id);
        else return false;
      }
    }
    return true;
  });
  return { records, fulltextOnly, restrictedOnly };
}

/**
 * For a search that found nothing: the closed-vocabulary filters (`type`,
 * `language`) whose value no publication carries at all, with the stored
 * values nearest to it (or all of them, when few).
 */
export function publicationDidYouMean(store: DataStore, args: PublicationFilters): { filter: string; values: string[] }[] {
  const out: { filter: string; values: string[] }[] = [];
  if (args.type && !store.publications.some((p) => equalsCI(p.type, args.type!))) {
    const values = closestValues(args.type.replace(/\s+/g, "_"), store.cached("publications:types", () => [...new Set(store.publications.map((p) => p.type))]), 100);
    if (values.length) out.push({ filter: "type", values });
  }
  if (args.language) {
    const all = store.cached("publications:languages", () => [...new Set(store.publications.flatMap(languagesOf))]);
    const refs = all.map((label) => ({ label, o_id: null }));
    if (!refs.some((r) => store.languageIndex.matches([r], args.language!))) {
      const values = closestValues(args.language, all, 100);
      if (values.length) out.push({ filter: "language", values });
    }
  }
  return out;
}
