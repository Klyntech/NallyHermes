
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ToolContext, ToolDefinition, ToolResult, ToolName } from "./types.js";
import { Workspace } from "./workspace.js";
import { assertToolAllowed, denyCommandReason, type ToolPolicy } from "./policy.js";
import type { EgressGateway } from "./egress.js";

const execFileAsync = promisify(execFile);

type ExecFailure = Error & { stdout?: string; stderr?: string; code?: number | string; killed?: boolean };

export function createTools(workspace: Workspace, policy: ToolPolicy, egress?: EgressGateway): ToolDefinition[] {
  const definitions: ToolDefinition[] = [
    {
      name: "list_files",
      description: "List files and directories within the current session workspace.",
      execute: async (input) => run("list_files", policy, async () => ({ ok: true, output: await workspace.list(stringInput(input, "path", ".")) }))
    },
    {
      name: "read_file",
      description: "Read a UTF-8 text file within the current session workspace.",
      execute: async (input) => run("read_file", policy, async () => ({ ok: true, output: await workspace.read(stringInput(input, "path")) }))
    },
    {
      name: "write_file",
      description: "Write a bounded UTF-8 text file within the current session workspace. Empty content is allowed.",
      execute: async (input) =>
        run("write_file", policy, async () => {
          await workspace.write(stringInput(input, "path"), stringInput(input, "content", undefined, true));
          return { ok: true, output: { written: true } };
        })
    },
    {
      name: "run_command",
      description:
        "Run one bounded command in the session workspace. Disabled unless NALLPUTER_ALLOW_COMMANDS=true. Prefer http_fetch for network.",
      execute: async (input, context) =>
        run("run_command", policy, async () => {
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
            if (failure.killed) {
              return { ok: false, error: `Command timed out after ${policy.shellTimeoutMs}ms` };
            }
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
        "HTTPS request via the egress gateway (allowlisted hosts only). Optional credential slot injects a Bearer token outside the workspace. Body and headers never include vault secrets.",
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
            output: {
              status: result.status,
              host: result.host,
              headers: result.headers,
              body: result.body
            }
          };
          if (!result.ok && result.error) toolResult.error = result.error;
          return toolResult;
        })
    }
  ];
  return definitions;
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
