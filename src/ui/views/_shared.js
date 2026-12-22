// The helpers several views share, defined once at the top of the views
// script, before the views (src/ui/page.ts viewsScript). Plain browser
// JavaScript and a classic script, not a module: its top-level functions are
// the globals the views call, and tsconfig.views.json checks both sides
// against each other. Linted by Biome, which reads every .js file as a module
// and so cannot see the views' calls.
// biome-ignore-all lint/correctness/noUnusedVariables: the views call these globals

// --- filter pickers ------------------------------------------------------------
// Dropdowns and suggestion lists whose options the app fetches itself through
// allowlisted tools, so the lists never enter the model's context. Until a list
// arrives, or when the host refuses the call, a field is the plain text input it
// replaces, so typing a value always works.
//
// A field is a PickerSpec: kind "select" becomes a dropdown (with `any` as its
// empty choice) once its list loads; kind "suggest" stays a text field with a
// datalist. An option is a PickerOption; `current` matches value or alt,
// ignoring case, and a current value the list lacks is kept as its own option.

/** @type {Record<string, Promise<PickerOption[] | null> | PickerOption[] | null>} */
const pickerLists = {};
/**
 * Every page of a list tool, fetched once per key. Resolves null if the call fails.
 * @param {string} key
 * @param {string} tool
 * @param {Record<string, unknown>} args
 * @param {(row: ToolData) => PickerOption | null} pick
 * @param {(a: PickerOption, b: PickerOption) => number} [order]
 * @returns {Promise<PickerOption[] | null>}
 */
function pickerLoad(key, tool, args, pick, order) {
  if (!(key in pickerLists))
    pickerLists[key] = (async function () {
      /** @type {PickerOption[]} */
      const out = [];
      let offset = 0,
        pages = 0;
      /** @type {ToolData} */
      let d;
      do {
        d = await window.amiraApp.callTool(tool, Object.assign({}, args, { offset: offset }), { quiet: true });
        (d.results || []).forEach(function (r) {
          const o = pick(r);
          if (o) out.push(o);
        });
        offset = d.next_offset;
      } while (d.has_more && offset != null && ++pages < 10);
      return order ? out.sort(order) : out;
    })().then(
      function (list) {
        pickerLists[key] = list;
        return list;
      },
      /** @returns {null} */
      function () {
        pickerLists[key] = null;
        return null;
      },
    );
  return Promise.resolve(pickerLists[key]);
}
/**
 * A loaded list, or null while it is pending or after it failed.
 * @param {string} key
 * @returns {PickerOption[] | null}
 */
function pickerNow(key) {
  return Array.isArray(pickerLists[key]) ? pickerLists[key] : null;
}
/**
 * @param {PickerOption[]} list
 * @param {(o: PickerOption) => boolean} [hit]
 */
function pickerOptions(list, hit) {
  const esc = window.amiraApp.esc;
  return list
    .map(function (o) {
      return (
        '<option value="' +
        esc(o.value) +
        '"' +
        (hit && hit(o) ? " selected" : "") +
        ">" +
        esc(o.label || o.value) +
        "</option>"
      );
    })
    .join("");
}
/**
 * A picker's markup.
 * @param {PickerSpec} p
 * @param {PickerOption[] | null} list
 * @returns {string}
 */
function pickerField(p, list) {
  const esc = window.amiraApp.esc,
    cur = p.current == null ? "" : String(p.current),
    low = cur.toLowerCase();
  if (p.kind === "select" && list) {
    /** @param {PickerOption} o */
    const hit = function (o) {
      return !!low && (o.value.toLowerCase() === low || (o.alt || "").toLowerCase() === low);
    };
    return (
      '<select name="' +
      p.name +
      '"><option value="">' +
      esc(p.any) +
      "</option>" +
      (cur && !list.some(hit) ? '<option value="' + esc(cur) + '" selected>' + esc(cur) + "</option>" : "") +
      pickerOptions(list, hit) +
      "</select>"
    );
  }
  const suggest = p.kind === "suggest";
  return (
    '<input name="' +
    p.name +
    '" maxlength="' +
    (p.maxlength || 1000) +
    '" value="' +
    esc(cur) +
    '"' +
    (p.placeholder ? ' placeholder="' + esc(p.placeholder) + '"' : "") +
    (suggest ? ' list="' + p.name + '-options" autocomplete="off"' : "") +
    ">" +
    (suggest ? '<datalist id="' + p.name + '-options">' + pickerOptions(list || []) + "</datalist>" : "")
  );
}
/** Choose the option marked selected explicitly: happy-dom, the DOM the renderer
 * tests run in, misreads a parsed selected attribute. A no-op in browsers.
 * @param {Element | null} el */
