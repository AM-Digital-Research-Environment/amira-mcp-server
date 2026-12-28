// The map view's script (src/ui/map.ts names it). Plain browser JavaScript, run
// inside a function scope that returns `render` (src/ui/page.ts viewsScript),
// beside the shared helpers of ./_shared.js. Type-checked with
// tsconfig.views.json and linted by Biome. The trailing `export { render }`
// makes the file a module for those checks; the page assembler drops it.
const api = window.amiraApp,
  esc = api.esc;
/** The result on screen. @type {ToolData} */
let active;
/** The opened place and the page of its records. @type {{ name: string, id: string | undefined, data: ToolData } | null} */
let picked = null;
/** The map's loads, and a place's records: each answers only its latest request (#51). */
const mapOrder = requestOrder(),
  recordsOrder = requestOrder();
/**
 * Saved state being restored (#32): its filters are loaded again, and the
 * render of that load reopens the place. Nothing is saved meanwhile.
 * @type {{ snapshot: string | null, state: ToolData, applying: boolean } | null}
 */
let restoring = null;
/** Active drag teardown, cleaned up before re-rendering. @type {(() => void) | null} */
let stopDrag = null;
/** Save what reconstructs this view: filters, page, and the opened place with its page of records (#32). */
function save() {
  if (restoring) return;
  api.saveState("map", {
    filters: active.filters || {},
    offset: active.offset || 0,
    place: picked ? { name: picked.name, id: picked.id || null, offset: picked.data.offset || 0 } : null,
  });
}
/**
 * Reopen a saved place once its map has loaded, on the snapshot it was saved
 * on only: elsewhere its records may have moved, so the map stays as loaded.
 * Keeps `restoring` active until the follow-up load commits, so an aborted or
 * failed load never overwrites the saved place with `place: null`.
 * @param {{ snapshot: string | null, state: ToolData }} saved
 */
function applyRestore(saved) {
  const place = saved.state.place;
  if (!place || typeof place.name !== "string") {
    restoring = null;
    save();
    return;
  }
  if (!saved.snapshot || saved.snapshot !== api.snapshot()) {
    restoring = null;
    save();
    api.status("The collection has been updated since this view was saved, so the selected place was closed.");
    return;
  }
  records(place.name, Math.max(0, Number(place.offset) || 0), place.id == null ? undefined : String(place.id)).then(
    function () {
      if (restoring === saved) restoring = null;
    },
  );
}
// Countries are the hierarchy roots in the map's current scope, by name.
/** @param {ToolData | undefined} scope */
function countryKey(scope) {
  return "countries:" + JSON.stringify(scope || {});
}
/** @param {ToolData | undefined} scope */
function countries(scope) {
  return pickerLoad(
    countryKey(scope),
    "list_locations",
    Object.assign({ limit: 300 }, scope ? { filters: scope } : {}),
    function (r) {
      return r.coordinate_scope === "hierarchy_root"
        ? { value: r.name, label: r.name + " (" + r.item_count + ")" }
        : null;
    },
    function (a, b) {
      return a.value.localeCompare(b.value);
    },
  );
}
/**
 * @param {string} name
 * @param {number} offset
 * @param {string} [id]
 */
