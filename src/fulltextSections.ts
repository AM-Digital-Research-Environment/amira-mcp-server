// Where the parts of a publication's extracted text begin: its introduction, its
// conclusion, and what follows (notes, acknowledgements, references). An article
// states its argument in the first two, which are a tenth of its text: with their
// offsets a reader opens them directly instead of paging through all of it.
//
// PDF text keeps no structure, so the parts are recognised by their headings:
// short lines of their own, in English, German, French, Portuguese and Spanish.
// A part whose heading is not recognised is left out, never guessed.
import { fold } from "./text.js";

/** Offsets into the extracted text, as `fulltext_offset` takes them. */
export interface FulltextSections { introduction?: number; conclusion?: number; back_matter?: number }

const AND = "(?:and|&|und|et|e|y)";
/** "3.", "4.2", "IV", "A)", "Chapter 8:" before the words of a heading. */
const NUMBER = "^[^\\p{L}\\d]{0,3}(?:(?:chapter|kapitel|chapitre|capitulo)\\s+)?(?:(?:\\d{1,2}|[ivx]{1,5})(?:\\.\\d{1,2}){0,3}[.):|]?\\s+|[a-z][.)]\\s+)?";
/** What may follow them: a subtitle, "and prospects", a page number. "Introduction of new crops" is a sentence. */
const REST = `(?:\\s*[:-].*|\\s+${AND}\\s.*|\\.?(?:\\s*\\d{1,4})?)$`;
/** Matched against folded lines: lower case, without accents, every dash a hyphen. */
const heading = (words: string, rest = REST) => new RegExp(`${NUMBER}(?:${words})${rest}`, "u");

const INTRODUCTION = heading("(?:(?:general|allgemeine)\\s+)?(?:introduction|einleitung|einfuhrung|introducao|introduccion)");
const CONCLUSION = heading(
  `(?:(?:summary|discussion|results|findings|implications|zusammenfassung|diskussion|discussao|discusion)\\s+${AND}\\s+)?` +
  "(?:(?:(?:a|some|in|general|final|by way of|towards?(?: a)?|en guise de)\\s+)?conclusions?|conclusao|conclusoes|conclusiones|" +
  // "Conclusion absence and its anticipation": the PDF lost the colon. A verb or "of" makes it a sentence.
  "(?:conclusions?|concluding remarks),? (?!(?:are|is|was|were|can|may|will|of|from|that|which|drawn|about)\\b)[^.;]{3,60}|" +
  "(?:some\\s+)?concluding(?:\\s+(?:remarks?|thoughts?|reflections?|comments?|observations?|notes?|considerations?|discussion))?|" +
  "(?:final|closing)\\s+(?:remarks|thoughts|reflections|considerations)|consideracoes finais|consideraciones finales|" +
  "fazit|schluss(?:folgerung(?:en)?|betrachtung(?:en)?|bemerkung(?:en)?|gedanken|wort)?|ausblick|outlook|epilogue?|coda)");
const REFERENCES = heading(
  "references?(?: cited| list)?|reference list|(?:selected? )?bibliograph(?:y|ie|ia)|works cited|literature(?: cited)?|" +
  "literatur(?:verzeichnis|liste)?|quellen(?:- und literatur)?verzeichnis|sources and references|referencias(?: bibliograficas)?|" +
  "references bibliographiques", "[^\\p{L}\\d,;]{0,3}$");
const NOTES = heading(
  "(?:end)?notes|anmerkungen|notas|acknowledge?ments?|danksagung|remerciements|agradecimentos|" +
  "(?:disclosure|funding|data availability|conflicts? of interest)(?: statement)?|declaration of (?:competing|conflicting) interests?",
  "[^\\p{L}\\d,;]{0,3}$");
