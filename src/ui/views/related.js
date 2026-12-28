// The related view's script (src/ui/related.ts names it). Plain browser JavaScript, run
// inside a function scope that returns `render` (src/ui/page.ts viewsScript),
// beside the shared helpers of ./_shared.js. Type-checked with
// tsconfig.views.json and linted by Biome. The trailing `export { render }`
// makes the file a module for those checks; the page assembler drops it.
const esc = window.amiraApp.esc;
/** Neighbours drawn per relation type; the table lists them all. */
const PER_SECTOR = 4;

const SECTORS = [
  ["related_subjects", "SUBJECTS"],
  ["related_people", "PEOPLE"],
  ["related_projects", "PROJECTS"],
  ["related_countries", "COUNTRIES"],
  ["related_research_sections", "SECTIONS"],
  ["related_formats", "FORMATS"],
];

const EXTRA_COLUMNS = [
  ["chronicle_count", "Cluster Chronicles"],
  ["video_count", "Videos"],
  ["podcast_count", "Podcasts"],
  ["project_count", "Projects"],
  ["section_count", "Research sections"],
];

/** @param {ToolData} d */
function render(d) {
  const root = document.getElementById("root");
  // A research-item seed (full-text pivot) is named by its title, not its id.
  const seedName = d.seed_label || d.value || "";
  // A record pivot counts closest records; any seed may match only Cluster Chronicles works.
  const record = d.entity_type === "record";
  const matched = record
    ? d.matched_records
    : (d.matched_items || 0) + (d.matched_publications || 0) + (d.matched_chronicles || 0);
  if (!matched) {
    root.innerHTML =
      "<h1>" + esc(seedName) + "</h1>" + '<p class="empty">Nothing co-occurs with this seed in the collection.</p>';
    return;
  }

  // Extra corpus columns appear only when some returned row counts one.
  const extraCols = EXTRA_COLUMNS.filter(function (col) {
    return SECTORS.some(function (s) {
      return (d[s[0]] || []).some(/** @param {ToolData} r */ function (r) {
        return r[col[0]] > 0;
      });
    });
  });
  // Each relation type is a sector. The counts stand in the line above the
  // figure; the disc has no room for them.
  const svg = hubSvg({
    label: "Entities co-occurring with " + seedName,
    role: "img",
    name: seedName,
    type: String(d.entity_type || "").replaceAll("_", " "),
    sectors: SECTORS.map(function (s) {
      return {
        heading: s[1],
        rows: (d[s[0]] || []).slice(0, PER_SECTOR).map(/** @param {ToolData} r */ function (r) {
          return { name: r.name, count: r.count, title: r.name + ": " + r.count + " shared record" + (r.count === 1 ? "" : "s") };
        }),
      };
    }).filter(function (s) {
      return s.rows.length > 0;
    }),
  });

  root.innerHTML =
    "<h1>What co-occurs with " +
    esc(seedName) +
    "</h1>" +
    '<p class="sub">' +
    esc(d.entity_type) +
    " seed · " +
    (record
      ? d.matched_records + " closest records by meaning"
      : d.matched_items +
        " matching research items" +
        (d.matched_publications ? " · " + d.matched_publications + " publications" : "") +
        (d.matched_chronicles ? " · " + d.matched_chronicles + " Cluster Chronicles works" : "")) +
    ". Each sector is one relation type; spoke length grows with the shared source records (square-root scale; the number is the count).</p>" +
    '<div class="hub">' +
    svg +
    "</div>" +
    '<p class="note">' +
    esc(d.matching || "") +
    "</p>" +
    "<details><summary>All returned relationships and counts</summary><table><thead><tr><th>Entity</th><th>Total</th><th>Research items</th><th>Publications</th>" +
    extraCols
      .map(function (col) {
        return "<th>" + esc(col[1]) + "</th>";
      })
      .join("") +
    "</tr></thead><tbody>" +
    SECTORS.map(function (s) {
      return (d[s[0]] || [])
        .map(/** @param {ToolData} r */ function (r) {
          return (
            "<tr><td>" +
            esc(r.name) +
            "</td><td>" +
            (r.count || 0) +
            "</td><td>" +
            (r.research_item_count || 0) +
            "</td><td>" +
            (r.publication_count || 0) +
            extraCols
              .map(function (col) {
                return "</td><td>" + (r[col[0]] || 0);
              })
              .join("") +
            "</td></tr>"
          );
        })
        .join("");
    }).join("") +
    "</tbody></table></details>" +
    ((d.closest || []).length
      ? "<h2>Closest records by meaning</h2><ul>" +
        d.closest
          .map(/** @param {ToolData} r */ function (r) {
            return "<li>" + citationLink(r) + ' <span class="note">' + esc(r.type) + " · " + esc(r.score) + "</span></li>";
          })
          .join("") +
        "</ul>"
      : "") +
    ((d.related_publications || []).length
      ? "<h2>Publication evidence</h2><ul>" +
        d.related_publications
          .map(function (p) {
            return "<li>" + citationLink(p) + "</li>";
          })
          .join("") +
        "</ul>"
      : "");
  centreHub();
}

export { render };