function records(name, offset, id) {
  const args = Object.assign(
    {},
    (active.filters || {}).filters || {},
    { limit: 20, offset: offset || 0 },
    id ? { location_id: Number(id) } : { location: name },
  );
  return latestCall(recordsOrder, "search_research_items", args, function (data) {
    evidenceList(
      document.getElementById("map-evidence"),
      esc(name) + " · " + data.total_matches + " matching records",
      data,
      citationLink,
      "more-records",
      function (next) {
        records(name, next, id);
      },
    );
    picked = { name: name, id: id, data: data };
    restoring = null;
    // Mark the opened place on the map too, so a capture of the view shows it (#31).
    document.querySelectorAll("circle.place").forEach(function (c) {
      c.classList.toggle("picked", id ? c.dataset.placeId === String(id) : c.dataset.place === name);
    });
    share();
  });
}
// What the model is told: the map's filters and, once the reader opens a
// place, that place and the page of its research items in view. Names and
// titles are data; selectionContext.ts bounds and labels them.
function share() {
  save();
  askLabel(!!picked);
  const f = active.filters || {},
    rows = active.results || [];
  const place =
    picked &&
    (rows.find(function (r) {
      return picked.id && String(r.omeka_id) === String(picked.id);
    }) || { name: picked.name });
  api.shareSelection({
    view: "map",
    summary: picked
      ? "One place is selected (the focus entry). Research items there: " +
        picked.data.total_matches +
        "; listed: " +
        picked.data.results.length +
        "."
      : "No place selected. Places matching the map filters: " + active.total_matches + ".",
    filters: Object.assign({}, f.filters || {}, { country: f.country }),
    counts: Object.assign(
      { places: active.total_matches, places_listed: rows.length },
      picked
        ? {
            matching_items: picked.data.total_matches,
            items_offset: picked.data.offset,
          }
        : {},
    ),
    focus: place
      ? [
          {
            title: place.name,
            id: place.omeka_id,
            type: place.coordinate_scope === "hierarchy_root" ? "hierarchy root" : "place",
            count: place.item_count,
            amira_url: place.amira_url,
            admin_url: place.admin_url,
            visibility: place.visibility,
          },
        ]
      : [],
    records: picked
      ? picked.data.results.map(function (r) {
          return {
            title: r.title,
            id: r.id,
            year: r.date,
            amira_url: r.amira_url,
            admin_url: r.admin_url,
            visibility: r.visibility,
          };
        })
      : [],
    records_label: "research items at the selected place",
  });
}
// --- the visible part of the world -------------------------------------------------
// Positions are outline units: 720 × 360 for the whole world, two per degree.
// The page draws in pixels: `scale` pixels per unit around the centre (cx, cy),
// so markers and their outlines keep their size at every zoom.
const AFRICA = { x0: 320, x1: 472, y0: 102, y1: 252 }; // 20°W–56°E, 39°N–36°S
const MAX_SCALE = 12;
/** @typedef {{ x: number, y: number, r: number, visible: Element, hit: Element }} Marker */
/** @param {ToolData} r a place with coordinates */
const unitX = (r) => (r.longitude + 180) * 2;
/** @param {ToolData} r a place with coordinates */
const unitY = (r) => (90 - r.latitude) * 2;
/** @param {number} v @param {number} lo @param {number} hi */
const clamp = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
/**
 * The smallest box around the mapped places, with a margin.
 * @param {ToolData[]} mapped
 */
function placesBox(mapped) {
  const xs = mapped.map(unitX),
    ys = mapped.map(unitY);
  return { x0: Math.min(...xs) - 8, x1: Math.max(...xs) + 8, y0: Math.min(...ys) - 8, y1: Math.max(...ys) + 8 };
}
/** @param {ToolData} r a place with coordinates */
const inAfrica = (r) => unitX(r) > AFRICA.x0 && unitX(r) < AFRICA.x1 && unitY(r) > AFRICA.y0 && unitY(r) < AFRICA.y1;

/**
 * Draw the map of `mapped` in its holder, and wire its zoom buttons, dragging
 * and keyboard. It opens on Africa when most of the listed places lie there
 * (the buttons say how many), else on all of them.
 * @param {ToolData[]} mapped
 */
