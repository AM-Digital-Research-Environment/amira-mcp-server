import type { WindowField } from "./textWindows.js";
import type { ErrorCode } from "../errorCodes.js";
export type { ErrorCode } from "../errorCodes.js";
import { exposureMessage } from "../exposure.js";
import { guidanceEnabled } from "../guidance.js";
export type Server = import("@modelcontextprotocol/server").McpServer;
type StandardSchemaWithJSON = import("@modelcontextprotocol/server").StandardSchemaWithJSON;
type ToolResultFor<S extends StandardSchemaWithJSON> = import("@modelcontextprotocol/server").ToolResultFor<S>;

/** Maximum length of any single free-text field returned to the model. */
export const CHARACTER_LIMIT = 25000;

// --- result / annotation helpers --------------------------------------------

/**
 * Behaviour hints shared by every tool. The display name lives in the tool's own
 * `title` (hosts prefer it over `annotations.title`), so the annotations no
 * longer repeat it — that duplicate cost ~250 discovery tokens. The explicit
 * read-only/destructive/open-world hints stay: OpenAI's app review checks them.
 */
export const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/**
 * Characters that never reach a client: C0 controls and DEL (tab, newline and
 * carriage return excepted, since transcripts and full texts use them) and
 * every Private-Use code point. A stray one inside an Omeka field silently
 * breaks a link or a citation key, so the server scrubs its own output instead
 * of trusting every future snapshot; the IWAC server does the same.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is this regex's purpose
const STRIP_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uE000-\uF8FF\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/gu;

/** A copy of `value` with STRIP_CHARS removed from every string it holds. */
export function scrub<T>(value: T): T {
  if (typeof value === "string") return value.replace(STRIP_CHARS, "") as T;
  if (Array.isArray(value)) return value.map(scrub) as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scrub(item)])) as T;
  }
  return value;
}

/** Standard tool result: COMPACT JSON text (pretty-printing cost ~24% of every
 * response pre-1.0) plus structuredContent for structured-data clients (the
 * policy keeps it only on tools with an output schema or an app). */
export type TextResult<T extends Record<string, unknown> = Record<string, unknown>> = {
  content: { type: "text"; text: string }[];
  structuredContent: T;
};

/** A tool error. `isError: true` exempts it from the output schema, both when
 * the SDK validates at runtime and in a callback typed with `ToolResultFor`. */
export type ErrorResult = TextResult & { isError: true };

/** Standard tool result. Generic in the payload so a callback typed with the
 * `ReplyFor<typeof outputSchema>` checks `structuredContent` at compile time. */
export function textResult<T extends Record<string, unknown>>(payload: T): TextResult<T> {
  const clean = scrub(payload);
  return {
    content: [{ type: "text" as const, text: JSON.stringify(clean) }],
    structuredContent: clean,
  };
}

/**
 * What an async tool callback returns when its output schema is `S`. Annotating
 * the callback with it (SDK 2.5 `ToolResultFor`) checks every successful
 * result's `structuredContent` against the schema at compile time; results with
 * `isError: true` stay exempt. The SDK validates at runtime either way.
 */
export type ReplyFor<S extends StandardSchemaWithJSON> = Promise<ToolResultFor<S>>;

/**
 * Uniform structured error (report §error-handling): `{ error: { code, message,
 * suggested_tool?, available_values? } }`. `code` is a stable machine token
 * (`not_found`, `invalid_id`, …, the closed set in src/errorCodes.ts);
 * `message` stays human-readable.
 *
 * With AMIRA_GUIDANCE=off only `code` and a message survive: `terse` when the
 * message also gives advice (another tool to call, what to do next), which is
 * then the message minus that advice. A message that only says what was wrong
 * with the call needs no `terse`.
 */
export function errorResult(
  code: ErrorCode,
  message: string,
  extra: { suggested_tool?: string; available_values?: unknown[]; terse?: string } = {},
): ErrorResult {
  if (!guidanceEnabled()) return { ...textResult({ error: { code, message: extra.terse ?? message } }), isError: true };
  const error: Record<string, unknown> = { code, message };
  if (extra.suggested_tool) error.suggested_tool = extra.suggested_tool;
  if (extra.available_values?.length) error.available_values = extra.available_values;
  return { ...textResult({ error }), isError: true };
}

/** Structured refusal when an opt-in text is hidden by the exposure level. */
export function textAccessDisabledResult(field: WindowField): ErrorResult {
  return errorResult("text_access_disabled", `The ${field} is hidden at this exposure level. ${exposureMessage("full")}`);
}

/** Structured refusal for a whole tool/filter gated by the exposure level. */
export function exposureRestrictedResult(needs: "descriptive" | "structured" | "full", what: string): ErrorResult {
  return errorResult("exposure_restricted", `${what} is not available: ${exposureMessage(needs)}`);
}

/**
 * An export link that matched nothing would hand over an empty file in
 * silence: add a hint (guidance) to its JSON text and structured content.
 */
export function emptyExportHint<T extends { content: { type: string }[]; structuredContent: Record<string, unknown> }>(result: T, total: number): T {
  if (total > 0 || !guidanceEnabled()) return result;
  const summary = { ...result.structuredContent, hint: "No record matches these filters, so the export file is empty. Broaden or drop a filter." };
  const [, ...rest] = result.content;
  return { ...result, content: [{ type: "text" as const, text: JSON.stringify(summary) }, ...rest], structuredContent: summary };
}

/** Render a typed query-layer error (src/researchItemQuery.ts QueryError). */
export function queryErrorResult(err: { code: ErrorCode; message: string; needs?: "descriptive" | "structured" | "full" }): ErrorResult {
  return err.needs ? errorResult("exposure_restricted", `${err.message}: ${exposureMessage(err.needs)}`) : errorResult(err.code, err.message);
}