function pickerSettle(el) {
  const marked = el && el.tagName === "SELECT" && el.querySelector("option[selected]");
  if (marked) el.value = marked.value;
  return el;
}
/** Upgrade a field rendered from list shown (null while pending) once load
 * resolves. A field the page has since re-rendered, or a dropdown the reader is
 * using, is left alone.
 * @param {PickerSpec} p
 * @param {Promise<PickerOption[] | null>} load
 * @param {PickerOption[] | null} [shown] */
function pickerMount(p, load, shown) {
  const el = pickerSettle(document.querySelector('[name="' + p.name + '"]'));
  load.then(function (list) {
    if (!list || list === shown || !el || !el.isConnected) return;
    if (p.kind === "suggest") {
      const options = document.getElementById(p.name + "-options");
      if (options) options.innerHTML = pickerOptions(list);
      return;
    }
    if (el === document.activeElement) return;
    const holder = document.createElement("div");
    holder.innerHTML = pickerField(Object.assign({}, p, { current: el.value }), list);
    const next = /** @type {Element} */ (holder.firstChild);
    el.replaceWith(next);
    pickerSettle(next);
  });
}

// --- ranked bars -----------------------------------------------------------------
/**
 * A horizontal ranked-bar chart from `[label, value]` rows. HTML, not SVG: the
 * bars stretch with the panel while the text keeps its size (a scaled SVG drew
 * it at 6 px in a narrow panel). Single series, so the fill carries no
 * identity; the value is direct-labelled at the end of each bar. The same
 * numbers follow in a table, so the chart is one image to a screen reader.
 * @param {any[]} rows
 * @param {string} label
 * @returns {string}
 */
function barChart(rows, label) {
  const esc = window.amiraApp.esc;
  if (!rows.length) return '<p class="empty">No data.</p>';
  const max = rows.reduce((m, r) => Math.max(m, r[1]), 0) || 1;
  return `<div class="bars" role="img" aria-label="${esc(label)}">${rows
    .map(
      (r) =>
        `<div class="bar-row" title="${esc(r[0])}: ${r[1]}"><span class="bar-label">${esc(r[0])}</span><span class="bar-track">` +
        `<span class="bar-fill" style="width:${Math.max(0.5, (r[1] / max) * 100).toFixed(1)}%"></span><span class="bar-value">${r[1]}</span></span></div>`,
    )
    .join("")}</div>`;
}

// --- charts drawn at their real size ----------------------------------------------
/**
 * Draw a chart at its holder's width and again when that width changes, so one
 * SVG unit is one pixel and text keeps its size. `fallback` is the width used
 * where the page has no layout (the tests' DOM).
 * @param {HTMLElement} holder
 * @param {number} fallback
 * @param {(width: number) => void} draw
 */
function fitChart(holder, fallback, draw) {
  let drawn = 0;
  const paint = function () {
    const width = Math.round(holder.clientWidth) || fallback;
    if (width === drawn) return;
    drawn = width;
    // A redraw replaces the marks: hand the focus to the same mark's new copy.
    const marks = () => /** @type {Element[]} */ (Array.from(holder.querySelectorAll("[data-mark]")));
    const at = marks().indexOf(/** @type {Element} */ (document.activeElement));
    draw(width);
    if (at >= 0 && marks()[at]) marks()[at].focus();
  };
  paint();
  if (typeof ResizeObserver !== "function") return;
  const observer = new ResizeObserver(function () {
    if (holder.isConnected) paint();
    else observer.disconnect();
  });
  observer.observe(holder);
}

// --- one tab stop per chart ---------------------------------------------------------
// The marks of a chart (`data-mark`) inside a `data-roving` group share one tab
// stop: Tab enters the chart, arrow keys, Home and End move between its marks,
// and Tab leaves it. A map of 100 places used to be 100 tab stops. A view marks
// up its first mark with tabindex 0 and the others with -1.