function drawMap(mapped) {
  const holder = /** @type {HTMLElement} */ (document.querySelector(".map")),
    svg = holder.querySelector("svg"),
    land = svg.querySelector(".land"),
    circles = svg.querySelectorAll("circle.place"),
    hits = svg.querySelectorAll("circle.place-hit");
  /** @type {Marker[]} */
  const markers = mapped.map((r, i) => ({ x: unitX(r), y: unitY(r), r: Number(circles[i].getAttribute("r")), visible: circles[i], hit: hits[i] }));
  const african = mapped.filter(inAfrica).length;
  /** @type {"africa" | "all" | null} the region on screen, or null once zoomed or moved */
  let region = african > mapped.length / 2 && african < mapped.length ? "africa" : "all";
  let W = 720,
    H = 360,
    scale = 1,
    cx = 360,
    cy = 180;

  const paint = function () {
    // Never past the edges of the world.
    scale = clamp(scale, Math.max(W / 720, H / 360), MAX_SCALE);
    cx = clamp(cx, W / scale / 2, 720 - W / scale / 2);
    cy = clamp(cy, H / scale / 2, 360 - H / scale / 2);
    const dx = W / 2 - cx * scale,
      dy = H / 2 - cy * scale;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    land.setAttribute("transform", `matrix(${scale} 0 0 ${scale} ${dx} ${dy})`);
    for (const m of markers)
      for (const circle of [m.visible, m.hit]) {
        circle.setAttribute("cx", (m.x * scale + dx).toFixed(1));
        circle.setAttribute("cy", (m.y * scale + dy).toFixed(1));
      }
    document.querySelectorAll("[data-region]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.region === region));
    });
  };
  const fit = function () {
    if (!markers.length) return paint();
    const box = region === "africa" ? AFRICA : placesBox(mapped);
    scale = Math.min(W / (box.x1 - box.x0), H / (box.y1 - box.y0));
    cx = (box.x0 + box.x1) / 2;
    cy = (box.y0 + box.y1) / 2;
    paint();
  };
  fitChart(holder, 720, function (width) {
    W = width;
    H = Math.round(Math.max(width / 2, 280));
    if (region) fit();
    else paint();
  });

  const tools = document.querySelector(".map-tools");
  if (tools)
    tools.addEventListener("click", function (event) {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.dataset.region) {
        region = button.dataset.region;
        fit();
      } else {
        // Zoom around the opened place, else around the middle of the view.
        const open = markers.find((m) => m.visible.classList.contains("picked"));
        if (open) {
          cx = open.x;
          cy = open.y;
        }
        region = null;
        scale *= Number(button.dataset.zoom);
        paint();
      }
    });
  // A place reached by keyboard or from the table comes into view.
  holder.addEventListener("focusin", function (event) {
    const m = markers.find((m) => m.visible === event.target);
    if (!m) return;
    if (Math.abs(m.x - cx) * scale < W / 2 - 12 && Math.abs(m.y - cy) * scale < H / 2 - 12) return;
    region = null;
    cx = m.x;
    cy = m.y;
    paint();
  });
  // Drag to move. The click that ends a drag opens no place.
  /** @type {{ id: number, x: number, y: number, cx: number, cy: number, moved: boolean } | null} */
  let drag = null;
  let dragged = false;
  const finishDrag = function () {
    dragged = Boolean(drag && drag.moved);
    drag = null;
    holder.classList.remove("dragging");
    window.removeEventListener("pointerup", onEnd);
    window.removeEventListener("pointercancel", onEnd);
    if (stopDrag === finishDrag) stopDrag = null;
    setTimeout(function () {
      dragged = false;
    });
  };
  /** @param {PointerEvent} event */
  const onEnd = function (event) {
    if (!drag || event.pointerId !== drag.id) return;
    finishDrag();
  };
  holder.addEventListener("pointerdown", function (event) {
    if (event.button !== 0) return;
    if (drag) finishDrag();
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, cx: cx, cy: cy, moved: false };
    stopDrag = finishDrag;
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  });
  holder.addEventListener("pointermove", function (event) {
    if (!drag || event.pointerId !== drag.id) return;
    if ((event.buttons & 1) === 0) {
      finishDrag();
      return;
    }
    const dx = event.clientX - drag.x,
      dy = event.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      try {
        holder.setPointerCapture(event.pointerId);
      } catch (_) {
        finishDrag();
        return;
      }
      holder.classList.add("dragging");
    }
    region = null;
    cx = drag.cx - dx / scale;
    cy = drag.cy - dy / scale;
    paint();
  });
  holder.addEventListener(
    "click",
    function (event) {
      if (dragged) event.stopPropagation();
    },
    true,
  );
}
/**
 * The map's buttons: the regions with their number of places, and zoom.
 * @param {ToolData[]} mapped
 */
