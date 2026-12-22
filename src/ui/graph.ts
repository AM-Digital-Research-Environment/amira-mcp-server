// MCP App view: the one-hop entity graph. It draws the co-occurrence hub of the
// related view (hubSvg, src/ui/views/_shared.js): entity
// types own angular sectors, spoke length is a distinct-record count, and
// labels sit on a common ring, rotated along their spoke, so neighbours never
// collide. A graph has up to fifteen entity types and no validated palette
// separates that many, so identity is carried by position and a heading, not
// by hue, and the figure survives greyscale and print.
//
// Selecting a spoke opens that neighbour's links and the records behind its
// strongest one directly under the diagram; re-centring is a separate action,
// so reading the evidence for a link never throws the view away. Type chips
// call the tool again with `types`, which the server applies before its
// bounds: a client-side filter would come too late, after languages and
// formats had spent the node budget.
import type { AppView } from "./shell.js";
const CSS = String.raw`
.graph .spoke.derived { stroke-dasharray: 6 4; stroke-linecap: butt; }
.graph .hit { stroke: transparent; stroke-width: 16; }
.node-link { cursor: pointer; outline: none; }
.hub .node-link:hover .spoke, .hub .node-link.picked .spoke { stroke: var(--ink-strong); }
.hub .node-link.picked .label { fill: var(--ink-strong); font-weight: 700; }
.node-link:focus-visible .label { font-weight: 700; text-decoration: underline; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 10px; }
.chips button { min-height: 30px; padding: 4px 10px; border-radius: 999px; font-size: 12px; }
.chips button[aria-pressed="true"] { background: var(--bar); border-color: var(--bar); color: var(--on-bar); }
.pick { margin-top: 14px; }
.pick ul { margin: 6px 0 10px; padding-left: 18px; }
.pick li { margin: 3px 0; }
.row-button { text-align: left; border: 0; padding: 0; min-height: 0; color: var(--bar); }
th:last-child { width: 100px; }
button[data-edge] { white-space: nowrap; }
`;
export const GRAPH_VIEW: AppView = { name: "graph", title: "AMIRA — entity graph", css: CSS, file: "graph.js" };
