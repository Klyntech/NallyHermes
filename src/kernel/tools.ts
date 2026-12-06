
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ToolContext, ToolDefinition, ToolResult, ToolName } from "./types.js";
import { Workspace } from "./workspace.js";
import { assertToolAllowed, denyCommandReason, writesAllowed, type ToolPolicy } from "./policy.js";
import type { EgressGateway } from "./egress.js";

const execFileAsync = promisify(execFile);
type ExecFailure = Error & { stdout?: string; stderr?: string; code?: number | string; killed?: boolean };

const FILE_IO_ACTIONS = new Set(["read", "write", "create", "edit", "mkdir", "delete", "grep", "list"]);

export function createTools(workspace: Workspace, policy: ToolPolicy, egress?: EgressGateway): ToolDefinition[] {
  return [
    {
      name: "file_io",
      description:
        "Filesystem tool (OpenNally-compatible). action: read | write | create | edit | mkdir | delete | grep | list. " +
        "Fields: path, content, old_text, new_text, pattern, replace_all, max_chars, max_matches.",
      execute: async (input) => run("file_io", policy, async () => executeFileIo(workspace, input))
    },
    {
      name: "bash",
      description:
        "Run one bounded shell command in the session workspace (OpenNally-compatible). " +
        "Disabled unless NALLPUTER_ALLOW_COMMANDS=true. Prefer http_fetch for network.",
      execute: async (input, context) =>
        run("bash", policy, async () => {
          const command = stringInput(input, "command");
          const denied = denyCommandReason(policy, command);
          if (denied) return { ok: false, error: denied };
          try {
            const result = await execFileAsync("/bin/bash", ["-lc", command], {
              cwd: context.workspace,
              timeout: policy.shellTimeoutMs,
              killSignal: "SIGKILL",
              maxBuffer: policy.maxCommandOutputBytes,
              windowsHide: true,
              env: { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", HOME: context.workspace, LANG: "C.UTF-8" }
            });
            return { ok: true, output: { stdout: result.stdout, stderr: result.stderr, exitCode: 0 } };
          } catch (error) {
            const failure = error as ExecFailure;
            if (failure.killed) return { ok: false, error: `Command timed out after ${policy.shellTimeoutMs}ms` };
            return {
              ok: false,
              error: failure.message,
              output: {
                stdout: failure.stdout ?? "",
                stderr: failure.stderr ?? "",
                exitCode: typeof failure.code === "number" ? failure.code : 1
              }
            };
          }
        })
    },
    {
      name: "http_fetch",
      description:
        "HTTPS via egress gateway (allowlisted hosts). Optional credential slot injects Bearer token outside the workspace.",
      execute: async (input) =>
        run("http_fetch", policy, async () => {
          if (!egress) return { ok: false, error: "Egress gateway is not configured." };
          const url = stringInput(input, "url");
          const method = optionalString(input, "method");
          const credential = optionalString(input, "credential");
          const body = optionalString(input, "body");
          let headers: Record<string, string> | undefined;
          if (input.headers && typeof input.headers === "object" && !Array.isArray(input.headers)) {
            headers = {};
            for (const [k, v] of Object.entries(input.headers as Record<string, unknown>)) {
              if (typeof v === "string") headers[k] = v;
            }
          }
          const req: Parameters<EgressGateway["fetch"]>[0] = { url, method: method ?? "GET" };
          if (headers) req.headers = headers;
          if (body !== undefined) req.body = body;
          if (credential) req.credential = credential;
          const result = await egress.fetch(req);
          if (!result.ok && result.status === undefined) {
            return { ok: false, error: result.error ?? "egress failed" };
          }
          const toolResult: ToolResult = {
            ok: result.ok,
            output: { status: result.status, host: result.host, headers: result.headers, body: result.body }
          };
          if (!result.ok && result.error) toolResult.error = result.error;
          return toolResult;
        })
    }
  ];
}

async function executeFileIo(workspace: Workspace, input: Record<string, unknown>): Promise<ToolResult> {
  const action = stringInput(input, "action").toLowerCase();
  if (!FILE_IO_ACTIONS.has(action)) {
    return { ok: false, error: `Unknown action. Use one of: ${[...FILE_IO_ACTIONS].join(" | ")}` };
  }
  const path = stringInput(input, "path", action === "list" || action === "grep" ? "." : undefined);
  const allowWrites = writesAllowed();
  if (["write", "create", "edit", "mkdir", "delete"].includes(action) && !allowWrites) {
    return { ok: false, error: "Writes are disabled (NALLPUTER_ALLOW_WRITES=false)." };
  }

  switch (action) {
    case "read": {
      const maxChars = numberInput(input, "max_chars", 20_000);
      return { ok: true, output: await workspace.read(path, maxChars) };
    }
    case "write": {
      await workspace.write(path, stringInput(input, "content", "", true));
      return { ok: true, output: { written: true, path } };
    }
    case "create": {
      await workspace.create(path, stringInput(input, "content", "", true));
      return { ok: true, output: { created: true, path } };
    }
    case "edit": {
      const result = await workspace.edit(
        path,
        stringInput(input, "old_text"),
        stringInput(input, "new_text", "", true),
        booleanInput(input, "replace_all", false)
      );
      return { ok: true, output: { path, ...result } };
    }
    case "mkdir": {
      await workspace.mkdir(path);
      return { ok: true, output: { mkdir: true, path } };
    }
    case "delete": {
      await workspace.delete(path);
      return { ok: true, output: { deleted: true, path } };
    }
    case "grep": {
      const maxMatches = numberInput(input, "max_matches", 50);
      return { ok: true, output: await workspace.grep(path, stringInput(input, "pattern"), maxMatches) };
    }
    case "list":
      return { ok: true, output: await workspace.list(path) };
    default:
      return { ok: false, error: `Unhandled action: ${action}` };
  }
}

async function run(name: ToolName, policy: ToolPolicy, body: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    assertToolAllowed(policy, name);
    return await body();
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function stringInput(input: Record<string, unknown>, key: string, fallback?: string, allowEmpty = false): string {
  const value = input[key];
  if (value === undefined || value === null) {
    if (fallback !== undefined) return fallback;
    if (allowEmpty) return "";
    throw new Error(`Missing required string field: ${key}`);
  }
  if (typeof value !== "string") throw new Error(`Field ${key} must be a string`);
  if (!allowEmpty && value.length === 0) throw new Error(`Field ${key} must not be empty`);
  return value;
}

function optionalString(input: Record<string, unknown>, key: string): string | undefined {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`Field ${key} must be a string`);
  return value;
}

function numberInput(input: Record<string, unknown>, key: string, fallback: number): number {
  const value = input[key];
  if (value === undefined || value === null) return fallback;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.trunc(n);
}

function booleanInput(input: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = input[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value === "boolean") return value;
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;
  return fallback;
}
