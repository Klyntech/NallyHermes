import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import type { NallPuter } from "./kernel/computer.js";
import { InvalidSessionIdError, SessionNotFoundError } from "./kernel/sessions.js";
import type { ComputerResponse, ToolName } from "./kernel/types.js";

const MAX_BODY_BYTES = 1_000_000;
const BODY_TIMEOUT_MS = 15_000;
const TOOL_NAMES: readonly ToolName[] = ["file_io", "bash", "http_fetch"];

export type HttpOptions = {
  /** Bearer token required on every /v1 route. */
  token?: string | undefined;
  /** Serve /v1 without a token. For local development only. */
  allowNoAuth?: boolean | undefined;
  version?: string | undefined;
};

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly code: string = "error") {
    super(message);
    this.name = "HttpError";
  }
}

/** Constant-time comparison (both sides are hashed so lengths match). */
export function tokensMatch(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isToolName(value: unknown): value is ToolName {
  return typeof value === "string" && (TOOL_NAMES as readonly string[]).includes(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** The server's absolute workspace path is an implementation detail; do not send it to clients. */
function publicResponse(response: ComputerResponse): unknown {
  const { id, createdAt, updatedAt, events, state, snapshotId } = response.session;
  const session: Record<string, unknown> = { id, createdAt, updatedAt, events };
  if (state) session.state = state;
  if (snapshotId) session.snapshotId = snapshotId;
  return { session, message: response.message, toolResults: response.toolResults };
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    const timer = setTimeout(() => reject(new HttpError(408, "Request body timed out.", "timeout")), BODY_TIMEOUT_MS);
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      clearTimeout(timer);
      if (tooLarge) {
        reject(new HttpError(413, "Request body too large.", "too_large"));
        return;
      }
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolveBody({});
        return;
      }
      try {
        const parsed: unknown = JSON.parse(raw);
        if (!isRecord(parsed)) throw new Error("not an object");
        resolveBody(parsed);
      } catch {
        reject(new HttpError(400, "Body must be a JSON object.", "bad_json"));
      }
    });
    req.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function errorResponse(error: unknown): { status: number; body: unknown } {
  if (error instanceof HttpError) return { status: error.status, body: { error: error.message, code: error.code } };
  if (error instanceof InvalidSessionIdError) return { status: 400, body: { error: error.message, code: "bad_session_id" } };
  if (error instanceof SessionNotFoundError) return { status: 404, body: { error: error.message, code: "session_not_found" } };
  if (error instanceof Error) {
    if (/is suspended/i.test(error.message)) {
      return { status: 409, body: { error: error.message, code: "session_suspended" } };
    }
    if (/is destroyed/i.test(error.message)) {
      return { status: 410, body: { error: error.message, code: "session_destroyed" } };
    }
  }
  console.error("NallPuter internal error:", error);
  return { status: 500, body: { error: "Internal error.", code: "internal" } };
}

/**
 * HTTP front end.
 *   GET  /health            open; no paths or secrets
 *   GET  /v1/tools          bearer; tool catalog with enabled flags
 *   POST /v1/tool           bearer; {name, input?, sessionId?}
 *   POST /v1/handle         bearer; {message, sessionId?}
 * (/tool, /handle and /tools are accepted as aliases.) Without a configured token every /v1 route
 * answers 503 unless allowNoAuth is set.
 */
export function createNallPuterServer(computer: NallPuter, options: HttpOptions = {}): Server {
  const startedAt = Date.now();

  const authorize = (req: IncomingMessage): void => {
    if (options.token) {
      const header = req.headers.authorization ?? "";
      const given = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
      if (!given || !tokensMatch(given, options.token)) {
        throw new HttpError(401, "Invalid or missing bearer token.", "unauthorized");
      }
      return;
    }
    if (!options.allowNoAuth) {
      throw new HttpError(503, "NALLPUTER_TOKEN is not set on the server, so it refuses to serve /v1.", "auth_not_configured");
    }
  };

  const route = async (req: IncomingMessage): Promise<{ status: number; body: unknown }> => {
    const path = (req.url ?? "/").split("?")[0] ?? "/";

    if (req.method === "GET" && (path === "/health" || path === "/")) {
      return {
        status: 200,
        body: {
          status: "ok",
          service: "nallputer",
          version: options.version ?? "0.1.0",
          auth: Boolean(options.token),
          uptimeSec: Math.round((Date.now() - startedAt) / 1000),
          policy: computer.policyInfo()
        }
      };
    }

    authorize(req);

    if (req.method === "GET" && (path === "/v1/tools" || path === "/tools")) {
      return { status: 200, body: { tools: computer.toolCatalog() } };
    }

    if (req.method === "POST" && (path === "/v1/identity" || path === "/identity")) {
      const body = await readJsonBody(req);
      const sessionId = optionalString(body.sessionId);
      if (!sessionId) throw new HttpError(400, "sessionId is required", "bad_request");
      // Ensure session exists (create-on-first-use).
      await computer.runTool({ sessionId, name: "file_io", input: { action: "list", path: "." } });
      const identity = computer.issueIdentity(sessionId);
      if (!identity) {
        throw new HttpError(503, "Identity issuer not configured (set NALLPUTER_IDENTITY_SECRET or NALLPUTER_TOKEN).", "identity_unavailable");
      }
      return { status: 200, body: { sessionId: identity.sessionId, exp: identity.exp, token: identity.token } };
    }

    if (req.method === "POST" && (path === "/v1/handle" || path === "/handle")) {
      const body = await readJsonBody(req);
      const message = optionalString(body.message);
      if (!message) throw new HttpError(400, "message is required", "bad_request");
      const sessionId = optionalString(body.sessionId);
      const response = await computer.handle(sessionId ? { sessionId, message } : { message });
      return { status: 200, body: publicResponse(response) };
    }

    if (req.method === "POST" && (path === "/v1/tool" || path === "/tool")) {
      const body = await readJsonBody(req);
      const name = body.name;
      if (!isToolName(name)) {
        throw new HttpError(400, "name must be file_io | bash | http_fetch", "bad_tool");
      }
      const input = isRecord(body.input) ? body.input : {};
      const sessionId = optionalString(body.sessionId);
      const response = await computer.runTool(sessionId ? { name, input, sessionId } : { name, input });
      return { status: 200, body: publicResponse(response) };
    }

    if (req.method === "POST" && (path === "/v1/snapshot" || path === "/snapshot")) {
      const body = await readJsonBody(req);
      const sessionId = optionalString(body.sessionId);
      if (!sessionId) throw new HttpError(400, "sessionId is required", "bad_request");
      const result = await computer.snapshot(sessionId);
      return { status: 200, body: result };
    }

    if (req.method === "POST" && (path === "/v1/suspend" || path === "/suspend")) {
      const body = await readJsonBody(req);
      const sessionId = optionalString(body.sessionId);
      if (!sessionId) throw new HttpError(400, "sessionId is required", "bad_request");
      const session = await computer.suspend(sessionId);
      return { status: 200, body: { session } };
    }

    if (req.method === "POST" && (path === "/v1/resume" || path === "/resume")) {
      const body = await readJsonBody(req);
      const sessionId = optionalString(body.sessionId);
      if (!sessionId) throw new HttpError(400, "sessionId is required", "bad_request");
      const session = await computer.resume(sessionId);
      return { status: 200, body: { session } };
    }

    throw new HttpError(404, "Not found.", "not_found");
  };


  const server = createServer((req, res) => {
    route(req)
      .then(({ status, body }) => sendJson(res, status, body))
      .catch((error: unknown) => {
        const { status, body } = errorResponse(error);
        sendJson(res, status, body);
      });
  });

  // Render's load balancer keeps connections open for a while; stay above its idle timeout.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 60_000;
  return server;
}
