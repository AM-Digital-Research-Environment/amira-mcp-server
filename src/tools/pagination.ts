import { z } from "zod";
import { CHARACTER_LIMIT } from "./responses.js";
import { guidanceEnabled } from "../guidance.js";
// --- input capping (lenient clamp, not rejection) ---------------------------

export function capLimit(v: number | undefined, def: number, max: number): number {
  if (v === undefined || Number.isNaN(v)) return def;
  return Math.max(1, Math.min(Math.floor(v), max));
}

export function capOffset(v: number | undefined): number {
  if (v === undefined || Number.isNaN(v)) return 0;
  return Math.max(0, Math.floor(v));
}

/**
 * Surface a capped limit (report §effective-limit): when the caller asks for
 * more than `max`, echo both the request and what was actually applied. Returns
 * `{}` when the request was honoured, so uncapped responses stay noise-free.
 */
export function limitEcho(requested: number | undefined, max: number, effective: number): Record<string, unknown> {
  if (requested !== undefined && Number.isFinite(requested) && Math.floor(requested) > max) {
    return { requested_limit: Math.floor(requested), effective_limit: effective };
  }
  return {};
}

// --- shared argument schemas -------------------------------------------------
// Each helper reproduces the zod chain the tools wrote by hand, so the JSON
// schema a tool advertises is unchanged.

/** A list tool's `limit`: the schema and the cap it advertises, in one place. */
export interface LimitParam {
  schema: z.ZodOptional<z.ZodNumber>;
  /** The applied limit and the requested/effective echo (limitEcho) for a requested one. */
  resolve(requested: number | undefined): { limit: number; echo: Record<string, unknown> };
}

/**
 * `limit` defaulting to `def` and capped at `max`. The description defaults to
 * "Default <def>, max <max>"; pass the wording a tool already uses, or null for none.
 */
export function limitParam(def: number, max: number, description: string | null = `Default ${def}, max ${max}`): LimitParam {
  const base = z.number().int().min(1).optional();
  return {
    schema: description === null ? base : base.describe(description),
    resolve: (requested) => {
      const limit = capLimit(requested, def, max);
      return { limit, echo: limitEcho(requested, max, limit) };
    },
  };
}

/** The `offset` of every paged tool. */
export const offsetParam = z.number().int().min(0).max(100_000).optional();

/** A free-text argument (a keyword, a name, a filter value). */
export const textParam = () => z.string().max(1000);

/** An `id` argument: an Omeka id or a typed id, as a string of at most `max` characters or a number. */
export const idParam = (max: number) => z.union([z.string().max(max), z.number()]);

export function capText(text: string, limit = CHARACTER_LIMIT): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  return { text: text.slice(0, limit), truncated: true };
}

// --- pagination (slice first, map only the page) ------------------------------

export interface Page<T> {
  count: number;
  total_matches: number;
  offset: number;
  has_more: boolean;
  next_offset?: number;
  /** True when the page stopped short of `limit` to stay within PAGE_CHAR_BUDGET. */
  response_limited?: boolean;
  results: T[];
  [k: string]: unknown;
}

/**
 * Serialized size budget for one page of results. Hosts move large tool results
 * out of the conversation — Claude Code stores any text result over 50,000
 * characters in a file — and a full page of 100 research items measured 59,808.
 * The budget holds for any future snapshot, whatever a record's length.
 */
export const PAGE_CHAR_BUDGET = 40_000;

/** Paginate `all`, mapping ONLY the returned page through `toSummary`, and stop
 * early (with `response_limited`) when the page would exceed the budget. The
 * envelope keeps the types of `extra`, so a typed tool callback (ReplyFor)
 * checks them against the tool's output schema. */
export function pageOf<T, S, E extends Record<string, unknown> = Record<never, never>>(
  all: T[],
  offset: number,
  limit: number,
  toSummary: (t: T) => S,
  extra: E = {} as E,
): Page<S> & E {
  const total = all.length;
  const results: S[] = [];
  let chars = 0;
  let limited = false;
  for (const record of all.slice(offset, offset + limit)) {
    const summary = toSummary(record);
    const size = JSON.stringify(summary).length + 1;
    if (results.length && chars + size > PAGE_CHAR_BUDGET) {
      limited = true;
      break;
    }
    results.push(summary);
    chars += size;
  }
  const hasMore = offset + results.length < total;
  const env: Page<S> = {
    ...extra,
    count: results.length,
    total_matches: total,
    offset,
    has_more: hasMore,
    results,
  };
  if (hasMore) env.next_offset = offset + results.length;
  if (limited) env.response_limited = true;
  return env as Page<S> & E;
}

/** Echo only the filters the caller actually passed (no null noise — D10).
 * Pagination knobs are not filters, so limit/offset never appear here. */
export function filtersEcho(filters: Record<string, unknown>): Record<string, unknown> {
  const set = Object.fromEntries(
    Object.entries(filters).filter(([k, v]) => v !== undefined && v !== null && v !== "" && k !== "limit" && k !== "offset"),
  );
  return Object.keys(set).length ? { filters: set } : {};
}

/**
 * `{ hint }` for a filtered search that found nothing: a bare empty list reads
 * as "the collection holds nothing", when one filter may be excluding
 * everything. Guidance, so AMIRA_GUIDANCE=off withholds it; a search that
 * matches, or one without filters, never carries it.
 */
export function emptySearchHint(total: number, filters: Record<string, unknown>): Record<string, unknown> {
  const echo = filtersEcho(filters).filters as Record<string, unknown> | undefined;
  if (total > 0 || !guidanceEnabled() || !echo) return {};
  if (Object.keys(echo).length === 1) {
    return { hint: "No record matches this filter. Check its spelling or broaden it; did_you_mean, when present, lists stored values." };
  }
  return { hint: "No record matches all these filters. Drop or broaden them one at a time to find the one that excludes everything." };
}