/** @param {number} i a mark's position in its chart */
function markAttributes(i) {
  return `role="button" data-mark tabindex="${i ? -1 : 0}"`;
}
/** @param {Element} mark */
function rovingMarks(mark) {
  return /** @type {Element[]} */ (Array.from(mark.closest("[data-roving]").querySelectorAll("[data-mark]")));
}
document.addEventListener("focusin", function (event) {
  const mark = event.target?.closest?.("[data-roving] [data-mark]");
  if (mark) for (const m of rovingMarks(mark)) m.setAttribute("tabindex", m === mark ? "0" : "-1");
});
document.addEventListener("keydown", function (event) {
  const mark = event.target?.closest?.("[data-roving] [data-mark]");
  if (!mark || event.altKey || event.ctrlKey || event.metaKey) return;
  const marks = rovingMarks(mark),
    at = marks.indexOf(mark),
    /** @type {Record<string, number>} */
    to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: marks.length - 1 },
    next = marks[(to[event.key] + marks.length) % marks.length];
  if (!next) return;
  event.preventDefault();
  next.focus();
});

// --- the radial hub -----------------------------------------------------------------
// The diagram of the related and graph views: a seed at the centre, one labelled
// angular sector per type, one spoke per neighbour. The label ring plus the
// longest label must fit inside the viewBox, which clips; HUB.LABEL_CHARS and
// the " · n" suffix set that width. Labels sit on a common ring: at the spokes'
// ends, two neighbours of similar count collided.
const HUB = { W: 700, C: 350, R_SEED: 46, R0: 58, LEN_MAX: 100, R_LABEL: 176, LABEL_CHARS: 24 };
/**
 * @param {string} s
 * @param {number} n
 * @returns {string}
 */
function clipText(s, n) {
  s = String(s);
  return s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`;
}
/**
 * The point at `angle` degrees (0 = twelve o'clock, clockwise) and radius `r`.
 * @param {number} angle
 * @param {number} r
 */
function hubPoint(angle, r) {
  const a = ((angle - 90) * Math.PI) / 180;
  return [HUB.C + r * Math.cos(a), HUB.C + r * Math.sin(a)].map((v) => v.toFixed(1));
}
/**
 * @param {string} cls
 * @param {number} angle
 * @param {number} r1
 * @param {number} r2
 * @param {string} [title] markup
 */
function hubLine(cls, angle, r1, r2, title) {
  const [x1, y1] = hubPoint(angle, r1),
    [x2, y2] = hubPoint(angle, r2);
  return `<line class="${cls}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${title ? `<title>${title}</title>` : ""}</line>`;
}
/**
 * Text along a spoke, turned so it never reads upside down.
 * @param {string} cls
 * @param {number} angle
 * @param {number} r
 * @param {string} body markup
 */
function hubText(cls, angle, r, body) {
  const [x, y] = hubPoint(angle, r),
    right = angle <= 180;
  return (
    `<text class="${cls}" transform="translate(${x},${y}) rotate(${(right ? angle - 90 : angle + 90).toFixed(1)})"` +
    ` text-anchor="${right ? "start" : "end"}" dominant-baseline="middle">${body}</text>`
  );
}
/**
 * The seed's disc with its name, wrapped on the raw text and escaped per line
 * (escaping first measured "&amp;" as five characters), and its type.
 * @param {string} name
 * @param {string} type
 */
function hubSeed(name, type) {
  const esc = window.amiraApp.esc,
    PER_LINE = 14;
  /** @type {string[]} */
  let lines = [];
  for (const word of clipText(name, 40).split(" ")) {
    const joined = `${lines[lines.length - 1] || ""} ${word}`.trim();
    if (lines.length && joined.length <= PER_LINE) lines[lines.length - 1] = joined;
    else if (word) lines.push(clipText(word, PER_LINE + 1));
  }
  lines = lines.slice(0, 3);
  const y = HUB.C - (lines.length - 1) * 6 - 5;
  return (
    `<circle class="seed" cx="${HUB.C}" cy="${HUB.C}" r="${HUB.R_SEED}"/>` +
    lines.map((ln, i) => `<text class="seedlab" x="${HUB.C}" y="${y + i * 12}" text-anchor="middle">${esc(ln)}</text>`).join("") +
    `<text class="seedsub" x="${HUB.C}" y="${y + lines.length * 12 + 2}" text-anchor="middle">${esc(type)}</text>`
  );
}
/**
 * @typedef {{ name: string, count: number, derived?: boolean, title?: string }} HubRow
 * @param {{ label: string, role: string, name: string, type: string, sectors: { heading: string, rows: HubRow[] }[],
 *   wrap?: (spoke: string, row: any, index: number) => string }} hub
 *   `label` names the figure; `title` is a spoke's own tooltip (text); `wrap` encloses a spoke's markup.
 * @returns {string}
 */
