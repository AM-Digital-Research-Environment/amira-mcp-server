// The cheap probes (D11): whether the curator key is accepted, and whether the
// remote instance changed since a snapshot was taken.

import { config } from "../config.js";
import { FULLTEXT_SOURCE } from "../fulltextMaps.js";
import { systemDate, type OmekaItem } from "../omekaJSON.js";
import { SNAPSHOT_SCHEMA_VERSION, type SnapshotManifest } from "../types.js";
import { normalizeSiteUrl, SITE_URL_FIELD } from "../urls.js";
import { fetchJSON } from "./http.js";

/** Said when the authentication probe fails; quotes no secret. */
export const KEY_NOT_ACCEPTED = "Omeka key not accepted or lacks view-all";

/**
 * Curator mode: prove the service key is accepted and can see private
 * resources. Omeka answers an unknown, revoked or mistyped key with the
 * anonymous data (HTTP 200), never an error, so a crawl alone cannot tell; the
 * probe (AMIRA_CURATOR_AUTH_PROBE, by default `items?is_public=0&site_id=<id>&per_page=1`)
 * must return a non-empty array, and no element marked public (that would mean
 * the filter was ignored). Anything else fails closed, flagged `omekaAuth`
 * like a 401/403, so the caller drops the private data (src/storeLifecycle.ts).
 */
export async function probeCuratorAuth(apiBase: string, signal?: AbortSignal, probePath = config.curatorAuthProbe): Promise<void> {
  const { body } = await fetchJSON<unknown>(`${apiBase}/${probePath}`, signal);
  // Every row must be a resource marked private: a row without o:is_public
  // proves nothing about the key (#55).
  const ok = Array.isArray(body) && body.length > 0 &&
    body.every((r) => r !== null && typeof r === "object" && (r as Record<string, unknown>)["o:is_public"] === false);
  if (!ok) {
    throw Object.assign(new Error(`${KEY_NOT_ACCEPTED}: the authentication probe found no private resource`), { omekaAuth: true });
  }
}

/**
 * The site's public base URL as DRE Site URLs publishes it on
 * `/api/sites/<siteId>` (`o-module-dre-site-urls:url`), normalised (src/urls.ts);
 * null when the module is not installed (the field is absent) or the site is
 * not visible to this request (404). Any other failure, or a value that is not
 * an absolute http(s) URL, throws: a snapshot never records a base it cannot use.
 */
export async function fetchSiteUrl(apiBase: string, signal?: AbortSignal, siteId = config.siteId): Promise<string | null> {
  let body: unknown;
  try {
    ({ body } = await fetchJSON<unknown>(`${apiBase}/sites/${siteId}`, signal));
  } catch (err) {
    if ((err as { status?: number }).status === 404) return null;
    throw err;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new Error(`Omeka site ${siteId} probe returned no site`);
  const raw = (body as Record<string, unknown>)[SITE_URL_FIELD];
  if (raw === undefined || raw === null) return null;
  const url = normalizeSiteUrl(raw);
  if (!url) throw new Error(`Omeka site ${siteId} publishes an invalid ${SITE_URL_FIELD}`);
  return url;
}

/** Freshness probe: max o:modified + item total of the AMIRA site (D11), the
 * item-set signature, and the site's public base URL. Scoped by site, not
 * instance-wide: items of another site (the ICDL bibliography) never trigger a
 * recrawl or change the recorded total. */
export interface RemoteProbe {
  maxModified: string | null; totalItems: number; itemSetsSignature?: string; totalItemSets?: number;
  /** `fetchSiteUrl`: null when no site URL is published; absent from probes built without it. */
  siteUrl?: string | null;
}
export async function probeRemote(apiBase: string, signal?: AbortSignal, siteId = config.siteId): Promise<RemoteProbe> {
  const { body, total } = await fetchJSON<OmekaItem[]>(
    `${apiBase}/items?site_id=${siteId}&sort_by=modified&sort_order=desc&per_page=1`, signal,
  );
  if (!Array.isArray(body) || !Number.isSafeInteger(total) || total < 0 || (total > 0 && !body[0])) {
    throw new Error("Omeka freshness probe returned an invalid item list or total-results header");
  }
  const sets = await fetchJSON<OmekaItem[]>(`${apiBase}/item_sets?site_id=${siteId}&sort_by=modified&sort_order=desc&per_page=1`, signal);
  if (!Array.isArray(sets.body) || !Number.isSafeInteger(sets.total) || sets.total < 0 || (sets.total > 0 && !sets.body[0])) {
    throw new Error("Omeka item-set freshness probe returned an invalid item list or total-results header");
  }
  const siteUrl = await fetchSiteUrl(apiBase, signal, siteId);
  return { maxModified: body[0] ? systemDate(body[0], "o:modified") : null, totalItems: total,
    totalItemSets: sets.total, itemSetsSignature: JSON.stringify([sets.total, sets.body[0] ? systemDate(sets.body[0], "o:modified") : null]),
    siteUrl };
}

/** True when the local manifest is older than what the probe reports. */
export function isStale(local: SnapshotManifest, probe: RemoteProbe): boolean {
  // An older snapshot schema lacks fields the current tools serve: recrawl.
  if (local.schemaVersion < SNAPSHOT_SCHEMA_VERSION) return true;
  if (probe.itemSetsSignature !== undefined && local.itemSetsSignature !== probe.itemSetsSignature) return true;
  if (probe.maxModified && (!local.maxModified || probe.maxModified > local.maxModified)) return true;
  if (local.totalItemsOnInstance != null && probe.totalItems !== local.totalItemsOnInstance) return true;
  // The site moved (DRE Site URLs installed, removed or reconfigured): every
  // amira_url of the snapshot would name the old address, so recrawl to record the new one.
  if (probe.siteUrl !== undefined && normalizeSiteUrl(local.siteUrl) !== probe.siteUrl) return true;
  // A full-text map from an older pin: the release moved the pin, so fetch the new files.
  if (local.fulltextMaps && local.fulltextMaps.tag !== FULLTEXT_SOURCE.tag) return true;
  return false;
}