function mapTools(mapped) {
  const african = mapped.filter(inAfrica).length;
  return `<div class="map-tools" role="group" aria-label="Map area">${
    african && african < mapped.length ? `<button type="button" data-region="africa">Africa · ${african}</button>` : ""
  }<button type="button" data-region="all">All places · ${mapped.length}</button><button type="button" data-zoom="1.6" aria-label="Zoom in">+</button><button type="button" data-zoom="0.625" aria-label="Zoom out">−</button></div>`;
}
/** @param {ToolData} d */
function render(d) {
  if (stopDrag) stopDrag();
  // This result supersedes every map or records request still loading.
  mapOrder.next();
  recordsOrder.next();
  // A result from the host starts its own instance: reload its saved filters, if any (#32).
  const saved = api.restoreState("map");
  let apply = null;
  if (saved !== undefined) restoring = null;
  if (saved) {
    const token = { snapshot: saved.snapshot, state: saved.state, applying: false };
    restoring = token;
    const again = saved.state.filters && typeof saved.state.filters === "object" ? saved.state.filters : {};
    latestCall(mapOrder, "list_locations", Object.assign({}, again, { offset: Math.max(0, Number(saved.state.offset) || 0), limit: 100 }), render)
      .then(function () {
        if (restoring === token && !token.applying) restoring = null;
      });
  } else if (restoring) {
    apply = restoring;
    apply.applying = true;
  }
  active = d;
  picked = null;
  const rows = d.results || [],
    mapped = rows.filter(function (r) {
      return (
        Number.isFinite(r.latitude) &&
        Number.isFinite(r.longitude) &&
        Math.abs(r.latitude) <= 90 &&
        Math.abs(r.longitude) <= 180
      );
    });
  // Larger, unseen targets lie under all the markers: a tap beside a small
  // marker opens it, and a marker is never covered by a neighbour's target.
  // drawMap sets the positions.
  /** @param {ToolData} r */
  const target = (r) => `data-place-id="${esc(r.omeka_id || "")}" data-place="${esc(r.name)}"`;
  const svg =
    '<svg viewBox="0 0 720 360" role="group" data-roving aria-label="Research locations on a map. Arrow keys move between places."><path class="land" d="__OUTLINE__"/>' +
    mapped.map((r) => `<circle class="place-hit" ${target(r)} r="12"/>`).join("") +
    mapped
      .map(
        (r, i) =>
          `<circle ${markAttributes(i)} class="place${r.coordinate_scope === "hierarchy_root" ? " root" : ""}" ${target(r)}` +
          ` aria-label="Browse ${esc(r.name)}, ${r.item_count} items" r="${clamp(Math.sqrt(r.item_count) / 3, 4, 12).toFixed(1)}">` +
          `<title>${esc(r.name)}: ${r.item_count} items</title></circle>`,
      )
      .join("") +
    "</svg>";
  const scope = (d.filters || {}).filters,
    country = {
      name: "country",
      kind: "select",
      any: "All countries",
      placeholder: "All countries",
      current: (d.filters || {}).country,
    },
    countryList = pickerNow(countryKey(scope));
  const filterForm =
    '<form id="map-filter" class="controls"><label>Country' +
    pickerField(country, countryList) +
    "</label><button>Filter places</button></form>" +
    selectionControls();
  if (!rows.length) {
    // Empty state: say so and keep the filter, rather than an empty map and "Places 1–0 of 0".
    document.getElementById("root").innerHTML =
      "<h1>Research places</h1>" +
      filterForm +
      '<p class="empty">No research places match these filters. Clear the country filter or broaden the search.</p>';
  } else
    document.getElementById("root").innerHTML =
      '<h1>Research places</h1><p class="sub">' +
      mapped.length +
      " of " +
      rows.length +
      " returned places have coordinates · " +
      (d.items_without_place || 0) +
      (d.items_without_place === 1 ? " matching item has no place</p>" : " matching items have no place</p>") +
      filterForm +
      mapTools(mapped) +
      '<div class="map">' +
      svg +
      "</div>" +
      '<p class="note">Hollow markers show hierarchy roots, which may represent whole countries. Coordinates are catalogue locations, not inferred item positions. Counts include descendants and overlap. Drag the map to move it. Made with Natural Earth.</p>' +
      "<table><caption>All returned places, including missing coordinates</caption><thead><tr><th>Place</th><th>Within</th><th>Items</th><th>Coordinates</th></tr></thead><tbody>" +
      rows
        .map(function (r) {
          return (
            '<tr><td><button class="name-button" data-place-id="' +
            (r.omeka_id || "") +
            '" data-place="' +
            esc(r.name) +
            '">' +
            esc(r.name) +
            "</button></td><td>" +
            esc(r.country || "Hierarchy root") +
            "</td><td>" +
            r.item_count +
            "</td><td>" +
            (Number.isFinite(r.latitude) && Number.isFinite(r.longitude)
              ? r.latitude.toFixed(2) + ", " + r.longitude.toFixed(2)
              : "Not recorded") +
            "</td></tr>"
          );
        })
        .join("") +
      "</tbody></table>" +
      '<p class="note">Places ' +
      (d.offset + 1) +
      "–" +
      (d.offset + rows.length) +
      " of " +
      d.total_matches +
      "</p>" +
      (d.has_more ? '<button id="more-places">Next places</button>' : "") +
      '<section id="map-evidence" class="evidence" aria-live="polite"></section>';
  if (rows.length) drawMap(mapped);
  pickerMount(country, countries(scope), countryList);
  share();
  if (apply) applyRestore(apply);
  document.getElementById("root").onclick = function (event) {
    const place = event.target.closest("[data-place]");
    if (place) records(place.dataset.place, 0, place.dataset.placeId);
  };
  document.getElementById("root").onkeydown = function (event) {
    if ((event.key === "Enter" || event.key === " ") && event.target.matches("circle[data-place]")) {
      event.preventDefault();
      records(event.target.dataset.place, 0, event.target.dataset.placeId);
    }
  };
  document.getElementById("map-filter").onsubmit = function (event) {
    event.preventDefault();
    latestCall(
      mapOrder,
      "list_locations",
      {
        country: new FormData(/** @type {HTMLFormElement} */ (event.target)).get("country") || undefined,
        filters: (d.filters || {}).filters,
        limit: 100,
      },
      render,
    );
  };
  const next = document.getElementById("more-places");
  if (next)
    next.onclick = function () {
      latestCall(mapOrder, "list_locations", Object.assign({}, d.filters || {}, { offset: d.next_offset, limit: 100 }), render);
    };
}

export { render };
