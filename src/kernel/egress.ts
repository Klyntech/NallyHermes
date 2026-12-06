
/**
 * Egress gateway: the only supported outbound network path for tools.
 * Default deny. Hosts must match the allowlist. Credentials are injected
 * here from the vault and never returned in tool output.
 */

import { CredentialVault } from "./vault.js";

export type EgressPolicy = {
  enabled: boolean;
  allowlist: readonly string[];
  timeoutMs: number;
  maxResponseBytes: number;
};

export type EgressRequest = {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** Vault slot name; injects Authorization: Bearer <secret> when set. */
  credential?: string;
};

export type EgressResult = {
  ok: boolean;
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  error?: string;
  /** Host that was contacted (for audit). */
  host?: string;
};

function flag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const v = value.trim().toLowerCase();
  if (v === "true" || v === "1" || v === "yes" || v === "on") return true;
  if (v === "false" || v === "0" || v === "no" || v === "off") return false;
  return fallback;
}

function intEnv(name: string, fallback: number, min: number, max: number, env: NodeJS.ProcessEnv): number {
  const requested = Number(env[name] ?? fallback);
  if (!Number.isFinite(requested)) return fallback;
  return Math.min(Math.max(Math.trunc(requested), min), max);
}

/**
 * NALLPUTER_EGRESS_ENABLED=false (default) — http_fetch denied
 * NALLPUTER_EGRESS_ALLOWLIST=api.github.com,*.googleapis.com  (comma list; * prefix suffix ok)
 * NALLPUTER_EGRESS_TIMEOUT_MS=15000
 * NALLPUTER_EGRESS_MAX_BYTES=500000
 */
export function defaultEgressPolicy(environment: NodeJS.ProcessEnv = process.env): EgressPolicy {
  const raw = environment.NALLPUTER_EGRESS_ALLOWLIST ?? "";
  const allowlist = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return {
    enabled: flag(environment.NALLPUTER_EGRESS_ENABLED, false),
    allowlist,
    timeoutMs: intEnv("NALLPUTER_EGRESS_TIMEOUT_MS", 15_000, 1_000, 120_000, environment),
    maxResponseBytes: intEnv("NALLPUTER_EGRESS_MAX_BYTES", 500_000, 1_000, 5_000_000, environment)
  };
}

/** Match host against allowlist entries. Supports exact and *.example.com. */
export function hostAllowed(host: string, allowlist: readonly string[]): boolean {
  const h = host.toLowerCase();
  if (!h || h === "localhost" || h.endsWith(".localhost") || h === "127.0.0.1" || h === "::1") {
    return false;
  }
  // Block link-local / metadata always.
  if (h === "169.254.169.254" || h.startsWith("metadata.")) return false;
  for (const entry of allowlist) {
    if (entry.startsWith("*.")) {
      const suffix = entry.slice(1); // .example.com
      if (h === entry.slice(2) || h.endsWith(suffix)) return true;
    } else if (h === entry) {
      return true;
    }
  }
  return false;
}

export class EgressGateway {
  constructor(
    private readonly policy: EgressPolicy,
    private readonly vault: CredentialVault = new CredentialVault()
  ) {}

  async fetch(request: EgressRequest): Promise<EgressResult> {
    if (!this.policy.enabled) {
      return { ok: false, error: "Egress is disabled (NALLPUTER_EGRESS_ENABLED=false)." };
    }
    if (this.policy.allowlist.length === 0) {
      return { ok: false, error: "Egress allowlist is empty (set NALLPUTER_EGRESS_ALLOWLIST)." };
    }

    let parsed: URL;
    try {
      parsed = new URL(request.url);
    } catch {
      return { ok: false, error: "Invalid URL." };
    }
    if (parsed.protocol !== "https:") {
      return { ok: false, error: "Only https URLs are allowed." };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: "URL userinfo is not allowed." };
    }
    if (!hostAllowed(parsed.hostname, this.policy.allowlist)) {
      return { ok: false, error: `Host not on egress allowlist: ${parsed.hostname}`, host: parsed.hostname };
    }

    const method = (request.method ?? "GET").toUpperCase();
    if (!["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].includes(method)) {
      return { ok: false, error: `Method not allowed: ${method}` };
    }

    const headers: Record<string, string> = {};
    if (request.headers) {
      for (const [k, v] of Object.entries(request.headers)) {
        const key = k.toLowerCase();
        // Never let the model set Authorization directly — use credential slots.
        if (key === "authorization" || key === "cookie" || key === "proxy-authorization") continue;
        headers[k] = v;
      }
    }

    if (request.credential) {
      const secret = this.vault.get(request.credential);
      if (!secret) {
        return { ok: false, error: `Unknown or empty credential slot: ${request.credential}`, host: parsed.hostname };
      }
      headers.Authorization = `Bearer ${secret}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.policy.timeoutMs);
    try {
      const init: RequestInit = {
        method,
        headers,
        signal: controller.signal,
        redirect: "error"
      };
      if (method !== "GET" && method !== "HEAD" && request.body !== undefined) {
        init.body = request.body;
      }
      const response = await fetch(parsed.toString(), init);
      const buf = Buffer.from(await response.arrayBuffer());
      if (buf.byteLength > this.policy.maxResponseBytes) {
        return {
          ok: false,
          status: response.status,
          error: `Response exceeds ${this.policy.maxResponseBytes} byte limit`,
          host: parsed.hostname
        };
      }
      const outHeaders: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        if (key.toLowerCase() === "set-cookie") return;
        outHeaders[key] = value;
      });
      const result: EgressResult = {
        ok: response.ok,
        status: response.status,
        headers: outHeaders,
        body: buf.toString("utf8"),
        host: parsed.hostname
      };
      if (!response.ok) result.error = `HTTP ${response.status}`;
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: message, host: parsed.hostname };
    } finally {
      clearTimeout(timer);
    }
  }

  info(): Record<string, unknown> {
    return {
      enabled: this.policy.enabled,
      allowlist: [...this.policy.allowlist],
      timeoutMs: this.policy.timeoutMs,
      maxResponseBytes: this.policy.maxResponseBytes,
      vaultSlots: this.vault.slots()
    };
  }
}
