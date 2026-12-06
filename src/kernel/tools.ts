import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ToolContext, ToolDefinition, ToolResult, ToolName } from "./types.js";
import { Workspace } from "./workspace.js";
import { assertToolAllowed, denyCommandReason, type ToolPolicy } from "./policy.js";

const execFileAsync = promisify(execFile);

type ExecFailure = Error & { stdout?: string; stderr?: string; code?: number | string; killed?: boolean };

export function createTools(workspace: Workspace, policy: ToolPolicy): ToolDefinition[] {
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
        "Run one bounded command in the session workspace. Disabled unless NALLPUTER_ALLOW_COMMANDS=true (or NALLPUTER_ENABLE_SHELL=true).",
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
              // Do not hand the service's own environment (tokens, keys) to commands the model writes.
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