function hubSvg(hub) {
  const esc = window.amiraApp.esc,
    rows = hub.sectors.flatMap((s) => s.rows),
    max = rows.reduce((m, r) => Math.max(m, r.count), 0) || 1;
  // One empty slot per sector holds its heading, so a heading never shares a
  // radius with a spoke.
  const step = 360 / (rows.length + hub.sectors.length || 1);
  let slot = 0,
    index = 0;
  const out = [];
  for (const sector of hub.sectors) {
    out.push(hubText("sector", (slot++ + 0.5) * step, HUB.R_SEED + 8, esc(sector.heading)));
    for (const row of sector.rows) {
      const angle = (slot++ + 0.5) * step,
        // Square-root length: one strong neighbour would otherwise shrink
        // every other spoke to a dot.
        end = HUB.R0 + Math.max(8, Math.sqrt(row.count / max) * HUB.LEN_MAX);
      const spoke =
        hubLine(`spoke${row.derived ? " derived" : ""}`, angle, HUB.R0, end, row.title && esc(row.title)) +
        (HUB.R_LABEL - 4 > end + 3 ? hubLine("leader", angle, end + 3, HUB.R_LABEL - 4) : "") +
        hubText("label", angle, HUB.R_LABEL, `${esc(clipText(row.name, HUB.LABEL_CHARS))} · ${row.count}`);
      out.push(hub.wrap ? hub.wrap(hubLine("hit", angle, HUB.R0, HUB.R_LABEL) + spoke, row, index++) : spoke);
    }
  }
  return `<svg viewBox="0 0 ${HUB.W} ${HUB.W}" role="${hub.role}" aria-label="${esc(hub.label)}">${out.join("")}${hubSeed(hub.name, hub.type)}</svg>`;
}
/** In a panel narrower than the hub, which then scrolls, start at its centre. */
function centreHub() {
  const holder = document.querySelector(".hub");
  if (holder) holder.scrollLeft = (holder.scrollWidth - holder.clientWidth) / 2;
}

// --- the selection ----------------------------------------------------------------
// "Ask about this selection" and the sharing status line, for the views that
// keep a selection (bibliography, map, graph). While nothing is selected the
// button reads "Ask about this view": the filters and counts are shared either
// way (askLabel, called wherever a view shares). The button appears only when
// the host accepts app messages, the status line only when it accepts context
// updates, and the row not at all on a host that takes neither. One delegated
// listener serves every render.

/** The "Ask about this selection" controls, or "" when the host takes neither.
 * @returns {string} */
function selectionControls() {
  const api = window.amiraApp,
    ask = api.canAsk(),
    share = api.canShare();
  if (!ask && !share) return "";
  return (
    '<div class="controls">' +
    (ask ? '<button type="button" id="ask-selection">Ask about this view</button>' : "") +
    (share ? '<span id="selection-status" class="note" role="status"></span>' : "") +
    "</div>"
  );
}
/** Name the Ask button after what it asks about. @param {boolean} selected */
function askLabel(selected) {
  const button = document.getElementById("ask-selection");
  if (button) button.textContent = selected ? "Ask about this selection" : "Ask about this view";
}
document.addEventListener("click", function (event) {
  const button = event.target && event.target.closest && event.target.closest("#ask-selection");
  if (!button) return;
  const api = window.amiraApp;
  button.disabled = true;
  api
    .ask()
    .then(
      function () {
        api.status("Question sent to the conversation.");
      },
      function (error) {
        api.status(error.message);
      },
    )
    .then(function () {
      if (button.isConnected) button.disabled = false;
    });
});

// --- evidence lists -----------------------------------------------------------------
/**
 * A record's title (or `title`) as a citation link to its amira_url. A private
 * record (curator mode) has no public page: it links to its Omeka admin page,
 * which only curators can open, marked private and never as a citation (#26);
 * plain text when it has neither.
 * @param {ToolData} r a record: its amira_url, admin_url, title and visibility are read
 * @param {string} [title]
 * @returns {string}
 */