/** The same without a line of their own: "Acknowledgement. This article is …". */
const NOTES_RUN_IN = /^(?:acknowledge?ments?|funding(?: statement| information)?|financial support|disclosure(?: statement)?|data availability(?: statement)?|(?:conflicts? of|competing) interests?(?: statement)?)\s?[.:]\s?\S/;
/** The very last lines of some journals' PDFs, also after a long list of references. */
const CITE_THIS = /^(?:how to )?cite this (?:article|chapter|paper)\s?[.:]/;
/** A last paragraph that says what it is, in a text whose conclusion has no heading. */
const CLOSING = /^(?:in conclusion|to conclude|in sum|to sum up|by way of conclusion|en conclusion|pour conclure|en somme|em suma|em conclusao|para concluir|zusammenfassend|abschliessend)\b/;

/** A heading starts with a capital or a number: a line of running text can be short too. */
const STARTS_LIKE_ONE = /^[^\p{L}\d]{0,3}[\p{Lu}\d]/u;

/** Whether running text follows a heading: long lines, and few that are or end in a page number, as in a list of contents. */
function beforeProse(text: string, at: number): boolean {
  const next = text.slice(at, at + 1_000).split("\n").slice(1).map((l) => l.trim()).filter(Boolean).slice(0, 8);
  const long = next.filter((l) => l.length >= 35).length;
  return next.filter((l) => /(?:^|[.\s…])\d{1,3}$/.test(l)).length * 2 < long;
}

/** The start of the last run of offsets that lie within `gap` of each other: a heading
 * is repeated as a running head, and a conclusion can end with an epilogue. */
function lastRun(offsets: readonly number[], gap: number): number | undefined {
  let start = offsets.length - 1;
  while (start > 0 && offsets[start]! - offsets[start - 1]! <= gap) start--;
  return offsets[start];
}

/**
 * The parts of `text` whose headings are recognised. A volume of papers has a
 * conclusion and references per paper and none of its own, so only its
 * introduction is given: `collection` says that a work is one, and so do papers
 * that begin again after a list of references.
 */
export function fulltextSections(text: string, { collection = false } = {}): FulltextSections {
  const length = text.length;
  const introductions: number[] = [], conclusions: number[] = [], closings: number[] = [];
  const references: number[] = [], back: number[] = [], runIn: number[] = [], cite: number[] = [];
  let papers = 1, listed = false;
  for (const { 0: line, index: at } of text.matchAll(/^.{4,}$/gm)) {
    if (!STARTS_LIKE_ONE.test(line)) continue;
    const folded = fold(line.slice(0, 100)).trim();
    if (at > 0.5 * length && CLOSING.test(folded)) closings.push(at);
    if (at > 0.5 * length && NOTES_RUN_IN.test(folded)) runIn.push(at);
    if (at > 0.5 * length && CITE_THIS.test(folded)) cite.push(at);
    if (line.length > 90) continue;
    const introduction = INTRODUCTION.test(folded);
    if (introduction) introductions.push(at);
    if (introduction || CONCLUSION.test(folded)) {
      if (listed) papers++;
      listed = false;
      if (!introduction && at > 0.5 * length) conclusions.push(at);
    } else if (at > 0.3 * length && REFERENCES.test(folded)) {
      listed = true;
      references.push(at);
      back.push(at);
    } else if (at > 0.4 * length && NOTES.test(folded)) back.push(at);
  }
  const introduction = introductions.find((at) => at < Math.max(0.15 * length, 20_000) && beforeProse(text, at));
  const parts: FulltextSections = introduction === undefined ? {} : { introduction };
  if (collection || papers > 2) return parts;

  // About four pages: a running head, or the epilogue after a conclusion.
  const headed = lastRun(conclusions, 12_000);
  // Notes can take a seventh of an article, between its last sentence and its references.
  const after = (offsets: number[]) => offsets.filter((at) => at > (headed ?? 0)).sort((a, b) => a - b);
  const back_matter = lastRun(after(references.length ? [...back, ...runIn] : runIn), Math.max(0.15 * length, 5_000)) ?? after(cite).at(-1);
  const end = back_matter ?? length;
  const conclusion = headed ?? closings.filter((at) => at > 0.8 * end && at < end).at(-1);
  return {
    ...parts,
    ...(conclusion !== undefined ? { conclusion } : {}),
    ...(back_matter !== undefined ? { back_matter } : {}),
  };
}
