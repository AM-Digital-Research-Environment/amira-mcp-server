// MCP Apps (extension `io.modelcontextprotocol/ui`, SEP-1865): the interactive
// UI this server offers. A tool opts in by carrying `_meta.ui.resourceUri`;
// hosts that do not implement the extension ignore that `_meta` and keep the
// plain JSON result, so declaring it is safe on every surface.
//
// ONE resource renders every tool's view (src/ui/page.ts explains why: a
// resource per view meant a copy of the Apps SDK per view). It is registered
// only when at least one tool that renders it survives the active profile.
import { config } from "../config.js";
import { APP_HTML } from "../ui/assets.js";
import { APP_TOOLS, APP_URI } from "../ui/viewContract.js";
import type { Server } from "./_shared.js";

/** MIME type the extension requires for a UI resource. */
const APP_MIME = "text/html;profile=mcp-app";

const APP = {
  name: "amira-app",
  title: "AMIRA research views",
  description:
    "Interactive views of seven tools: collection overview, coverage timeline, research sections by funding phase, " +
    "co-occurrence hub, entity graph, research places map and cluster bibliography.",
};

/**
 * UI resource metadata: no csp domains (the page inlines all CSS/JS and loads
 * nothing from the network, so it runs in the strictest sandbox) and the
 * display modes the app supports (ext-apps 2.2.0 moves this from
 * `appCapabilities.availableDisplayModes` onto the resource).
 */
const APP_RESOURCE_META = { ui: { prefersBorder: false, availableDisplayModes: ["inline", "fullscreen"] as const } };

export function registerAppResources(
  server: Server,
  toolEnabled: (name: string) => boolean = () => true,
  opts: { guidance?: boolean } = {},
): void {
  if (!APP_TOOLS.some((tool) => toolEnabled(tool))) return;
  server.registerResource(
    APP.name,
    APP_URI,
    {
      // AMIRA_GUIDANCE=off: no title or description (src/guidance.ts).
      ...(opts.guidance ?? true ? { title: APP.title, description: APP.description } : {}),
      mimeType: APP_MIME,
      _meta: APP_RESOURCE_META,
      // Immutable per build: a day in public mode. A curator server takes the
      // no-shared-caching rule for every read (src/mcpServer.ts).
      ...(config.access === "curator" ? {} : { cacheHint: { ttlMs: 86_400_000, cacheScope: "public" as const } }),
    },
    () => ({ contents: [{ uri: APP_URI, mimeType: APP_MIME, text: APP_HTML, _meta: APP_RESOURCE_META }] }),
  );
}

/** `_meta` every app-rendering tool carries; the app picks the view itself. */
export const APP_UI_META = { ui: { resourceUri: APP_URI, visibility: ["model", "app"] } };

/**
 * `_meta` of an app tool people can also open directly from a host's own UI
 * (sidebar, + menu), with no prompt. Declares the standard MCP Apps 2.2.0
 * `_meta.ui.entrypoints` and keeps the legacy `"openai/ui"` key for hosts that
 * still read it. The tool may be called with `{}`, so it must need no input,
 * and its title must be at most 60 characters. Other hosts ignore these keys.
 */
export const APP_ENTRY_POINT_META = {
  ui: { ...APP_UI_META.ui, entrypoints: [{ type: "global" }] },
  "openai/ui": { entrypoints: [{ type: "global" }] },
};
