import { z } from "zod";
import type { ChatCompletionMessageParam } from "openai/resources/index.js";
import { searchWeb } from "./tools/web.js";
import { fetchUrl, memoryTool } from "./tools/extended.js";
import type { ProgressEvent, ToolProgressReporter } from "./progress.js";
import { classifyFailure } from "./failure.js";
import { callGitHubOperation, getGitHubOperation, listGitHubOperations } from "../connectors/github.js";
import { callV22Operation, getV22Operation, listV22Operations, type V22Connector } from "../connectors/v22.js";
import { gateWriteOrPending } from "./approvals.js";
import { creepyBrowse, isCreepyCrawleyConfigured } from "./tools/creepyCrawley.js";

export interface ToolCallInput {
  id: string;
  type: string;
  function: { name: string; arguments: string };
}

const dispatcherSchema = z
  .object({
    operation: z.enum(["list_operations", "get_operation", "call_operation"]),
    name: z.string().trim().max(100).optional(),
    arguments: z.record(z.string(), z.unknown()).optional(),
    approved: z.boolean().optional()
  })
  .strict();

const schemas = {
  web_search: z
    .object({
      query: z.string().trim().min(1).max(400),
      max_results: z.number().int().min(1).max(10).optional(),
      depth: z.enum(["basic", "advanced"]).optional(),
      research: z.boolean().optional(),
      topic: z.enum(["general", "news"]).optional(),
      include_domains: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
      exclude_domains: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
      time_range: z.enum(["day", "week", "month", "year"]).optional(),
      prefer_text: z.boolean().optional(),
      exclude_video: z.boolean().optional(),
      boost_domains: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
      demote_domains: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
      relevance_mode: z.enum(["balanced", "strict"]).optional()
    })
    .strict(),
  fetch: z.object({ url: z.string().url().max(2048) }).strict(),
  browse: z
    .object({
      actions: z
        .array(
          z
            .object({
              type: z.string().trim().min(1).max(40),
              url: z.string().max(2048).optional(),
              selector: z.string().max(500).optional(),
              text: z.string().max(4000).optional(),
              key: z.string().max(40).optional(),
              ms: z.number().int().min(0).max(60_000).optional(),
              timeout_ms: z.number().int().min(0).max(60_000).optional(),
              state: z.string().max(40).optional(),
              tab: z.number().int().min(0).max(3).optional(),
              clear: z.boolean().optional(),
              full_page: z.boolean().optional()
            })
            .strict()
        )
        .min(1)
        .max(12),
      session_id: z.string().trim().min(1).max(128).optional()
    })
    .strict(),
  file_io: z
    .object({
      operation: z.enum(["list", "read", "write"]),
      path: z.string().trim().min(1).max(500).optional(),
      content: z.string().max(200_000).optional(),
      session_id: z.string().trim().min(1).max(128).optional()
    })
    .strict(),
  bash: z
    .object({
      command: z.string().trim().min(1).max(2000),
      session_id: z.string().trim().min(1).max(128).optional()
    })
    .strict(),
  memory: z
    .object({
      operation: z.enum(["recall", "remember", "forget", "update"]),
      content: z.string().max(4000).optional(),
      id: z.string().max(100).optional(),
      query: z.string().max(1000).optional(),
      kind: z.enum(["fact", "preference", "project", "commitment", "entity", "episode"]).optional(),
      subject: z.string().max(200).optional(),
      predicate: z.string().max(200).optional(),
      object: z.string().max(500).optional(),
      confidence: z.number().int().min(0).max(100).optional(),
      expires_at: z.string().max(64).optional(),
      confirmed_sensitive: z.boolean().optional()
    })
    .strict(),
  github: dispatcherSchema,
  notion: dispatcherSchema,
  gmail: dispatcherSchema
};

