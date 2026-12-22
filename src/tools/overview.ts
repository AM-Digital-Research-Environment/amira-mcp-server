import { schemaOnce } from "./schemaOnce.js";
import type { ToolMap } from "./policy.js";
import { z } from "zod";
import { refreshStatus, UNIVERSITY_LABELS } from "../data.js";
import { callStore } from "./callStore.js";
import { SITE_BASE, config } from "../config.js";
import { visibilityCounts } from "./curator.js";
import { allowStructured, exposureLevel } from "../exposure.js";
import { READ_ONLY, textResult, type ReplyFor, type Server } from "./_shared.js";
import { APP_ENTRY_POINT_META } from "./apps.js";
import type { University } from "../types.js";
import { overviewSchema } from "./outputSchemas.js";

function tally<T>(items: T[], key: (t: T) => string | string[] | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const it of items) {
    const k = key(it);
    const keys = Array.isArray(k) ? k : k != null ? [k] : [];
    for (const one of keys) if (one) out[one] = (out[one] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(out).sort((a, b) => b[1] - a[1]));
}

export function registerOverviewTools(server: Server, tools: ToolMap): void {
  tools.get_collection_overview = server.registerTool(
    "get_collection_overview",
    {
      title: "Africa Multiple collection overview",
      // Renders as stat tiles + ranked breakdowns in MCP Apps hosts; plain JSON
      // everywhere else. Also Claude's global entry point: it needs no input.
      _meta: APP_ENTRY_POINT_META,
      description: "Start here: corpus counts, text coverage, breakdowns, dates, snapshot freshness and refresh status.",
      annotations: READ_ONLY,
      inputSchema: schemaOnce("get_collection_overview:in", () => z.strictObject({})),
      outputSchema: schemaOnce("get_collection_overview:out", () => overviewSchema),
    },
    async (): ReplyFor<typeof overviewSchema> => {
      const store = callStore();

      const payload = store.cached(`overview:${exposureLevel()}`, () => {
        let yearMin: number | null = null;
        let yearMax: number | null = null;
        for (const it of store.items) {
          if (it.year_min != null && (yearMin == null || it.year_min < yearMin)) yearMin = it.year_min;
          if (it.year_max != null && (yearMax == null || it.year_max > yearMax)) yearMax = it.year_max;
        }

        const pubsWithFulltext = store.publications.filter((p) => p.fulltext).length;
        const videosWithTranscript = store.videos.filter((v) => v.transcript).length;
        const podcastsWithTranscript = store.podcasts.filter((p) => p.transcript).length;
        const chroniclesWithText = store.chronicles.filter((c) => c.text).length;

        return {
          collection_name: "Africa Multiple Cluster of Excellence — research data (AMIRA)",
          site_url: SITE_BASE,
          counts: {
            projects: store.projects.length,
            research_items: store.items.length,
            persons: store.persons.length,
            // Untyped organisations (a funder, say) are listed by list_institutions, so counted
            // here: institutions + groups is every organisation.
            institutions: store.organisations.filter((o) => o.kind !== "group").length,
            groups: store.organisations.filter((o) => o.kind === "group").length,
            research_sections: store.sections.length,
            publications: store.publications.length,
            publications_with_fulltext: pubsWithFulltext,
            journals: store.journals.length,
            podcasts: store.podcasts.length,
            podcasts_with_transcript: podcastsWithTranscript,
            youtube_videos: store.videos.length,
            videos_with_transcript: videosWithTranscript,
            cluster_chronicles: store.chronicles.length,
            cluster_chronicles_with_text: chroniclesWithText,
          },
          // Relational breakdowns are structured-level metadata.
          ...(allowStructured()
            ? {
                universities: Object.fromEntries(
                  (Object.keys(UNIVERSITY_LABELS) as University[]).map((u) => [u, UNIVERSITY_LABELS[u]]),
                ),
                items_by_university: tally(store.items, (it) => UNIVERSITY_LABELS[it.university]),
                items_by_research_section: tally(store.items, (it) => store.sectionsOfItem(it)),
                items_by_resource_type: tally(store.items, (it) => it.type),
                items_by_language: tally(store.items, (it) => it.languages.map((l) => l.label)),
                chronicles_by_form: tally(store.chronicles, (c) => c.form),
                research_sections: store.sections.map((s) => s.name),
              }
            : { items_by_resource_type: tally(store.items, (it) => it.type) }),
          content_date_range: yearMin != null ? { earliest: yearMin, latest: yearMax } : null,
          ...(exposureLevel() !== "full" ? { metadata_exposure: exposureLevel() } : {}),
          // Curator mode (#26): the counts above include private records; this splits them.
          ...(config.access === "curator" ? { access: "curator", visibility: visibilityCounts(store) } : {}),
          data_snapshot: {
            source: store.source,
            fetched_at: store.manifest.fetchedAt,
            max_modified: store.manifest.maxModified,
            api_base: store.manifest.apiBase,
            note: config.access === "curator"
              ? "Curator mode: an authenticated snapshot of the Omeka S API, including private records and private values; " +
                "the server contacts no database. Loaded from the curator cache."
              : `Data is a snapshot of the public Omeka S API (site '${config.siteSlug}'); the server contacts no database. ` +
                (store.source === "cache" ? "Loaded from a refreshed local cache." : "Loaded from the bundled snapshot."),
          },
        };
      });
      return textResult({ ...payload, refresh: refreshStatus() });
    },
  );
}
