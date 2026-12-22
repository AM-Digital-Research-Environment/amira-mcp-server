// The Streamable HTTP application: request routing, Origin/Host validation,
// CORS, rate limiting, health and the MCP handler. Kept apart from the process
// entry (src/http.ts, which only listens and handles signals) so tests can drive
// it in-process on an ephemeral port.
//
//   POST /mcp      — JSON-RPC over Streamable HTTP (the MCP endpoint)
//   GET  /healthz  — liveness probe (also served at /)
//   GET  /metrics  — request counts and p50/p95 latency of /mcp over the last
//                    256 requests, rate-limit buckets and refresh state
//
// With a bearer token configured (AMIRA_MCP_BEARER_TOKEN / AMIRA_MCP_TOKEN_FILE)
// /mcp and /metrics require it; /healthz stays open for the container check.
//
// Curator mode (#26, AMIRA_ACCESS=curator) replaces the single token with
// personal tokens (AMIRA_MCP_TOKENS_FILE, src/access.ts), logs one audit line
// per MCP request (the curator's name and the method/tool, never a token or an
// argument), and reduces /healthz to liveness: no counts, since those would
// reveal private records to anyone.
//
// Stateless: a fresh server instance per request, so concurrent clients can
// never collide on JSON-RPC ids. The data lives in a process-wide singleton, so
// per-request setup is just cheap handler wiring, not a data reload. Since
// 2026-07-28 (SEP-2567) that is also what the protocol itself prescribes.
import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { localhostHostValidation, originValidation, toNodeHandler } from "@modelcontextprotocol/node";
import { createAmiraServer, VERSION } from "./mcpServer.js";
import { config } from "./config.js";
import { sdkLogger } from "./sdkLogger.js";
import { currentStore, refreshStatus } from "./data.js";
import { createTokenStore, type TokenStore } from "./access.js";

export const MCP_PATH = "/mcp";
const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_BUCKETS = 10_000;

export interface HttpAppOptions {
  rateLimitPerMinute?: number;
  trustProxy?: boolean;
  proxyHops?: number;
  allowedOriginHostnames?: string[];
  host?: string;
  /** Reported by /healthz while the snapshot is unavailable. */
  startupError?: () => string | null;
  /** Require this bearer token on /mcp and /metrics (default: config.bearerToken). */
  bearerToken?: string;
  /** Access mode (default: config.access). Curator mode requires personal tokens. */
  access?: "public" | "curator";
  /** Curator mode: the personal-tokens file (default: config.tokensFile). */
  tokensFile?: string;
  /** Curator mode: re-read the tokens file at most this often (ms, default 2000). */
  tokenReloadMs?: number;
  /** Curator mode: where audit lines go (default: stderr). */
  audit?: (line: string) => void;
}

/** Latency of the most recent /mcp requests, for /metrics. */
export function createRequestMetrics(window = 256) {
  const latencies: number[] = [];
  let completed = 0;
  return {
    record(ms: number): void {
      completed += 1;
      latencies.push(ms);
      if (latencies.length > window) latencies.shift();
    },
    snapshot() {
      const sorted = [...latencies].sort((a, b) => a - b);
      const at = (p: number) => Math.round(sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] ?? 0);
      return { completed, window: sorted.length, p50_ms: at(0.5), p95_ms: at(0.95) };
    },
  };
}

/** A constant-time `Authorization` check for one token; `null` means open. */
function bearerCheck(token: string | undefined): ((header: string | undefined) => boolean) | null {
  if (!token) return null;
  // Compare digests: timingSafeEqual needs equal lengths, whatever was sent.
  const expected = createHash("sha256").update(`Bearer ${token}`).digest();
  return (header) => typeof header === "string" && timingSafeEqual(createHash("sha256").update(header).digest(), expected);
}

/** "a:b::c" → eight hextets; null for anything else. */
function expandIPv6(address: string): string[] | null {
  const [head, tail, extra] = address.split("::");
  if (extra !== undefined) return null;
  const left = head ? head.split(":") : [];
  const right = tail !== undefined ? (tail ? tail.split(":") : []) : [];
  const fill = tail !== undefined ? 8 - left.length - right.length : 0;
  const parts = [...left, ...Array<string>(Math.max(0, fill)).fill("0"), ...right];
  return parts.length === 8 ? parts.map((p) => p.toLowerCase().replace(/^0+(?=.)/, "")) : null;
}

