// MCP App view: the co-occurrence hub — the visual form of find_related, and the
// one chart that shows the cluster's core analytic rather than describing it.
// "Relationality" means an entity is constituted by what it connects to; a hub
// puts the seed at the centre and radiates its connections, which a stack of
// ranked lists cannot do.
//
// COLOUR: find_related returns SIX relation types, and six CVD-separable hues
// do not exist in the Africa Multiple brand set — validated, not assumed: the
// best five-hue candidates failed all-pairs CVD separation (worst pair ΔE 2.4
// deutan) and the normal-vision floor. Per the rule that you cut or facet
// rather than invent hues, identity here is carried SPATIALLY: each relation
// type owns a labelled angular sector, and every spoke uses the one validated
// accent. Spoke length encodes co-occurrence count. No legend is needed, and
// the encoding survives greyscale, print and forced-colors.

import type { AppView } from "./shell.js";

// The hub is drawn by hubSvg (src/ui/views/_shared.js) and styled in SHELL_CSS,
// shared with the entity graph.
export const RELATED_VIEW: AppView = { name: "related", title: "AMIRA — co-occurrence hub", css: "", file: "related.js" };
