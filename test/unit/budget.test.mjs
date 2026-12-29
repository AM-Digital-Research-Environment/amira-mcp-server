// Tool-surface token budget — the payload every turn pays for whether or not a
// tool is called.
//
// This runs OFFLINE against no data at all, which is the whole point: not one
// tool description or schema is derived from the snapshot, so the surface is a
// pure function of the code. That invariant is asserted here too (the numbers
// measured with an empty store must equal the baseline `npm run weigh` recorded
// against the full snapshot) — if it ever breaks, someone made a description
// data-dependent and this test stopped being a valid gate.
//
// Response weight is NOT checked here: it needs the real snapshot, so it lives
// in the smoke job (`npm run weigh -- --check`).
import test from "node:test";
import assert from "node:assert/strict";
import {
  measureSurface, checkSurface, checkResponses, baselinePayload, readBaseline, SURFACE_TOKEN_BUDGET, SURFACE_DRIFT_TOLERANCE,
} from "../helpers/budget.mjs";
import { hermeticEnv } from "../helpers/env.mjs";
import { connectInMemory } from "../helpers/mcp.mjs";

// Hermetic BEFORE the bundle is imported — config reads the environment at
// module load, and the cache must be isolated or a real snapshot left in
// ~/.amira-mcp/cache by `npm run test:live` outranks the empty fixture dir.
hermeticEnv({ dataDir: true });

const lib = await import("../../server/lib.js");

const baseline = await readBaseline();

/** Measure one transport's surface through a real in-process client. */
async function surfaceOf({ guidance, ...opts }) {
  if (guidance) process.env.AMIRA_GUIDANCE = guidance;
  try {
    const conn = await connectInMemory(lib, opts, { name: "budget" });
    try {
      return await measureSurface(conn.client);
    } finally {
      await conn.close();
    }
  } finally {
    delete process.env.AMIRA_GUIDANCE;
  }
}

// stdio ships in the .mcpb; http adds the ChatGPT search/fetch pair. They are
// billed to different clients, so each carries its own budget. The
// guidance-off pair is the evaluation's ablation (AMIRA_GUIDANCE=off).
const VARIANTS = [
  ["stdio", {}],
  ["http", { openai: true }],
  ["stdio_guidance_off", { guidance: "off" }],
  ["http_guidance_off", { openai: true, guidance: "off" }],
];

test("a token baseline is committed", () => {
  assert.ok(baseline, "test/token-baseline.json is missing — run `npm run weigh -- --update`");
});

for (const [label, opts] of VARIANTS) {
  test(`surface budget: ${label} fits in ${SURFACE_TOKEN_BUDGET} tokens per turn`, async () => {
    const surface = await surfaceOf(opts);
    assert.ok(
      surface.total_tokens <= SURFACE_TOKEN_BUDGET,
      `${label}: ${surface.total_tokens} tokens over the ${SURFACE_TOKEN_BUDGET} budget ` +
        `(${surface.tool_count} tools). Trim descriptions or drop a tool.`,
    );
  });

  test(`surface budget: ${label} has not drifted past ${(SURFACE_DRIFT_TOLERANCE * 100).toFixed(0)}%`, async () => {
    const surface = await surfaceOf(opts);
    const { failures, notes } = checkSurface(label, surface, baseline?.surface?.[label]);
    assert.deepEqual(failures, [], `${failures.join("; ")}\n${notes.join("\n")}`);
  });

  test(`surface budget: ${label} baseline covers every registered tool`, async () => {
    const surface = await surfaceOf(opts);
    const recorded = new Set(Object.keys(baseline?.surface?.[label]?.tools ?? {}));
    const missing = Object.keys(surface.tools).filter((n) => !recorded.has(n));
    // A cheap new tool can slip under the drift tolerance; the baseline must
    // still record what it costs, so its price lands in the review diff.
    assert.deepEqual(
      missing,
      [],
      `tools absent from the baseline: ${missing.join(", ")} — run \`npm run weigh -- --update\``,
    );
  });

  test(`surface budget: ${label} is data-independent`, async () => {
    const surface = await surfaceOf(opts);
    const recorded = baseline?.surface?.[label];
    // Measured here with an EMPTY store, in the baseline with the full snapshot.
    assert.equal(
      surface.total_chars,
      recorded?.total_chars,
      `${label}: the surface measured without data (${surface.total_chars} chars) differs from the ` +
        `baseline measured with it (${recorded?.total_chars}). Either the baseline is stale, or a tool ` +
        `description is now derived from the snapshot — which would make this whole test invalid.`,
    );
  });
}

// research sat at 9,992 in 1.20.0; resolve_entity's optional near-miss
// `suggestions`/`hint` output fields (+60) took it past 10,000. get_entity_graph's
// `types` filter (+~115, mostly the entity-type enum) took it to 10,169 in 1.25.0.
// The ILAM full-text map (get_fulltext_map, the shared `mentions_country`
// filter, find_related's research_item pivot) took it to 10,219 in 1.32.0.
// get_similar_items (#12, research and discovery) took research to 10,537.
// get_semantic_map (#12 phase 2, discovery) took discovery to 6,695.
// search_publications' `sort` and the links between publications and projects
// (include_projects, include_publications) took research to 10,778.
for (const [profile, budget] of [["research", 10_800], ["discovery", 6_800], ["visualization", 9_500]]) {
  test(`${profile} profile stays within its deliberate discovery budget`, async () => {
    const surface = await surfaceOf({ openai: true, profile });
    assert.ok(surface.total_tokens <= budget, `${profile}: ${surface.total_tokens} > ${budget}`);
  });
}

// --- the response gate's own contract (test/helpers/budget.mjs) ------------------

test("weigh --check fails when a baselined probe is no longer measured", () => {
  const { failures } = checkResponses({}, { "get_similar_items@max": { tokens: 1339 } });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /get_similar_items@max is no longer measured/);
});

test("weigh --check treats a probe new to the baseline as a note, not a failure", () => {
  const { failures, notes } = checkResponses({ "x@max": { tokens: 10, chars: 40 } }, {});
  assert.deepEqual(failures, []);
  assert.match(notes.join(" "), /new probe x@max/);
});

test("weigh --update refuses to record a failed or unmeasured probe", () => {
  const current = { snapshot: {}, surface: {}, responses: { ok: { tokens: 5, chars: 20, text_bytes: 20, wire_bytes: 30 } } };
  assert.equal(Object.keys(baselinePayload(current).responses).length, 1);
  assert.throws(() => baselinePayload({ ...current, responses: { ...current.responses, bad: { tokens: 0, chars: 0, error: "boom" } } }),
    /unmeasured probes:[\s\S]*bad: boom/);
  assert.throws(() => baselinePayload(current, ["get_video@transcript (nothing in the snapshot to probe with)"]), /get_video@transcript/);
});