function citationLink(r, title) {
  const esc = window.amiraApp.esc,
    label = esc(title == null ? r.title : title);
  if (r.amira_url) return '<a data-citation href="' + esc(r.amira_url) + '">' + label + "</a>";
  const mark = r.visibility === "private" ? ' <span class="note">(private)</span>' : "";
  if (r.admin_url) return adminLink(r.admin_url, label) + mark;
  return label + mark;
}
/**
 * A link to an Omeka admin page: opened through the host like a citation, but
 * marked so it is never mistaken for (or shared as) a public source.
 * @param {string} url
 * @param {string} label markup (escaped by the caller)
 * @returns {string}
 */
function adminLink(url, label) {
  return '<a data-admin href="' + window.amiraApp.esc(url) + '" title="Omeka admin page, for AMIRA curators only">' + label + "</a>";
}
/**
 * A page of records behind a mark (a graph edge, a place, a span of years):
 * heading, numbered list, "Next records". Three views wrote this out by hand.
 * `heading` is markup (escape data in it); `item` renders one record's markup;
 * "Next records" calls `onMore(next_offset)`.
 * @param {Element} target
 * @param {string} heading
 * @param {ToolData} data
 * @param {(r: ToolData) => string} item
 * @param {string} moreId
 * @param {(offset: number) => void} onMore
 */
function evidenceList(target, heading, data, item, moreId, onMore) {
  target.innerHTML =
    '<h2 tabindex="-1">' +
    heading +
    '</h2><ol start="' +
    (data.offset + 1) +
    '">' +
    data.results
      .map(function (r) {
        return "<li>" + item(r) + "</li>";
      })
      .join("") +
    "</ol>" +
    (data.has_more ? '<button id="' + moreId + '">Next records</button>' : "");
  target.querySelector("h2").focus();
  const more = document.getElementById(moreId);
  if (more)
    more.onclick = function () {
      onMore(data.next_offset);
    };
}

// --- request order -------------------------------------------------------------
// A view can have several requests in flight (a filter change, then another, a
// page of records, a host result arriving meanwhile). Without an order a slow
// earlier response overwrote a newer one (#51). Each stream of requests that
// replaces one part of the screen keeps its own order; a newer request, or a
// render from the host, makes every older response in that stream stale.
//
// Across views, the generation: the page shows one host result at a time, and a
// host may deliver the next one, for another view, to the same frame while a
// request of the first is still loading. The router advances the generation on
// every host result, before any view renders it. A response requested under an
// older generation belongs to a view no longer on screen: it neither renders
// nor saves state, even when it is the latest of its own stream, since that
// view's streams only advance when that view renders again.

let amiraGeneration = 0;
/** Called by the router (./_router.js) on each host result. */
function nextGeneration() {
  amiraGeneration++;
}
/**
 * The generation on screen. Read it before an await, and compare after: a
 * change means the result on screen is no longer the one that asked.
 * @returns {number}
 */
function currentGeneration() {
  return amiraGeneration;
}

/** @returns {{ next: () => number, isLatest: (ticket: number) => boolean }} */
function requestOrder() {
  let last = 0;
  return {
    next: function () {
      return ++last;
    },
    isLatest: function (ticket) {
      return ticket === last;
    },
  };
}
/**
 * Call a tool and apply its result only if no newer request in `order` was made
 * meanwhile and no host result replaced the view (the generation). A failure
 * applies nothing (the bridge reports it on the status line), so state is
 * committed only by `apply`, on success.
 * @param {{ next: () => number, isLatest: (ticket: number) => boolean }} order
 * @param {string} tool
 * @param {Record<string, unknown>} args
 * @param {(data: ToolData) => void} apply
 * @returns {Promise<void>}
 */
async function latestCall(order, tool, args, apply) {
  const ticket = order.next(),
    generation = currentGeneration();
  let data;
  try {
    data = await window.amiraApp.callTool(tool, args);
  } catch (_) {
    return;
  }
  if (!order.isLatest(ticket) || generation !== currentGeneration()) return;
  try {
    apply(data);
  } catch (error) {
    // A page torn down while the call ran has nothing left to render into.
    window.amiraApp.status("This view could not show the result: " + /** @type {Error} */ (error).message);
  }
}
