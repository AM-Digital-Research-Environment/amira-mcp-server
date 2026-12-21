// The citation URL builder (issue #1 D3/D5). Every entity the server returns is
// an Omeka S item, so there is exactly one citable URL shape: the public item
// page on the AMIRA site. Emitted as `amira_url` on every record; the pre-1.0
// dashboard URL scheme is gone.
//
// Where the site's pages live is Omeka's to say, not a slug's: with DRE Site
// URLs a site may drop `/s/` (`<host>/amira/item/5`), sit at the root of the
// primary host (`<host>/item/5`) or have a host of its own. The module puts
// that base on `GET /api/sites/<id>` as `o-module-dre-site-urls:url`; the crawl
// records it in the snapshot manifest (`siteUrl`), and the page URLs below are
// built from the manifest of the store being served, so they always match the
// snapshot they cite. Without the module (no `siteUrl`), the base is core's
// `<AMIRA_SITE_BASE>/s/<AMIRA_SITE_SLUG>`. Admin, IIIF and API URLs belong to
// the primary host and stay on AMIRA_SITE_BASE.
import { SITE_BASE, SITE_SLUG } from "./config.js";

/** The API field of DRE Site URLs that carries a site's public base URL. */
export const SITE_URL_FIELD = "o-module-dre-site-urls:url";

/** Core's page base, used when the snapshot records no site URL (the module not installed). */
export const FALLBACK_SITE_URL = `${SITE_BASE}/s/${SITE_SLUG}`;

/**
 * A site URL in its one canonical spelling: absolute http(s), lower-case host,
 * no default port, no credentials, query or fragment, and no trailing slash
 * (a site at a host root, `https://host/`, becomes `https://host`, so a page
 * is always `<base>/item/<id>`). Null for anything else.
 */
export function normalizeSiteUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.search || url.hash) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

/** The page base a snapshot manifest's `siteUrl` names, or the fallback when it names none (or an invalid one). */
export function siteUrlOf(manifestSiteUrl: unknown): string {
  return normalizeSiteUrl(manifestSiteUrl) ?? FALLBACK_SITE_URL;
}

let siteUrlProvider: () => unknown = () => undefined;
/** Wired by src/storeLifecycle.ts: the `siteUrl` of the store a call is serving (else the current one). */
export function setSiteUrlProvider(fn: () => unknown): void {
  siteUrlProvider = fn;
}

/** Base of the AMIRA site's public pages, for the store being served. */
export function siteUrl(): string {
  return siteUrlOf(siteUrlProvider());
}

/** Public page for any Omeka item: `<site>/item/<o:id>`. */
export function itemUrl(oId: number): string {
  return `${siteUrl()}/item/${oId}`;
}

/** `amira_url` for records that may lack a resolved item id. */
export function itemUrlOrNull(oId: number | null | undefined): string | null {
  return oId == null ? null : itemUrl(oId);
}

/** Public page for an item set (collection): `<site>/item-set/<o:id>`. */
export function itemSetUrl(oId: number): string {
  return `${siteUrl()}/item-set/${oId}`;
}

/** IIIF Presentation 3 manifest of an item with media (Omeka IIIF Server module). */
export function iiifManifestUrl(oId: number): string {
  return `${SITE_BASE}/iiif/3/${oId}/manifest`;
}

/** IIIF Presentation 3 collection for an item set. */
export function iiifCollectionUrl(oId: number): string {
  return `${SITE_BASE}/iiif/3/collection/${oId}`;
}

/** Omeka admin page of an item (curator mode: a private record has no public page). */
export function adminItemUrl(oId: number): string {
  return `${SITE_BASE}/admin/item/${oId}`;
}

/** Omeka admin page of an item set. */
export function adminItemSetUrl(oId: number): string {
  return `${SITE_BASE}/admin/item-set/${oId}`;
}

/** Omeka admin page of a media record (curator mode: a private media file is never linked directly). */
export function adminMediaUrl(oId: number): string {
  return `${SITE_BASE}/admin/media/${oId}`;
}
