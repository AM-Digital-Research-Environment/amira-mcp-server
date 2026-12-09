// The MCP SDK's own diagnostics (SDK 2.5 `logger` option) go through
// src/sdkLogger.ts: stderr only, `[amira] sdk:` prefix, each line once. Building
// the server must raise none of them: a tool name, an `x-mcp-header`
// declaration or a schema the SDK warns about would reach every HTTP request.
import test from "node:test";
import assert from "node:assert/strict";
import { buildFixture } from "../fixtures/fixture-data.mjs";
import { hermeticEnv } from "../helpers/env.mjs";
import { connectInMemory } from "../helpers/mcp.mjs";

const { dataDir } = hermeticEnv({ dataDir: true });
const lib = await import("../../server/lib.js");
await lib.writeSnapshot(dataDir, buildFixture(lib.SNAPSHOT_SCHEMA_VERSION));

/** Run `fn` while recording console output and stdout writes. */
async function capture(fn) {
  const lines = { error: [], warn: [], log: [], debug: [], stdout: [] };
  const saved = { error: console.error, warn: console.warn, log: console.log, debug: console.debug, write: process.stdout.write };
  for (const level of ["error", "warn", "log", "debug"]) console[level] = (...args) => lines[level].push(args.join(" "));
  process.stdout.write = (chunk, ...rest) => {
    lines.stdout.push(String(chunk));
    return saved.write.call(process.stdout, chunk, ...rest);
  };
  try {
    await fn();
  } finally {
    Object.assign(console, { error: saved.error, warn: saved.warn, log: saved.log, debug: saved.debug });
    process.stdout.write = saved.write;
  }
  return lines;
}

test("sdkLogger writes a prefixed line to stderr, once, and drops debug output", async () => {
  assert.equal(typeof lib.sdkLogger.warn, "function");
  // Omitted levels are discarded by the SDK; Node's console.debug would write to stdout.
  assert.equal(lib.sdkLogger.debug, undefined);
  const lines = await capture(() => {
    lib.sdkLogger.warn("tool 'x' carries an invalid", { reason: "object" });
    lib.sdkLogger.warn("tool 'x' carries an invalid", { reason: "object" });
    lib.sdkLogger.warn(new Error("second"));
  });
  assert.deepEqual(lines.error, ['[amira] sdk: tool \'x\' carries an invalid {"reason":"object"}', "[amira] sdk: second"]);
  assert.deepEqual(lines.warn, []);
  assert.deepEqual(lines.stdout, []);
});

test("building and listing every server surface raises no SDK warning", async () => {
  const lines = await capture(async () => {
    for (const opts of [{}, { openai: true }]) {
      const conn = await connectInMemory(lib, opts, { name: "sdk-logger" });
      try {
        await conn.client.listTools();
        await conn.raw("get_collection_overview");
      } finally {
        await conn.close();
      }
    }
  });
  assert.deepEqual(lines.error.filter((line) => line.includes("[amira] sdk:")), []);
  assert.deepEqual(lines.warn, []);
});
