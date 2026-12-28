// Floors the smoke tests (test/smoke/stdio.mjs, test/smoke/http.mjs) assert
// against the REAL snapshot in data/ — the bundled one locally, a fresh
// `npm run fetch-data` crawl in CI. They are lower bounds, not exact counts:
// a routine data refresh must not red the build, but a snapshot that lost a
// corpus must. One constant per corpus, shared by both transports, so the two
// smoke tests can never disagree about what "the full snapshot" means again.
// 3975 until October 2026, when the "Of Art Worlds" item set (~180 items) was
// made private upstream; 3793 public after that.
import { readFileSync } from "node:fs";
import path from "node:path";
import { SERVER_STDIO } from "../helpers/env.mjs";

export const MIN_RESEARCH_ITEMS = 3750;
export const MIN_PUBLICATIONS = 240;
export const MIN_JOURNALS = 50;
// Cluster Chronicles (item set 50105): 60 works in November 2026.
export const MIN_CHRONICLES = 50;

/**
 * The page base of the snapshot under test, with `/item/` appended. A crawl
 * since DRE Site URLs (v1.49.0) records the address the site publishes in its
 * manifest's `siteUrl` (AMIRA moved to `/amira` on 2026-12-21); an older
 * snapshot, like the bundled one, has none, and pages are core's `/s/amira`.
 * Read from the data/ beside the server under test: an unpacked bundle brings
 * its own, and the checkout that tests it may have none.
 */
export function snapshotItemBase(dataDir = path.join(path.dirname(SERVER_STDIO), "..", "data")) {
  let siteUrl;
  try {
    const { current } = JSON.parse(readFileSync(path.join(dataDir, "active.json"), "utf8"));
    siteUrl = JSON.parse(readFileSync(path.join(dataDir, "generations", current, "manifest.json"), "utf8")).siteUrl;
  } catch {
    siteUrl = undefined;
  }
  const base = typeof siteUrl === "string" && /^https?:\/\//.test(siteUrl)
    ? siteUrl.replace(/\/+$/, "")
    : "https://data.africamultiple.uni-bayreuth.de/s/amira";
  return `${base}/item/`;
}

let failures = 0;

/** Record one smoke check; a failure is printed and counted, never thrown. */
export function check(cond, label) {
  if (!cond) {
    failures++;
    console.error(`  FAIL: ${label}`);
  }
}

/** Number of failed checks so far. */
export const failureCount = () => failures;

/**
 * Compare a listed tool surface with the expected names (derived from
 * manifest.json, never a hard-coded count) and describe any difference.
 */
export function checkToolSurface(names, expected, label) {
  const missing = expected.filter((name) => !names.includes(name));
  const unexpected = names.filter((name) => !expected.includes(name));
  check(
    names.length === expected.length && !missing.length && !unexpected.length,
    `${label}: expected ${expected.length} tools, got ${names.length}` +
      (missing.length ? `; missing ${missing.join(", ")}` : "") +
      (unexpected.length ? `; unexpected ${unexpected.join(", ")}` : ""),
  );
}
