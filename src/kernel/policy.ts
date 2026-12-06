
import type { ToolName } from "./types.js";

export type ToolPolicy = {
  allowedTools: ReadonlySet<ToolName>;
  shellTimeoutMs: number;
  maxCommandOutputBytes: number;
  maxToolCallsPerTurn: number;
  maxWorkspaceBytes: number;
  denyCommandPatterns: readonly RegExp[];
};

function flag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const v = value.trim().toLowerCase();
  if (v === "true" || v === "1" || v === "yes" || v === "on") return true;
  if (v === "false" || v === "0" || v === "no" || v === "off") return false;
  return fallback;
}

function intEnv(name: string, fallback: number, min: number, max: number, environment: NodeJS.ProcessEnv): number {
  const requested = Number(environment[name] ?? fallback);
  if (!Number.isFinite(requested)) return fallback;
  return Math.min(Math.max(Math.trunc(requested), min), max);
}

export const DEFAULT_DENY_COMMAND_PATTERNS: readonly RegExp[] = [
  /169\.254\.169\.254/i,
  /metadata\.google/i,
  /\/var\/run\/docker\.sock/i,
  /curl\s+.*\|\s*(sh|bash)/i,
  /wget\s+.*\|\s*(sh|bash)/i,
  /rm\s+-rf\s+\/(?:\s|$)/i
];

/**
 * NALLPUTER_ALLOW_WRITES (default true)
 * NALLPUTER_ALLOW_COMMANDS (default false) / NALLPUTER_ENABLE_SHELL
 * NALLPUTER_ALLOW_HTTP_FETCH (default false) — also requires egress enabled + allowlist
 * NALLPUTER_SHELL_TIMEOUT_MS, NALLPUTER_MAX_TOOL_CALLS, NALLPUTER_MAX_WORKSPACE_BYTES
 */
export function defaultPolicy(environment: NodeJS.ProcessEnv = process.env): ToolPolicy {
  const allowed = new Set<ToolName>(["list_files", "read_file"]);
  if (flag(environment.NALLPUTER_ALLOW_WRITES, true)) allowed.add("write_file");
  if (flag(environment.NALLPUTER_ALLOW_COMMANDS, false) || environment.NALLPUTER_ENABLE_SHELL === "true") {
    allowed.add("run_command");
  }
  if (flag(environment.NALLPUTER_ALLOW_HTTP_FETCH, false) || flag(environment.NALLPUTER_EGRESS_ENABLED, false)) {
    // Enabling egress implies the http_fetch tool is available; policy still checks gateway.
    allowed.add("http_fetch");
  }
  return {
    allowedTools: allowed,
    shellTimeoutMs: intEnv("NALLPUTER_SHELL_TIMEOUT_MS", 10_000, 1_000, 120_000, environment),
    maxCommandOutputBytes: intEnv("NALLPUTER_MAX_COMMAND_OUTPUT_BYTES", 200_000, 1_000, 2_000_000, environment),
    maxToolCallsPerTurn: intEnv("NALLPUTER_MAX_TOOL_CALLS", 8, 1, 32, environment),
    maxWorkspaceBytes: intEnv("NALLPUTER_MAX_WORKSPACE_BYTES", 512 * 1024 * 1024, 1_000_000, 50 * 1024 * 1024 * 1024, environment),
    denyCommandPatterns: DEFAULT_DENY_COMMAND_PATTERNS
  };
}

export function assertToolAllowed(policy: ToolPolicy, name: ToolName): void {
  if (!policy.allowedTools.has(name)) throw new Error(`Tool is not allowed by the active policy: ${name}`);
}

export function denyCommandReason(policy: ToolPolicy, command: string): string | null {
  for (const pattern of policy.denyCommandPatterns) {
    if (pattern.test(command)) return `Command blocked by policy pattern: ${pattern.source}`;
  }
  return null;
}
