// Sink for the MCP SDK's own diagnostics (the `logger` option, SDK 2.5).
//
// The SDK's default is `console`. Its diagnostics are warnings today (a tool
// name or `x-mcp-header` declaration that breaks the spec, the zod fallback,
// Ajv strict-mode notes), which Node already writes to stderr. This sink adds
// three things:
// - Nothing can reach stdout. Node's `console.debug` writes to stdout, which
//   would corrupt the stdio JSON-RPC stream if the SDK ever emitted debug
//   output. `debug` is left out here, and the SDK drops levels a sink omits.
// - The `[amira]` prefix the server's own log lines carry.
// - Each line once per process. The HTTP entry builds a server per request,
//   so a registration warning would otherwise repeat on every call.
import type { SdkLogger } from "@modelcontextprotocol/server";

const MAX_REMEMBERED = 200;
const seen = new Set<string>();

function render(arg: unknown): string {
  if (typeof arg === "string") return arg;
  if (arg instanceof Error) return arg.message;
  try {
    return JSON.stringify(arg) ?? String(arg);
  } catch {
    return String(arg);
  }
}

export const sdkLogger: SdkLogger = {
  warn(...args: unknown[]): void {
    const line = args.map(render).join(" ");
    if (seen.has(line)) return;
    if (seen.size < MAX_REMEMBERED) seen.add(line);
    console.error(`[amira] sdk: ${line}`);
  },
};