/** The rate-limit bucket for an address: IPv4 as is, IPv6 by /64 prefix (one
 * subscriber typically controls a whole /64, so per-address keys are free to evade). */
export function addressBucket(address: string): string {
  const v4mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (v4mapped) return v4mapped[1]!;
  if (isIP(address) === 6) {
    const hextets = expandIPv6(address.replace(/%.*$/, ""));
    if (hextets) return `${hextets.slice(0, 4).join(":")}::/64`;
  }
  return address;
}

/**
 * The client address a request is attributed to.
 *
 * Without `trustProxy` it is the socket peer. Behind the AMIRA nginx that is the
 * proxy container for EVERY request, so the whole public endpoint shared one
 * bucket. With `trustProxy`, the address the trusted proxy itself observed is
 * used: `X-Real-IP` (nginx sets it to `$remote_addr`), otherwise the entry
 * `proxyHops` from the RIGHT of `X-Forwarded-For`. The leftmost entry — which
 * 1.18 used — is whatever the client sent, because nginx's
 * `$proxy_add_x_forwarded_for` appends to the client's own header.
 */
export function clientAddress(req: IncomingMessage, opts: { trustProxy: boolean; proxyHops: number }): string {
  if (opts.trustProxy) {
    const realIp = req.headers["x-real-ip"];
    const real = (Array.isArray(realIp) ? realIp[realIp.length - 1] : realIp)?.trim();
    if (real && isIP(real)) return real;
    const xff = req.headers["x-forwarded-for"];
    const hops = (Array.isArray(xff) ? xff.join(",") : xff ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const candidate = hops[hops.length - Math.max(1, opts.proxyHops)];
    if (candidate && isIP(candidate)) return candidate;
  }
  return req.socket.remoteAddress ?? "unknown";
}

interface Bucket {
  count: number;
  resetAt: number;
}

/** Curator mode: failed authentications allowed per client address per minute before 429. */
export const AUTH_FAILURES_PER_MINUTE = 20;
/** Curator mode: at most this many failed-authentication log lines per minute, whatever the flood. */
const AUTH_LOG_LINES_PER_MINUTE = 30;

/**
 * Why an `Authorization` header was refused, for the log line: whether one was
 * sent and whether it had the bearer shape. Never the header itself.
 */
function authFailureReason(header: string | undefined): string {
  if (header === undefined || header === "") return "no_token";
  return /^Bearer +\S+$/i.test(header.trim()) ? "unknown_token" : "malformed";
}

/** A log sink that passes at most `perMinute` lines a minute, then says how many it held back. */
function cappedLog(perMinute: number, sink: (line: string) => void) {
  let windowStart = 0;
  let count = 0;
  let suppressed = 0;
  return (line: string, now = Date.now()): void => {
    if (now - windowStart >= 60_000) {
      if (suppressed) sink(`[amira] audit rejected=unauthorized suppressed=${suppressed} (log rate cap of ${perMinute}/min)`);
      windowStart = now;
      count = 0;
      suppressed = 0;
    }
    if (count < perMinute) {
      count += 1;
      sink(line);
    } else suppressed += 1;
  };
}

/** A fixed-window per-client limiter with a bounded key set. */
export function createRateLimiter(perMinute: number, keyOf: (req: IncomingMessage) => string) {
  const buckets = new Map<string, Bucket>();
  return {
    /** Seconds to wait, or 0 when the request is within budget. */
    check(req: IncomingMessage, now = Date.now()): number {
      if (perMinute <= 0) return 0;
      if (buckets.size >= MAX_BUCKETS) {
        for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
      }
      const key = keyOf(req);
      const bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        if (!bucket && buckets.size >= MAX_BUCKETS) return 60;
        buckets.set(key, { count: 1, resetAt: now + 60_000 });
        return 0;
      }
      bucket.count += 1;
      if (bucket.count <= perMinute) return 0;
      return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    },
    get size(): number {
      return buckets.size;
    },
  };
}

/** Public, read-only data → permissive CORS so browser-based clients can connect;
 * curator mode reflects the validated Origin instead.
 *
 * The allow-list spans both protocol revisions: `Mcp-Session-Id`,
 * `MCP-Protocol-Version` and `Last-Event-ID` for clients on 2025-11-25 and
 * earlier, `Mcp-Method` / `Mcp-Name` / `X-Mcp-Header` for the stateless
 * 2026-07-28 revision, which requires them on every Streamable HTTP POST
 * (SEP-2243). Omitting the new pair fails preflight for browser clients. */
