import { createHash } from "node:crypto";
import * as path from "node:path";
import type { SnapshotManifest } from "./types.js";

/** Origin and installation path identify an Omeka instance; trailing slashes do not. */
export function normalizeApiBase(base: string): string {
  const url = new URL(base);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("Snapshot API base must be an HTTP(S) URL without credentials, query or fragment");
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

export type AccessMode = "public" | "curator";

export const DEFAULT_SITE_ID = 1;

/**
 * The cache partition of one Omeka instance, access mode and site. A public
 * partition for the default site (1) hashes the API base alone, and a curator
 * partition for site 1 hashes `[apiBase, access]`, so existing AMIRA caches
 * stay valid; any other `AMIRA_SITE_ID` hashes the site id in as well so two
 * sites on one Omeka instance never overwrite each other's cache.
 */
export function snapshotCacheDir(root: string, apiBase: string, access: AccessMode = "public", siteId = DEFAULT_SITE_ID): string {
  const base = normalizeApiBase(apiBase);
  const key = siteId !== DEFAULT_SITE_ID
    ? JSON.stringify([base, access, siteId])
    : access === "public" ? base : JSON.stringify([base, access]);
  return path.join(root, createHash("sha256").update(key).digest("hex").slice(0, 24));
}

/** The access mode a snapshot was crawled in (older snapshots predate the field and are public). */
export const snapshotAccess = (manifest: SnapshotManifest): AccessMode => manifest.access === "curator" ? "curator" : "public";

/** The Omeka site id a snapshot was crawled for (older snapshots predate the field and are site 1). */
export const snapshotSiteId = (manifest: SnapshotManifest): number =>
  (typeof manifest.siteId === "number" && Number.isSafeInteger(manifest.siteId) && manifest.siteId > 0 ? manifest.siteId : DEFAULT_SITE_ID);

export function assertSnapshotSource(manifest: SnapshotManifest, apiBase: string, access: AccessMode = "public", siteId = DEFAULT_SITE_ID): void {
  if (normalizeApiBase(manifest.apiBase) !== normalizeApiBase(apiBase)) {
    throw new Error("Snapshot belongs to a different Omeka instance; configure AMIRA_SITE_BASE and AMIRA_DATA_DIR together");
  }
  if (snapshotAccess(manifest) !== access) {
    throw new Error(`Snapshot was crawled in ${snapshotAccess(manifest)} mode; a ${access}-mode server refuses it`);
  }
  if (snapshotSiteId(manifest) !== siteId) {
    throw new Error(`Snapshot was crawled for site ${snapshotSiteId(manifest)}; this server is configured for site ${siteId} (AMIRA_SITE_ID)`);
  }
  if (!Number.isFinite(Date.parse(manifest.fetchedAt))) throw new Error("Invalid snapshot timestamp");
}

export function snapshotId(manifest: SnapshotManifest): string {
  // The corpus-vector release names the semantic space a neighbour list came
  // from (#12). Appended only when present, so older snapshot ids are unchanged.
  const space = manifest.semanticNeighbours ? [manifest.semanticNeighbours.tag, manifest.semanticNeighbours.model] : [];
  // Likewise the access mode and non-default site id: public site-1 ids are unchanged.
  const access = snapshotAccess(manifest) === "curator" ? ["curator"] : [];
  const site = snapshotSiteId(manifest) !== DEFAULT_SITE_ID ? [`site:${snapshotSiteId(manifest)}`] : [];
  return createHash("sha256").update(JSON.stringify([normalizeApiBase(manifest.apiBase), manifest.fetchedAt,
    manifest.maxModified, manifest.counts, ...space, ...access, ...site])).digest("hex").slice(0, 24);
}
