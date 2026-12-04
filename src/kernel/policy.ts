import type { ToolName } from "./types.js";

export type ToolPolicy = {
  allowedTools: ReadonlySet<ToolName>;
  shellTimeoutMs: number;
  maxCommandOutputBytes: number;
};

function flag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const v = value.trim().toLowerCase();
  if (v === "true" || v === "1" || v === "yes" || v === "on") return true;
  if (v === "false" || v === "0" || v === "no" || v === "off") return false;
  return fallback;
}

/**
 * Environment switches:
 *   NALLPUTER_ALLOW_WRITES   (default true)   enables write_file
 *   NALLPUTER_ALLOW_COMMANDS (default false)  enables run_command; the older NALLPUTER_ENABLE_SHELL=true also works
 *   NALLPUTER_SHELL_TIMEOUT_MS (default 10000, clamped to 1000-120000)
 */
export function defaultPolicy(environment = process.env): ToolPolicy {
  const allowed = new Set<ToolName>(["list_files", "read_file"]);
  if (flag(environment.NALLPUTER_ALLOW_WRITES, true)) allowed.add("write_file");
  if (flag(environment.NALLPUTER_ALLOW_COMMANDS, false) || environment.NALLPUTER_ENABLE_SHELL === "true") {
    allowed.add("run_command");
  }
  const requested = Number(environment.NALLPUTER_SHELL_TIMEOUT_MS ?? 10_000);
  const shellTimeoutMs = Number.isFinite(requested) ? Math.min(Math.max(requested, 1_000), 120_000) : 10_000;
  return {
    allowedTools: allowed,
    shellTimeoutMs,
    maxCommandOutputBytes: 200_000
  };
}

export function assertToolAllowed(policy: ToolPolicy, name: ToolName): void {
  if (!policy.allowedTools.has(name)) throw new Error(`Tool is not allowed by the active policy: ${name}`);
}
