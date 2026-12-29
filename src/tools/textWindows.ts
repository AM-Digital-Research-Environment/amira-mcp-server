import { z } from "zod";
import { CHARACTER_LIMIT } from "./responses.js";
import { allowFullText } from "../exposure.js";
import { fulltextSections } from "../fulltextSections.js";
import { guidanceEnabled } from "../guidance.js";
import type { PublicationRec } from "../types.js";
// --- large-text windowing (transcripts, publication full text) ---------------
//
// One implementation behind get_podcast/get_video (`transcript`),
// get_publication (`fulltext`), get_chronicle (`text`) and the ChatGPT `fetch` adapter, so the opt-in +
// offset/max paging contract can never drift between tools again (the v1.4.2
// lesson). Content is exposure-gated: under AMIRA_EXPOSURE below `full`, the
// existence flags stay but the text itself is reported as access-disabled.

export type WindowField = "transcript" | "fulltext" | "text";

/** The paging arguments of an opt-in transcript (get_podcast, get_video, fetch). */
export const transcriptWindowParams = {
  transcript_offset: z.number().int().min(0).optional().describe("Start offset into the transcript (chars), with include_transcript"),
  transcript_max_chars: z.number().int().min(1).optional().describe("Max transcript characters to return (default/max 25000)"),
};

/** The paging arguments of an opt-in publication full text (get_publication, fetch). */
export const fulltextWindowParams = {
  fulltext_offset: z.number().int().min(0).optional().describe("Start offset into the full text (chars), with include_fulltext"),
  fulltext_max_chars: z.number().int().min(1).optional().describe("Max full-text characters to return (default/max 25000)"),
};

/** The paging arguments of an opt-in Cluster Chronicles text (get_chronicle). */
export const textWindowParams = {
  text_offset: z.number().int().min(0).optional().describe("Start offset into the text (chars), with include_text"),
  text_max_chars: z.number().int().min(1).optional().describe("Max text characters to return (default/max 25000)"),
};

export interface WindowOpts {
  include?: boolean;
  offset?: number;
  maxChars?: number;
  /**
   * Chars still available after the surrounding document body (the `fetch`
   * adapter, which wraps the window in a metadata header and then caps the
   * whole thing). Sizing the slice against what is LEFT keeps
   * `<field>_returned_chars` honest; capping the concatenation afterwards
   * trimmed the tail silently and made `offset + returned_chars` skip exactly
   * the header's worth of characters on the next page.
   */
  budget?: number;
}

/** Below this many free chars an appended window is not worth emitting. */
const MIN_WINDOW = 200;

function windowSlice(text: string, opts: WindowOpts): { slice: string; offset: number } {
  const offset = Math.max(0, Math.floor(opts.offset ?? 0));
  const max = Math.max(
    1,
    Math.min(Math.floor(opts.maxChars ?? CHARACTER_LIMIT), CHARACTER_LIMIT, opts.budget ?? CHARACTER_LIMIT),
  );
  return { slice: text.slice(offset, offset + max), offset };
}

/**
 * Detail-tool shape: `has_<field>` + `<field>_length` always; the windowed text
 * plus offset/returned/truncated when opted in; a paging hint (or an
 * access-disabled marker under restricted exposure) when not. The hints are
 * guidance: AMIRA_GUIDANCE=off drops them, here and in textWindowAppend.
 */
export function textWindowFields(field: WindowField, text: string | null, opts: WindowOpts): Record<string, unknown> {
  const total = text?.length ?? 0;
  const has = total > 0;
  if (!allowFullText()) {
    return { [`has_${field}`]: has, [`${field}_length`]: total, ...(has ? { [`${field}_access`]: "disabled" } : {}) };
  }
  if (!opts.include) {
    const paged = opts.offset !== undefined || opts.maxChars !== undefined;
    return {
      [`has_${field}`]: has,
      [`${field}_length`]: total,
      ...(has && guidanceEnabled()
        ? {
            [`${field}_hint`]: paged
              ? `${field}_offset / ${field}_max_chars apply only with include_${field}=true; set it to read the text.`
              : `Set include_${field}=true for the text (page long ones with ${field}_offset / ${field}_max_chars).`,
          }
        : {}),
    };
  }
  const { slice, offset } = windowSlice(text ?? "", opts);
  const truncated = offset + slice.length < total;
  return {
    [`has_${field}`]: has,
    [field]: has ? slice : null,
    [`${field}_length`]: total,
    [`${field}_offset`]: offset,
    [`${field}_returned_chars`]: slice.length,
    [`${field}_truncated`]: truncated || undefined,
    ...(truncated ? { [`${field}_next_offset`]: offset + slice.length } : {}),
    ...pastEndHint(field, has, offset, total),
  };
}

