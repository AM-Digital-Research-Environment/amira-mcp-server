// The graph view's script (src/ui/graph.ts names it). Plain browser JavaScript, run
// inside a function scope that returns `render` (src/ui/page.ts viewsScript),
// beside the shared helpers of ./_shared.js. Type-checked with
// tsconfig.views.json and linted by Biome. The trailing `export { render }`
// makes the file a module for those checks; the page assembler drops it.
const api = window.amiraApp,
  esc = api.esc;
/** The result on screen. @type {ToolData} */
let active;
/** The selected neighbour's id. @type {string | null | undefined} */
let picked;
/** The neighbour types the graph is limited to. @type {string[] | null} */
let filter = null;
/** The link whose records are listed, and that page of records. @type {{ edge: ToolData | undefined, data: ToolData } | null} */
let shown = null;
/** Graph loads, evidence pages and entity resolution: each answers only its latest request (#51). */
const graphOrder = requestOrder(),
  evidenceOrder = requestOrder(),
  resolveOrder = requestOrder();
/**
 * Saved state being restored (#32): its seed and type filter are loaded
 * again, and the render of that load reselects the neighbour and link.
 * @type {{ snapshot: string | null, state: ToolData, applying: boolean } | null}
 */
let restoring = null;
/** Save what reconstructs this view: seed, type filter, neighbour, link and its page of records (#32). */
function save() {
  if (restoring || !active) return;
  api.saveState("graph", {
    seed: active.seed,
    types: filter,
    picked: picked || null,
    edge: shown && shown.edge ? shown.edge.id : null,
    offset: shown ? shown.data.offset || 0 : 0,
  });
}
/**
 * Reselect a saved neighbour and link once their graph has loaded, on the
 * snapshot they were saved on only: edge ids and evidence pages belong to it.
 * Keeps `restoring` active until the evidence load commits so an aborted or
 * failed restore does not overwrite localStorage with an empty selection.
 * @param {{ snapshot: string | null, state: ToolData }} saved
 */
function applyRestore(saved) {
  const state = saved.state;
  if (typeof state.picked !== "string") {
    restoring = null;
    save();
    return;
  }
  if (!saved.snapshot || saved.snapshot !== active.snapshot_id) {
    restoring = null;
    save();
    api.status("The collection has been updated since this view was saved, so the selected neighbour was cleared.");
    return;
  }
  const edgeId =
    typeof state.edge === "string" &&
    active.edges.some(function (e) {
      return e.id === state.edge;
    })
      ? state.edge
      : undefined;
  const offset = edgeId ? Math.max(0, Number(state.offset) || 0) : 0;
  const pending = pick(state.picked, edgeId, offset);
  if (pending) {
    pending.then(function () {
      if (restoring === saved) restoring = null;
    });
  } else {
    restoring = null;
    save();
  }
}
// Sectors, clockwise from twelve o'clock. Every entity type belongs to one.
const GROUPS = [
  { key: "people", label: "People", heading: "PEOPLE", types: ["person"] },
  {
    key: "projects",
    label: "Projects",
    heading: "PROJECTS",
    types: ["project", "section", "collection"],
  },
  { key: "places", label: "Places", heading: "PLACES", types: ["location"] },
  {
    key: "subjects",
    label: "Subjects",
    heading: "SUBJECTS",
    types: ["subject"],
  },
  {
    key: "organisations",
    label: "Organisations",
    heading: "ORGANISATIONS",
    types: ["organisation", "journal"],
  },
  {
    key: "records",
    label: "Records",
    heading: "RECORDS",
    types: ["research_item", "publication", "podcast", "video", "chronicle"],
  },
  {
    key: "formats",
    label: "Languages and formats",
    heading: "LANGUAGES, FORMATS",
    types: ["language", "format", "playlist"],
  },
];
/** @param {string} type */
const groupOf = function (type) {
  return (
    GROUPS.find(function (g) {
      return g.types.indexOf(type) >= 0;
    }) || GROUPS[GROUPS.length - 1]
  );
};
/** Most neighbours drawn; the table lists every returned edge. */
const TOTAL = 16;
/** @param {ToolData} r */
function citation(r) {
  return citationLink(r, r.title || r.label);
}
/** One record behind a link, with its corpus. @param {ToolData} r */
function evidenceItem(r) {
  return citation(r) + ' <span class="note">' + esc(r.corpus) + "</span>";
}
/** @param {ToolData} e */
function relationText(e) {
  return e.kind === "explicit"
    ? e.relation.replaceAll("_", " ")
    : "Co-occurrence · " + e.relation.replace("shared_", "").replaceAll("_", " ");
}
/** @param {ToolData} e */
function other(e) {
  return e.source === active.seed ? e.target : e.source;
}
/**
 * The type filter is a candidate until the graph loads: render() commits it
 * from the result, so a failed load leaves the filter on screen in force (#51).
 * @param {string} seed
 * @param {string[] | null} types
 */