function parseToolArguments(toolName: string, raw: string): Record<string, unknown> {
  const schema = schemas[toolName as keyof typeof schemas];
  if (!schema) throw new Error(`Unknown tool: ${toolName}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || "{}");
  } catch {
    throw new Error(`Invalid JSON arguments for ${toolName}`);
  }
  return schema.parse(parsed) as Record<string, unknown>;
}

async function runDispatcher(
  provider: "github" | V22Connector,
  args: Record<string, unknown>,
  approved: boolean
): Promise<unknown> {
  const operation = String(args.operation);
  if (provider === "github") {
    if (operation === "list_operations") return listGitHubOperations();
    if (operation === "get_operation") {
      if (typeof args.name !== "string") throw new Error("name is required for get_operation");
      return getGitHubOperation(args.name);
    }
    if (operation === "call_operation") {
      if (typeof args.name !== "string") throw new Error("name is required for call_operation");
      return callGitHubOperation(args.name, (args.arguments as Record<string, unknown>) ?? {}, approved);
    }
    throw new Error(`Unknown github operation: ${operation}`);
  }
  if (operation === "list_operations") return listV22Operations(provider);
  if (operation === "get_operation") {
    if (typeof args.name !== "string") throw new Error("name is required for get_operation");
    return getV22Operation(provider, args.name);
  }
  if (operation === "call_operation") {
    if (typeof args.name !== "string") throw new Error("name is required for call_operation");
    return callV22Operation(provider, args.name, (args.arguments as Record<string, unknown>) ?? {}, approved);
  }
  throw new Error(`Unknown ${provider} operation: ${operation}`);
}

/** Map file_io → NallPuter kernel ops. */
async function fileIoViaNallputer(
  args: Record<string, unknown>,
  approved: boolean,
  onProgress?: ToolProgressReporter
): Promise<unknown> {
  const operation = String(args.operation);
  const path = typeof args.path === "string" ? args.path : operation === "list" ? "." : undefined;
  const sessionId = typeof args.session_id === "string" ? args.session_id : undefined;
  await onProgress?.({
    type: "tool_progress",
    tool: "file_io",
    stage: "file_processing",
    operation,
    path: path ?? ""
  });

  if (operation === "list") {
    return callV22Operation(
      "nallputer",
      "list_workspace",
      { path: path ?? ".", session_id: sessionId },
      approved
    );
  }
  if (operation === "read") {
    if (!path) throw new Error("path is required for file_io read");
    return callV22Operation("nallputer", "read_file", { path, session_id: sessionId }, approved);
  }
  if (operation === "write") {
    if (!path) throw new Error("path is required for file_io write");
    if (typeof args.content !== "string") throw new Error("content is required for file_io write");
    return callV22Operation(
      "nallputer",
      "write_file",
      { path, content: args.content, session_id: sessionId },
      true // approval already handled by gateWriteOrPending
    );
  }
  throw new Error(`Unsupported file_io operation: ${operation}`);
}

async function runCommandViaNallputer(args: Record<string, unknown>): Promise<unknown> {
  const command = String(args.command);
  const sessionId = typeof args.session_id === "string" ? args.session_id : undefined;
  return callV22Operation(
    "nallputer",
    "run_command", // kernel op name (tool is exposed as bash)
    { command, session_id: sessionId },
    true // approval already handled by gate
  );
}

export async function executeToolCall(
  telegramId: string,
  call: ToolCallInput,
  options?: {
    onProgress?: (event: ProgressEvent) => Promise<void> | void;
    approved?: boolean;
    allowedTools?: string[] | null;
    allowMutations?: boolean;
    resumeRequest?: string;
  }
): Promise<ChatCompletionMessageParam> {
  const onProgress = options?.onProgress;
  const approved = Boolean(options?.approved);
  const toolName = call.function.name;

  if (options?.allowedTools && !options.allowedTools.includes(toolName)) {
    return {
      role: "tool",
      tool_call_id: call.id,
      content: JSON.stringify({ error: "This tool is not allowed for the current workflow." })
    };
  }

  try {
    const args = parseToolArguments(toolName, call.function.arguments);

    if (options?.allowMutations === false && !isReadOnlyCall(call)) {
      return {
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify({
          error: "This workflow cannot perform mutations automatically. User confirmation is required before this action."
        })
      };
    }

    // Universal write gate (skip when already approved via keyboard)
    if (!approved) {
      const gate = await gateWriteOrPending({
        telegramId,
        toolName,
        args,
        alreadyApproved: approved,
        resumeRequest: options?.resumeRequest
      });
      if (gate?.status === "needs_approval") {
        await onProgress?.({
          type: "tool_progress",
          tool: toolName as "bash" | "file_io" | "memory" | "github" | "notion" | "gmail" | "web_search",
          stage: "approval_required",
          pending_id: gate.pending_id,
          summary: gate.summary,
          provider: toolName,
          operation: toolName === "bash" ? "bash" : String(args.operation ?? toolName)
        });
        return {
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(gate)
        };
      }
    }

    await onProgress?.({ type: "tool_start", tool: toolName, args });

    const reportToolProgress: ToolProgressReporter = async (event) => {
      await onProgress?.(event);
    };

    let result: unknown;

    switch (toolName) {
      case "web_search":
        result = await searchWeb(args as Parameters<typeof searchWeb>[0], reportToolProgress);
        break;
      case "fetch":
        result = await fetchUrl(args as { url: string }, reportToolProgress);
        break;
      case "browse": {
        if (!isCreepyCrawleyConfigured()) {
          throw new Error(
            "Browse requires Creepy Crawley (CREEPY_CRAWLEY_API_KEY). Playwright must be enabled on that service."
          );
        }
        await onProgress?.({
          type: "tool_progress",
          tool: "browse",
          stage: "browse_running",
          actionCount: Array.isArray(args.actions) ? args.actions.length : 0
        });
        result = await creepyBrowse({
          actions: (args.actions as Array<Record<string, unknown>>).map((a) => ({
            type: String(a.type),
            url: typeof a.url === "string" ? a.url : undefined,
            selector: typeof a.selector === "string" ? a.selector : undefined,
            text: typeof a.text === "string" ? a.text : undefined,
            key: typeof a.key === "string" ? a.key : undefined,
            ms: typeof a.ms === "number" ? a.ms : undefined,
            timeout_ms: typeof a.timeout_ms === "number" ? a.timeout_ms : undefined,
            state: typeof a.state === "string" ? a.state : undefined,
            tab: typeof a.tab === "number" ? a.tab : undefined,
            clear: typeof a.clear === "boolean" ? a.clear : undefined,
            full_page: typeof a.full_page === "boolean" ? a.full_page : undefined
          })),
          session_id: typeof args.session_id === "string" ? args.session_id : undefined
        });
        break;
      }
      case "file_io":
        result = await fileIoViaNallputer(args, approved, reportToolProgress);
        break;
      case "bash":
        await onProgress?.({
          type: "tool_progress",
          tool: "bash",
          stage: "command_running"
        } as ProgressEvent);
        result = await runCommandViaNallputer(args);
        break;
      case "memory":
        result = await memoryTool(telegramId, args as Parameters<typeof memoryTool>[1], reportToolProgress);
        break;
      case "github":
        result = await runDispatcher("github", args, approved);
        break;
      case "notion":
        result = await runDispatcher("notion", args, approved);
        break;
      case "gmail":
        result = await runDispatcher("gmail", args, approved);
        break;
      default:
        throw new Error(`Unknown tool: ${toolName}`);
    }

    await onProgress?.({ type: "tool_complete", tool: toolName });
    return {
      role: "tool",
      tool_call_id: call.id,
      content: JSON.stringify(result ?? null)
    };
  } catch (error) {
    await onProgress?.({ type: "tool_error", tool: toolName });
    const message = error instanceof Error ? error.message : String(error);
    const failure = classifyFailure(message);
    return {
      role: "tool",
      tool_call_id: call.id,
      content: JSON.stringify({ error: message, failure })
    };
  }
}

export function isReadOnlyCall(call: ToolCallInput): boolean {
  try {
    const args = parseToolArguments(call.function.name, call.function.arguments);
    switch (call.function.name) {
      case "web_search":
      case "fetch":
      case "browse":
        return true;
      case "file_io":
        return args.operation === "list" || args.operation === "read";
      case "bash":
        return false;
      case "memory":
        return args.operation === "recall";
      case "github":
        if (args.operation === "list_operations" || args.operation === "get_operation") return true;
        if (args.operation === "call_operation" && typeof args.name === "string") {
          try {
            return getGitHubOperation(args.name).readOnly;
          } catch {
            return false;
          }
        }
        return false;
      case "notion":
      case "gmail":
        if (args.operation === "list_operations" || args.operation === "get_operation") return true;
        if (args.operation === "call_operation" && typeof args.name === "string") {
          try {
            return getV22Operation(call.function.name, args.name).readOnly;
          } catch {
            return false;
          }
        }
        return false;
      default:
        return false;
    }
  } catch {
    return false;
  }
}


export async function executeToolCalls(
  calls: ToolCallInput[],
  telegramId: string,
  onProgress?: (event: ProgressEvent) => Promise<void> | void,
  allowedTools?: string[] | null,
  allowMutations?: boolean,
  resumeRequest?: string
): Promise<ChatCompletionMessageParam[]> {
  return Promise.all(
    calls.map((call) =>
      executeToolCall(telegramId, call, {
        onProgress,
        allowedTools: allowedTools ?? null,
        allowMutations,
        resumeRequest
      })
    )
  );
}


/**
 * Host-side resume after Allow / Always Allow.
 * Runs any gated tool with approved=true so the gate is skipped.
 * Covers file_io, bash, memory, github, notion, gmail — not only file_io.
 */
export async function executeApprovedPendingTool(
  telegramId: string,
  toolName: string,
  args: Record<string, unknown>
): Promise<unknown> {
  const cleaned: Record<string, unknown> = { ...args };
  delete cleaned.tool;
  delete cleaned.__resume_request;
  delete cleaned.approved;

  const message = await executeToolCall(
    telegramId,
    {
      id: `approved_${Date.now()}`,
      type: "function",
      function: {
        name: toolName,
        arguments: JSON.stringify(cleaned)
      }
    },
    { approved: true }
  );

  if (message.role !== "tool" || typeof message.content !== "string") {
    return message;
  }
  try {
    return JSON.parse(message.content);
  } catch {
    return { raw: message.content };
  }
}