function setCors(req: IncomingMessage, res: ServerResponse, curator: boolean): void {
  if (!curator) res.setHeader("Access-Control-Allow-Origin", "*");
  else if (req.headers.origin) {
    // Curator mode (#49): reflect the Origin validation already accepted, never `*`.
    res.setHeader("Access-Control-Allow-Origin", req.headers.origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Accept, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID, " +
      "Mcp-Method, Mcp-Name, X-Mcp-Header",
  );
  // What a browser client must read to back off (429) or sign in (401). The server is stateless: no session id.
  res.setHeader("Access-Control-Expose-Headers", "Retry-After, WWW-Authenticate");
  res.setHeader("Access-Control-Max-Age", "86400");
  res.setHeader("X-Content-Type-Options", "nosniff");
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Curator-mode health: liveness and freshness only. Counts would tell anyone
 * how many private records exist, and the endpoint is unauthenticated. */
function curatorHealthBody(startupError: string | null): Record<string, unknown> {
  const store = currentStore();
  const refresh = refreshStatus();
  // Unavailable once anything was tried or served: a failed load, a refused key, or data past its staleness limit.
  const tried = startupError || refresh.blocked || refresh.last_attempt || refresh.data_verified_at;
  return {
    name: "amira-mcp-server",
    version: VERSION,
    status: store ? "ok" : tried ? "unavailable" : "loading",
    access: "curator",
    transport: "streamable-http",
    mcp_endpoint: MCP_PATH,
    refresh,
    ...(store ? { data_snapshot: { fetched_at: store.manifest.fetchedAt, schema_version: store.manifest.schemaVersion } } : {}),
  };
}

const SAFE_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const safe = (v: unknown): string => (typeof v === "string" && SAFE_NAME.test(v) ? v : "?");

/** What a resource URI is, without its arguments (an export URI embeds its filters). */
function resourceKind(uri: unknown): string {
  if (typeof uri !== "string") return "?";
  const record = /^amira:\/\/record\/([a-z_]+)\//.exec(uri);
  if (record) return `record/${safe(record[1])}`;
  const exp = /^amira:\/\/export\/([a-z_]+)\/([a-z-]+)\//.exec(uri);
  if (exp) return `export/${safe(exp[1])}/${safe(exp[2])}`;
  if (uri === "amira://dataset") return "dataset";
  const scheme = /^([a-z][a-z0-9+.-]*):/.exec(uri);
  return scheme ? safe(scheme[1]) : "?";
}

/** One audit line: who, and which method/tool/resource kind. Never a token or an argument. */
function auditLine(curator: string, httpMethod: string | undefined, body: unknown): string {
  const describe = (msg: unknown): string => {
    const m = msg as { method?: unknown; params?: { name?: unknown; uri?: unknown } } | null;
    if (!m || typeof m !== "object" || typeof m.method !== "string") return "message=?";
    const method = /^[A-Za-z0-9_/.-]{1,64}$/.test(m.method) ? m.method : "?";
    if (method === "tools/call") return `method=${method} tool=${safe(m.params?.name)}`;
    if (method === "prompts/get") return `method=${method} prompt=${safe(m.params?.name)}`;
    if (method === "resources/read") return `method=${method} resource=${resourceKind(m.params?.uri)}`;
    return `method=${method}`;
  };
  const what = body === undefined ? `http=${safe(httpMethod)}` : Array.isArray(body) ? body.map(describe).join(" | ") : describe(body);
  return `[amira] audit curator=${curator} ${what}`;
}

/** The request body, or null past `limit` bytes. */
function readBody(req: IncomingMessage, limit: number): Promise<string | null> {
  if (Number(req.headers["content-length"] ?? 0) > limit) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size <= limit) {
        chunks.push(chunk);
        return;
      }
      // Over the limit: stop reading at once rather than draining a chunked
      // body to its end before answering 413 (#55).
      over = true;
      req.off("data", onData);
      req.pause();
      resolve(null);
    };
    req.on("data", onData);
    req.on("end", () => { if (!over) resolve(Buffer.concat(chunks).toString("utf8")); });
    req.on("error", reject);
  });
}