function load(seed, types) {
  /** @type {ToolData} */
  const args = { seed: seed };
  if (types) args.types = types;
  return latestCall(graphOrder, "get_entity_graph", args, render);
}
/**
 * @param {string} id
 * @param {number} [offset]
 */
function evidence(id, offset) {
  const args = { seed: active.seed, edge_id: id, snapshot_id: active.snapshot_id, offset: offset || 0 };
  return latestCall(evidenceOrder, "get_entity_graph", args, function (data) {
    evidenceList(
      document.getElementById("evidence"),
      "Evidence · " + data.total_matches + " records",
      data,
      evidenceItem,
      "more-evidence",
      function (next) {
        evidence(id, next);
      },
    );
    shown = {
      edge: active.edges.find(function (e) {
        return e.id === id;
      }),
      data: data,
    };
    restoring = null;
    share();
  });
}
// What the model is told: the graph's centre and type filter, the selected
// neighbour, and the link whose records are listed, with that page of records.
// Labels and titles are data; selectionContext.ts bounds and labels them.
/**
 * @param {ToolData} n
 * @param {string} role
 */
function entity(n, role) {
  return {
    title: n.label,
    id: n.id,
    type: n.type,
    relation: role,
    amira_url: n.amira_url,
    admin_url: n.admin_url,
    visibility: n.visibility,
  };
}
function share() {
  save();
  const nodes = new Map(
      active.nodes.map(function (n) {
        return [n.id, n];
      }),
    ),
    node = picked && nodes.get(picked);
  askLabel(!!node);
  // Entities, then the listed link: two shapes, as selectionContext.ts expects.
  const focus =/** @type {any[]} */ ([entity(nodes.get(active.seed), "graph centre")]);
  if (node) focus.push(entity(node, "selected neighbour"));
  if (shown && shown.edge)
    focus.push({
      title: relationText(shown.edge),
      id: shown.edge.id,
      type: "link",
      count: shown.edge.count,
    });
  api.shareSelection({
    view: "graph",
    summary:
      "Entity graph centred on the first focus entry. Edges shown: " +
      active.edges.length +
      " of " +
      active.total_edges +
      "." +
      (filter ? " Neighbours are limited to the types in filters." : "") +
      (node ? " A neighbour is selected." : "") +
      (shown
        ? " Records behind the selected link: " +
          shown.data.total_matches +
          "; listed: " +
          shown.data.results.length +
          "."
        : ""),
    filters: { types: filter || undefined },
    counts: {
      edges_shown: active.edges.length,
      total_edges: active.total_edges,
    },
    focus: focus,
    records: shown
      ? shown.data.results.map(function (r) {
          return {
            title: r.title || r.label,
            id: r.id,
            corpus: r.corpus,
            amira_url: r.amira_url,
            admin_url: r.admin_url,
            visibility: r.visibility,
          };
        })
      : [],
    records_label: "records behind the selected link",
  });
}
/** Render the selected neighbour's link panel and highlight its spoke. @param {ToolData} node */
function renderPickPanel(node) {
  const id = node.id;
  document.querySelectorAll("g.node-link").forEach(function (g) {
    g.classList.toggle("picked", g.dataset.pick === id);
  });
  const links = active.edges.filter(function (e) {
    return other(e) === id;
  });
  const panel = document.getElementById("pick");
  if (panel)
    panel.innerHTML =
      "<h2>" +
      esc(node.label) +
      ' <span class="note">' +
      esc(node.type) +
      "</span></h2><ul>" +
      links
        .map(function (e) {
          return (
            "<li>" +
            esc(relationText(e)) +
            ' · <button class="row-button" data-edge="' +
            esc(e.id) +
            '">' +
            e.count +
            (e.count === 1 ? " record" : " records") +
            "</button></li>"
          );
        })
        .join("") +
      '</ul><p><button data-node="' +
      esc(id) +
      '">Centre the graph on ' +
      esc(node.label) +
      "</button>" +
      (node.amira_url
        ? ' <a data-citation href="' + esc(node.amira_url) + '">Open in AMIRA</a>'
        : node.admin_url
          ? " " + adminLink(node.admin_url, "Open in the Omeka admin") + ' <span class="note">(private)</span>'
          : "") +
      "</p>";
  return links;
}
/**
 * A neighbour's links, strongest first, and the records behind `initialEdgeId` (or the strongest link).
 * @param {string} id
 * @param {string} [initialEdgeId]
 * @param {number} [initialOffset]
 * @returns {Promise<void> | undefined}
 */
