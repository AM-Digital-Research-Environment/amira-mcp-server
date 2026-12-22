// The sections view's script (src/ui/sections.ts names it). Plain browser JavaScript, run
// inside a function scope that returns `render` (src/ui/page.ts viewsScript),
// beside the shared helpers of ./_shared.js. Type-checked with
// tsconfig.views.json and linted by Biome. The trailing `export { render }`
// makes the file a module for those checks; the page assembler drops it.
const esc = window.amiraApp.esc;
const MIN_W = 340,
  PAD_L = 150,
  PAD_R = 46,
  PAD_T = 22,
  ROW = 22,
  GROUP_GAP = 26;

/** @param {unknown} s a date string */
function year(s) {
  const n = parseInt(String(s || "").slice(0, 4), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** @param {ToolData} payload */
function render(payload) {
  const root = document.getElementById("root");
  const rows = (payload && payload.results) || [];
  if (!rows.length) {
    root.innerHTML = '<h1>Research sections</h1><p class="empty">No sections returned.</p>';
    return;
  }

  // Group by funding phase; sections without a phase (the synthetic "External"
  // grouping) have no span to draw, so they are listed, not plotted.
  /** @type {Record<string, { r: ToolData, from: number, to: number }[]>} */
  const groups = {};
  /** @type {string[]} */
  const order = [];
  /** @type {ToolData[]} */
  const undated = [];
  rows.forEach(function (r) {
    const from = year(r.date && r.date.start),
      to = year(r.date && r.date.end);
    if (from == null || to == null) {
      undated.push(r);
      return;
    }
    // fundingPhase() returns null only for the synthetic "External" grouping.
    const key = r.funding_phase || "Outside the funding phases";
    if (!groups[key]) {
      groups[key] = [];
      order.push(key);
    }
    groups[key].push({ r: r, from: from, to: to });
  });
  for (const key of order) groups[key].sort((a, b) => a.from - b.from || a.r.name.localeCompare(b.r.name));
  order.sort(); // "AM 1.0 (2019–2032)" sorts before "AM 2.0 (…)"

  const plotted = order.reduce(function (n, k) {
    return n + groups[k].length;
  }, 0);
  if (!plotted) {
    root.innerHTML = '<h1>Research sections</h1><p class="empty">No section carries a date range.</p>';
    return;
  }

  let minY = Infinity,
    maxY = -Infinity;
  order.forEach(function (k) {
    groups[k].forEach(function (g) {
      minY = Math.min(minY, g.from);
      maxY = Math.max(maxY, g.to);
    });
  });
  minY = Math.floor(minY / 2) * 2;
  maxY = Math.ceil((maxY + 1) / 2) * 2;

  const H = PAD_T + plotted * ROW + order.length * GROUP_GAP + 24;
  /** The chart, one unit per pixel. @param {number} width */
  const chart = function (width) {
    const W = Math.max(MIN_W, width),
      trackW = W - PAD_L - PAD_R;
    /** The start of a year; `x(y + 1)` is its end. @param {number} y */
    const x = (y) => PAD_L + ((y - minY) / (maxY - minY)) * trackW;
    const out = [
      `<svg viewBox="0 0 ${W} ${H}" style="min-width:${MIN_W}px" role="img" aria-label="Research sections by funding phase, ${minY} to ${maxY - 1}">`,
      `<text class="axis" x="${W}" y="${PAD_T - 14}" text-anchor="end">Items</text>`,
    ];

    // Recessive gridlines at the start of every other year, further apart where
    // their labels would touch.
    const every = Math.max(1, Math.ceil(34 / (x(minY + 2) - x(minY)))) * 2;
    for (let yr = minY; yr < maxY; yr += every) {
      const at = x(yr).toFixed(1);
      out.push(
        `<line class="grid" x1="${at}" y1="${PAD_T - 8}" x2="${at}" y2="${H - 20}"/>`,
        `<text class="axis" x="${at}" y="${H - 6}" text-anchor="middle">${yr}</text>`,
      );
    }

    // "Now" marker: where the cluster currently sits between the two phases.
    // Under the bars and their counts, at today's place within the year.
    const today = new Date(),
      now = today.getFullYear() + today.getMonth() / 12;
    if (now >= minY && now <= maxY) {
      const at = x(now).toFixed(1);
      out.push(
        `<line class="now" x1="${at}" y1="${PAD_T - 12}" x2="${at}" y2="${H - 20}"/>`,
        `<text class="nowlab" x="${at}" y="${PAD_T - 14}" text-anchor="middle">now</text>`,
      );
    }

    let cy = PAD_T;
    for (const key of order) {
      out.push(`<text class="phase" x="0" y="${cy + 2}">${esc(key)}</text>`);
      cy += 12;
      for (const g of groups[key]) {
        const base = cy + ROW / 2 + 3.5,
          items = g.r.item_count || 0;
        // Both years are inclusive: a section dated 2019–2025 runs to the end of 2025.
        out.push(
          `<text class="rowname" x="${PAD_L - 8}" y="${base}" text-anchor="end">${esc(clipText(g.r.name, 26))}</text>`,
          `<rect class="bar" x="${x(g.from).toFixed(1)}" y="${cy + 4}" width="${(x(g.to + 1) - x(g.from)).toFixed(1)}" height="${ROW - 8}" rx="3">` +
            `<title>${esc(g.r.name)}: ${g.from}–${g.to} · ${g.r.project_count || 0} projects · ${items} items</title></rect>`,
          // The item count, the number a reader actually wants, in a column of
          // its own: at the bar's end it ran into the "now" line.
          `<text class="val" x="${W}" y="${base}" text-anchor="end">${items}</text>`,
        );
        cy += ROW;
      }
      cy += GROUP_GAP - 12;
    }
    return `${out.join("")}</svg>`;
  };

  const tail = undated.length
    ? " " +
      undated.length +
      " section" +
      (undated.length === 1 ? "" : "s") +
      " without a date range (" +
      undated
        .map(function (r) {
          return esc(r.name);
        })
        .join(", ") +
      ") are not plotted."
    : "";
  root.innerHTML =
    "<h1>Research sections by funding phase</h1>" +
    '<p class="sub">' +
    plotted +
    " sections plotted; the number at the end of each row is its digitised item count." +
    tail +
    "</p>" +
    '<div class="chart" id="sections-chart"></div>' +
    '<p class="note">The cluster redefined its sections between AM 1.0 and AM 2.0. The AM 2.0 sections are ' +
    "newly seeded, so a near-zero item count there is expected, not missing data.</p>" +
    "<details><summary>All returned section values</summary><table><thead><tr><th>Section</th><th>Dates</th><th>Projects</th><th>Items</th></tr></thead><tbody>" +
    (payload.results || [])
      .map(function (r) {
        return (
          "<tr><td>" +
          esc(r.name) +
          "</td><td>" +
          esc((r.date || {}).start || "Unknown") +
          " – " +
          esc((r.date || {}).end || "Unknown") +
          "</td><td>" +
          (r.project_count || 0) +
          "</td><td>" +
          (r.item_count || 0) +
          "</td></tr>"
        );
      })
      .join("") +
    "</tbody></table></details>";
  const holder = document.getElementById("sections-chart");
  fitChart(holder, 640, function (width) {
    holder.innerHTML = chart(width);
  });
}

export { render };