/**
 * `fulltext_section_offsets`: where a publication's introduction, conclusion and
 * back matter begin, to pass as fulltext_offset. An edited volume (editors, no
 * author) has a conclusion per chapter and none of its own. Absent when no part
 * is recognised, and under restricted exposure.
 */
export function fulltextSectionFields(p: PublicationRec): Record<string, unknown> {
  if (!allowFullText() || !p.fulltext) return {};
  const offsets = fulltextSections(p.fulltext, { collection: !p.authors.length && p.editors.length > 0 });
  return Object.keys(offsets).length ? { fulltext_section_offsets: offsets } : {};
}

/** `<field>_hint` when the offset lies at or past the end of a non-empty text. */
function pastEndHint(field: WindowField, has: boolean, offset: number, total: number): Record<string, unknown> {
  if (!has || offset < total || !guidanceEnabled()) return {};
  return { [`${field}_hint`]: `${field}_offset ${offset} is past the end: the ${field} has ${total} characters (offsets 0–${total - 1}).` };
}

/**
 * Fetch-adapter shape: the text to APPEND to the document body (or an omission
 * marker) plus the same paging metadata, mirroring textWindowFields.
 */
export function textWindowAppend(
  field: WindowField,
  label: string,
  text: string | null,
  opts: WindowOpts,
): { append: string | null; meta: Record<string, unknown> } {
  const total = text?.length ?? 0;
  const has = total > 0;
  if (!allowFullText()) {
    return {
      append: has ? `\n[${label} exists (${total} chars) but access is disabled by the server's exposure policy.]` : null,
      meta: { [`has_${field}`]: has, [`${field}_included`]: false, [`${field}_length`]: total, ...(has ? { [`${field}_access`]: "disabled" } : {}) },
    };
  }
  const guided = guidanceEnabled();
  if (!opts.include || !has) {
    return {
      append: !has
        ? null
        : guided
          ? `\n[${label} omitted (${total} chars) — call fetch again with include_${field}=true to append it (page long ones with ${field}_offset / ${field}_max_chars).]`
          : `\n[${label} omitted (${total} chars).]`,
      meta: {
        [`has_${field}`]: has,
        [`${field}_included`]: false,
        [`${field}_length`]: total,
        ...(has && guided
          ? { [`${field}_hint`]: `Set include_${field}=true to append the ${label.toLowerCase()} (page long ones with ${field}_offset / ${field}_max_chars).` }
          : {}),
      },
    };
  }
  // Asked for, but the document header already spent the caller's max_chars.
  // Say so rather than appending a slice that capText would then trim.
  if (opts.budget !== undefined && opts.budget < MIN_WINDOW) {
    return {
      append: guided
        ? `\n[${label} exists (${total} chars) but does not fit within max_chars — raise max_chars, or read it from the detail tool.]`
        : `\n[${label} exists (${total} chars) but does not fit within max_chars.]`,
      meta: {
        [`has_${field}`]: true,
        [`${field}_included`]: false,
        [`${field}_length`]: total,
        ...(guided ? { [`${field}_hint`]: `Raise max_chars (the record's metadata alone filled it) to append the ${label.toLowerCase()}.` } : {}),
      },
    };
  }
  const { slice, offset } = windowSlice(text ?? "", opts);
  const truncated = offset + slice.length < total;
  const pastEnd = offset >= total;
  return {
    append: pastEnd
      ? `\n[${label}: offset ${offset} is past the end (${total} chars).]`
      : `\n${label}:\n${slice}`,
    meta: {
      [`has_${field}`]: true,
      [`${field}_included`]: true,
      [`${field}_length`]: total,
      [`${field}_offset`]: offset,
      [`${field}_returned_chars`]: slice.length,
      [`${field}_truncated`]: truncated || undefined,
      ...(truncated ? { [`${field}_next_offset`]: offset + slice.length } : {}),
      ...pastEndHint(field, true, offset, total),
    },
  };
}