function healthBody(startupError: string | null): Record<string, unknown> {
  // Read the store through currentStore() rather than caching a reference: the
  // background refresh hot-swaps it.
  const store = currentStore();
  return {
    name: "amira-mcp-server",
    version: VERSION,
    status: store ? "ok" : startupError ? "error" : "loading",
    transport: "streamable-http",
    mcp_endpoint: MCP_PATH,
    site: config.siteBase,
    refresh: refreshStatus(),
    ...(store
      ? {
          data_snapshot: {
            source: store.source,
            fetched_at: store.manifest.fetchedAt,
            schema_version: store.manifest.schemaVersion,
            research_items: store.items.length,
            projects: store.projects.length,
            publications: store.publications.length,
            youtube_videos: store.videos.length,
          },
        }
      : {}),
    ...(!store && startupError ? { error: "Data snapshot unavailable; check server logs." } : {}),
  };
}

/**
 * Build the HTTP request listener. `createMcpHandler` owns the era decision per
 * request: modern (2026-07-28) exchanges are served from the envelope, and
 * `legacy: 'stateless'` — the default — answers 2025-era traffic with a fresh
 * instance per request, so ChatGPT's connector and anything pinned to
 * 2025-11-25 keep working while new clients get `server/discover`.
 */
export function createHttpApp(opts: HttpAppOptions = {}) {
  const rateLimitPerMinute = opts.rateLimitPerMinute ?? config.rateLimitPerMinute;
  const keyOpts = { trustProxy: opts.trustProxy ?? config.trustProxy, proxyHops: opts.proxyHops ?? config.proxyHops };
  const addressOf = (req: IncomingMessage) => addressBucket(clientAddress(req, keyOpts));
  // Curator mode: an authenticated request is counted against its curator, not
  // its address, so curators behind one proxy address do not share a budget.
  const curatorOf = new WeakMap<IncomingMessage, string>();
  const limiter = createRateLimiter(rateLimitPerMinute, (req) => {
    const name = curatorOf.get(req);
    return name ? `curator:${name}` : addressOf(req);
  });
  /** Curator mode: failed authentications per client address (independent of AMIRA_RATE_LIMIT). */
  const authFailures = createRateLimiter(AUTH_FAILURES_PER_MINUTE, addressOf);
  const host = opts.host ?? config.httpHost;
  // The MCP Streamable HTTP specification requires Origin validation. Requests
  // without Origin (normal for server-to-server MCP clients) pass; browser
  // clients must use localhost or a hostname configured in AMIRA_ALLOWED_ORIGINS.
  // When bound to loopback, also apply the SDK's Host-header guard.
  const validateOrigin = originValidation(opts.allowedOriginHostnames ?? config.allowedOriginHostnames);
  // Host names are case-insensitive: HOST=Localhost is loopback too (#55).
  const validateHost = ["127.0.0.1", "localhost", "::1", "[::1]"].includes(host.toLowerCase()) ? localhostHostValidation() : null;
  const access = opts.access ?? config.access;
  let tokens: TokenStore | null = null;
  if (access === "curator") {
    // Fail closed: no personal tokens, no curator endpoint; one shared token is refused.
    const file = opts.tokensFile ?? config.tokensFile;
    if (!file) throw new Error("curator mode needs AMIRA_MCP_TOKENS_FILE");
    if (opts.bearerToken ?? config.bearerToken) throw new Error("curator mode refuses a shared bearer token; use AMIRA_MCP_TOKENS_FILE");
    tokens = createTokenStore(file, { reloadMs: opts.tokenReloadMs });
    if (!tokens.size) throw new Error("curator mode: AMIRA_MCP_TOKENS_FILE holds no valid token");
  }
  const audit = opts.audit ?? ((line: string) => console.error(line));
  const auditRefusal = cappedLog(AUTH_LOG_LINES_PER_MINUTE, audit);
  const authorized = tokens ? null : bearerCheck(opts.bearerToken ?? config.bearerToken);
  const metrics = createRequestMetrics();
  // The handler reports factory and protocol failures to its own onerror, not
  // to toNodeHandler's: without this one they were silent (#55).
  const mcpEntry = createMcpHandler(() => createAmiraServer({ openai: true }), {
    maxRequestBodySize: MAX_REQUEST_BYTES,
    onerror: (err) => console.error(`[amira] mcp handler error: ${err.message}`),
    logger: sdkLogger,
  });
  const mcpHandler = toNodeHandler(mcpEntry, {
    maxRequestBodySize: MAX_REQUEST_BYTES,
    onerror: (err) => console.error("[amira] mcp handler error:", err),
  });

  /** Curator mode: read the body once, so the audit line can name the method and tool, then hand it to the SDK. */
  const curatorRequest = async (req: IncomingMessage, res: ServerResponse, curator: string): Promise<void> => {
    let body: unknown;
    if (req.method === "POST") {
      // As the SDK answers in public mode, before reading the body (#55).
      if (!String(req.headers["content-type"] ?? "").toLowerCase().includes("application/json")) {
        sendJson(res, 415, { jsonrpc: "2.0", error: { code: -32000, message: "Unsupported Media Type: Content-Type must be application/json" }, id: null });
        audit(`[amira] audit curator=${curator} rejected=unsupported_media_type`);
        return;
      }
      const raw = await readBody(req, MAX_REQUEST_BYTES);
      if (raw === null) {
        res.writeHead(413, { "Content-Type": "application/json", Connection: "close" });
        // The rest of an oversized body is never read: the connection goes once the answer is out.
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Request body too large" }, id: null }), () => req.destroy());
        audit(`[amira] audit curator=${curator} rejected=body_too_large`);
        return;
      }
      try {
        body = JSON.parse(raw);
      } catch {
        sendJson(res, 400, { jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null });
        audit(`[amira] audit curator=${curator} rejected=parse_error`);
        return;
      }
    }
    audit(auditLine(curator, req.method, body));
    await mcpHandler(req, res, body);
  };

  const listener = (req: IncomingMessage, res: ServerResponse): void => {
    if ((validateHost && !validateHost(req, res)) || !validateOrigin(req, res)) return;
    const path = (req.url ?? "/").split("?")[0];
    setCors(req, res, tokens !== null);
    // Curator responses hold private data: no intermediary may store them (#49).
    if (tokens && (path === MCP_PATH || path === "/metrics")) res.setHeader("Cache-Control", "no-store");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (path === "/" || path === "/healthz") {
      const startupError = opts.startupError?.() ?? null;
      sendJson(res, currentStore() ? 200 : 503, tokens ? curatorHealthBody(startupError) : healthBody(startupError));
      return;
    }
    let curator: string | null = null;
    if ((path === MCP_PATH || path === "/metrics") && tokens) {
      curator = tokens.check(req.headers.authorization);
      if (!curator) {
        // Counted and logged before anything else answers: one audit line per
        // failure (the client and why, never what was presented), capped so a
        // flood cannot fill the log, and 429 once an address keeps failing.
        const retryAfter = authFailures.check(req);
        auditRefusal(`[amira] audit rejected=unauthorized client=${addressOf(req)} path=${path} ` +
          `reason=${authFailureReason(req.headers.authorization)}${retryAfter ? " limited=1" : ""}`);
        if (retryAfter) {
          res.setHeader("Retry-After", String(retryAfter));
          sendJson(res, 429, { error: "rate limited", message: `Too many failed authentications from this client. Retry in ${retryAfter}s.` });
          return;
        }
        res.setHeader("WWW-Authenticate", 'Bearer realm="amira-curator"');
        sendJson(res, 401, { error: "unauthorized" });
        return;
      }
      curatorOf.set(req, curator);
    }
    if ((path === MCP_PATH || path === "/metrics") && authorized && !authorized(req.headers.authorization)) {
      res.setHeader("WWW-Authenticate", "Bearer");
      sendJson(res, 401, { error: "unauthorized" });
      return;
    }
    if (path === "/metrics") {
      sendJson(res, 200, { requests: metrics.snapshot(), rate_limit_buckets: limiter.size, refresh: refreshStatus() });
      return;
    }
    if (path === MCP_PATH) {
      const retryAfter = limiter.check(req);
      if (retryAfter) {
        res.setHeader("Retry-After", String(retryAfter));
        sendJson(res, 429, {
          error: "rate limited",
          message: `More than ${rateLimitPerMinute} requests/minute from this client. Retry in ${retryAfter}s.`,
        });
        return;
      }
      const started = performance.now();
      res.once("finish", () => metrics.record(performance.now() - started));
      void (curator ? curatorRequest(req, res, curator) : Promise.resolve(mcpHandler(req, res))).catch((err) => {
        console.error("[amira] http request error:", err);
        if (!res.headersSent) sendJson(res, 500, { error: "internal error" });
      });
      return;
    }
    sendJson(res, 404, { error: "not found", mcp_endpoint: MCP_PATH });
  };

  return { listener, close: () => mcpEntry.close(), limiter, metrics };
}