function pick(id, initialEdgeId, initialOffset) {
  const node = active.nodes.find(function (n) {
    return n.id === id;
  });
  // The previous neighbour's records must not be shared with this one, even
  // while its own load (or if it fails): clear them first (#51).
  shown = null;
  evidenceOrder.next();
  const panel = document.getElementById("evidence");
  if (panel) panel.innerHTML = "";
  if (!node) {
    // The neighbour left the graph (a type filter): it is no longer selected.
    picked = null;
    share();
    return undefined;
  }
  picked = id;
  share();
  const links = renderPickPanel(node);
  if (!links.length) return undefined;
  const chosen =
    (initialEdgeId &&
      links.find(function (e) {
        return e.id === initialEdgeId;
      })) ||
    links[0];
  return evidence(chosen.id, chosen.id === initialEdgeId ? initialOffset || 0 : 0);
}
/** @param {ToolData} d */
function chips(d) {
  const counts = d.neighbour_types || {};
  let total = 0;
  const live = GROUPS.map(function (g) {
    const n =g.types.reduce(function (s, t) {
      return s + (counts[t] || 0);
    }, 0);
    total += n;
    return { g: g, n: n };
  }).filter(function (x) {
    return x.n > 0;
  });
  if (!live.length) return "";
  const on = (d.types || []).join(",");
  return (
    '<div class="chips" role="group" aria-label="Neighbour types">' +
    '<button data-types="" aria-pressed="' +
    (on ? "false" : "true") +
    '">All · ' +
    total +
    "</button>" +
    live
      .map(function (x) {
        return (
          '<button data-types="' +
          x.g.types.join(",") +
          '" aria-pressed="' +
          (on === x.g.types.join(",") ? "true" : "false") +
          '">' +
          esc(x.g.label) +
          " · " +
          x.n +
          "</button>"
        );
      })
      .join("") +
    "</div>"
  );
}
/**
 * @param {ToolData} d
 * @param {ToolData} seed
 */
function diagram(d, seed) {
  // A neighbour's weight is its strongest link; solid if any link is explicit.
  const weight = new Map();
  d.edges.forEach(function (e) {
    const id = other(e),
      w = weight.get(id) || { count: 0, explicit: false };
    w.count = Math.max(w.count, e.count);
    w.explicit = w.explicit || e.kind === "explicit";
    weight.set(id, w);
  });
  const ranked = d.nodes
    .filter(function (n) {
      return n.id !== seed.id && weight.has(n.id);
    })
    .map(function (n) {
      return { node: n, w: weight.get(n.id), group: groupOf(n.type) };
    })
    .sort(function (a, b) {
      return b.w.count - a.w.count;
    });
  // Share the ring so no one type crowds out the rest.
  const present = new Set(
    ranked.map(function (r) {
      return r.group.key;
    }),
  ).size;
  const cap = present <= 1 ? TOTAL : Math.max(3, Math.ceil(TOTAL / present));
  /** @type {Record<string, number>} */
  const per = {};
  /** @type {typeof ranked} */
  const shown = [];
  ranked.forEach(function (r) {
    if (shown.length >= TOTAL || (per[r.group.key] || 0) >= cap) return;
    per[r.group.key] = (per[r.group.key] || 0) + 1;
    shown.push(r);
  });
  const sectors = GROUPS.map(function (g) {
    return {
      heading: g.heading,
      rows: shown
        .filter(function (r) {
          return r.group === g;
        })
        .map(function (r) {
          return { name: r.node.label, count: r.w.count, derived: !r.w.explicit, node: r.node };
        }),
    };
  }).filter(function (s) {
    return s.rows.length;
  });
  const svg = hubSvg({
    label: "One-hop relationships for " + seed.label + ". Arrow keys move between neighbours.",
    role: "group",
    name: seed.label,
    type: seed.type.replaceAll("_", " "),
    sectors: sectors,
    wrap: function (spoke, row, i) {
      const n = row.node,
        records = row.count + (row.count === 1 ? " record" : " records");
      return `<g class="node-link${n.id === picked ? " picked" : ""}" ${markAttributes(i)} data-pick="${esc(n.id)}" aria-label="${esc(n.label)}, ${esc(n.type)}, ${records}"><title>${esc(n.label)}: ${row.count}</title>${spoke}</g>`;
    },
  });
  return { svg: svg.replace("<svg ", "<svg data-roving "), shown: shown.length, of: ranked.length };
}
/**
 * get_entity_graph with edge_id, called by the model: one link's records and no
 * nodes. Shown in the evidence panel when its graph is on screen, else alone.
 * The edge id is not in the result: "Next records" reads it from the call's
 * arguments, and is left out when the host gave none.
 * @param {ToolData} d
 */
function renderEvidence(d) {
  evidenceOrder.next(); // a page from the host supersedes one still loading
  const heading = "Evidence · " + d.total_matches + " records";
  const edgeId = api.input().edge_id;
  const more = function (/** @type {number} */ next) {
    latestCall(evidenceOrder, "get_entity_graph", { seed: d.seed, edge_id: edgeId, snapshot_id: d.snapshot_id, offset: next }, renderEvidence);
  };
  let panel = document.getElementById("evidence");
  const beside = Boolean(active && active.seed === d.seed && panel);
  if (!beside) {
    const root = document.getElementById("root");
    root.onclick = root.onkeydown = null;
    root.innerHTML =
      "<h1>Records behind one link of " +
      esc(d.seed) +
      '</h1><section class="evidence" id="evidence"></section><p class="note">Open the entity graph of ' +
      esc(d.seed) +
      " to see all of its links.</p>";
    panel = document.getElementById("evidence");
  }
  evidenceList(panel, heading, d, evidenceItem, "more-evidence", more);
  const button = document.getElementById("more-evidence");
  if (button && typeof edgeId !== "string") button.remove();
  if (beside) {
    const matched =
      typeof edgeId === "string"
        ? active.edges.find(function (e) {
            return e.id === edgeId;
          })
        : undefined;
    if (matched) {
      const neighbour = other(matched);
      if (neighbour && neighbour !== picked) {
        picked = neighbour;
        const node = active.nodes.find(function (n) {
          return n.id === neighbour;
        });
        if (node) renderPickPanel(node);
      }
    }
    shown = { edge: matched, data: d };
    share();
  }
}
/** @param {ToolData} d */
function render(d) {
  if (!d.nodes) {
    if (Array.isArray(d.results)) renderEvidence(d);
    return;
  }
  // This result supersedes every graph, evidence or resolution request still loading.
  graphOrder.next();
  evidenceOrder.next();
  resolveOrder.next();
  // A result from the host starts its own instance: reload its saved seed, if any (#32).
  const saved = api.restoreState("graph");
  let apply = null;
  if (saved !== undefined) {
    restoring = null;
    picked = null;
  }
  if (saved && typeof saved.state.seed === "string") {
    const token = { snapshot: saved.snapshot, state: saved.state, applying: false };
    restoring = token;
    const types = Array.isArray(saved.state.types) ? saved.state.types : null;
    load(saved.state.seed, types).then(function () {
      if (restoring === token && !token.applying) restoring = null;
    });
  } else if (restoring) {
    apply = restoring;
    apply.applying = true;
  }
  if (!active || active.seed !== d.seed) picked = null;
  active = d;
  shown = null;
  filter = d.types && d.types.length ? d.types : null;
  const nodes = new Map(
      d.nodes.map(function (n) {
        return [n.id, n];
      }),
    ),
    seed = nodes.get(d.seed);
  const shownGroup = filter
    ? GROUPS.find(function (g) {
        return g.types.join(",") === filter.join(",");
      })
    : null;
  const view = d.edges.length ? diagram(d, seed) : null;
  const rows = d.edges
    .map(function (e) {
      const n =nodes.get(other(e));
      return (
        '<tr><td><button class="row-button" data-node="' +
        esc(n.id) +
        '">' +
        esc(n.label) +
        '</button><br><span class="note">' +
        esc(n.type) +
        "</span></td><td>" +
        esc(relationText(e)) +
        '</td><td><button data-edge="' +
        esc(e.id) +
        '">' +
        e.count +
        (e.count === 1 ? " record" : " records") +
        "</button></td></tr>"
      );
    })
    .join("");
  document.getElementById("root").innerHTML =
    "<h1>" +
    esc(seed.label) +
    '</h1><p class="sub">One-hop relationships · ' +
    d.edges.length +
    " of " +
    d.total_edges +
    " edges" +
    (d.truncated ? " · bounded view" : "") +
    (filter ? " · " + esc(shownGroup ? shownGroup.label : filter.join(", ")) + " only" : "") +
    "</p>" +
    '<form id="resolve" class="controls"><label>Find an entity<input name="query" maxlength="1000" required placeholder="Person, place, project or subject"></label><button>Find</button></form><div id="candidates"></div>' +
    chips(d) +
    selectionControls() +
    (view
      ? '<div class="hub graph">' +
        view.svg +
        '</div><p class="note">Showing ' +
        view.shown +
        " of " +
        view.of +
        " returned neighbours, grouped by type. Spoke length grows with the records behind each neighbour’s strongest link (square-root scale; the number is the count); solid spokes include a catalogue link, dashed spokes are co-occurrence only. Select a neighbour to read its records. All returned edges appear in the table.</p>"
      : '<p class="empty">' +
        (filter
          ? "No neighbours of this type are recorded for this entity."
          : "No relationships are recorded for this entity.") +
        "</p>") +
    '<section class="pick" id="pick" aria-live="polite"></section><section class="evidence" id="evidence" aria-live="polite"></section>' +
    '<div class="scroll"><table><caption>Relationships and source records</caption><thead><tr><th>Entity</th><th>Relationship</th><th>Evidence</th></tr></thead><tbody>' +
    rows +
    "</tbody></table></div>";
  centreHub();
  if (apply) {
    share();
    applyRestore(apply);
  } else if (picked) pick(picked);
  else share();
  const root = document.getElementById("root");
  root.onclick = function (event) {
    const types =event.target.closest("[data-types]"),
      at = event.target.closest("[data-pick]"),
      node = event.target.closest("[data-node]"),
      edge = event.target.closest("[data-edge]");
    if (types) load(active.seed, types.dataset.types ? types.dataset.types.split(",") : null);
    else if (edge) {
      const found = active.edges.find(function (e) {
        return e.id === edge.dataset.edge;
      });
      const neighbour = found && other(found);
      if (neighbour && neighbour !== picked) pick(neighbour, edge.dataset.edge, 0);
      else evidence(edge.dataset.edge);
    } else if (node) load(node.dataset.node, filter);
    else if (at) pick(at.dataset.pick);
  };
  root.onkeydown = function (event) {
    if ((event.key === "Enter" || event.key === " ") && event.target.matches("g[data-pick]")) {
      event.preventDefault();
      pick(event.target.dataset.pick);
    }
  };
  document.getElementById("resolve").onsubmit = async function (event) {
    event.preventDefault();
    const ticket = resolveOrder.next(),
      generation = currentGeneration();
    try {
      /** @type {ToolData} */
      const result = await api.callTool("resolve_entity", {
        query: new FormData(/** @type {HTMLFormElement} */ (event.target)).get("query"),
        limit: 20,
      });
      // A newer search, graph load or host result superseded this lookup.
      if (!resolveOrder.isLatest(ticket) || generation !== currentGeneration()) return;
      document.getElementById("candidates").innerHTML = result.results.length
        ? "<p>" +
          result.total_matches +
          " candidates" +
          (result.has_more ? " · refine the name to narrow this list" : "") +
          "</p><ul>" +
          result.results
            .map(function (n) {
              return (
                '<li><button class="row-button" data-node="' +
                esc(n.id) +
                '">' +
                esc(n.label) +
                "</button> · " +
                esc(n.type) +
                (n.matched_variant ? " · also recorded as " + esc(n.matched_variant) : "") +
                " · " +
                esc(n.id) +
                "</li>"
              );
            })
            .join("") +
          "</ul>"
        : '<p class="empty">No matching entity. Try a broader name.</p>';
    } catch (_) {}
  };
}

export { render };
