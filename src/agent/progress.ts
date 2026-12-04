export type ToolProgressEvent =
  | { type: "tool_progress"; tool: "web_search"; stage: "search_start" | "approval_required"; queryCount?: number; depth?: string }
  | { type: "tool_progress"; tool: "web_search"; stage: "search_complete"; resultCount: number }
  | { type: "tool_progress"; tool: "fetch"; stage: "fetch_redirect" | "fetch_reading" }
  | { type: "tool_progress"; tool: "file_io"; stage: "file_processing"; operation: string; path: string }
  | { type: "tool_progress"; tool: "memory"; stage: "memory_indexing" | "memory_retrieving" }
  | { type: "tool_progress"; tool: "academic"; stage: "academic_list" | "academic_search" | "academic_get" | "academic_delete" | "academic_rename" }
  | { type: "tool_progress"; tool: "schedule"; stage: "schedule_saving" }
  | { type: "tool_progress"; tool: "github"; stage: "github_working" }
  | { type: "tool_progress"; tool: "notion"; stage: "notion_working" }
  | { type: "tool_progress"; tool: "gmail"; stage: "gmail_working" }
  | { type: "tool_progress"; tool: "nallputer"; stage: "nallputer_working" }
  | { type: "tool_progress"; tool: "calendar"; stage: "calendar_working" }
  | { type: "tool_progress"; tool: "browse"; stage: "browse_running"; actionCount?: number }
  /** Emitted by the universal mutation gate for any write-capable tool. */
  | {
      type: "tool_progress";
      tool: string;
      stage: "approval_required";
      pending_id: string;
      summary: string;
      provider: string;
      operation: string;
    };

export type ToolProgressReporter = (event: ToolProgressEvent) => Promise<void> | void;

export type ProgressEvent =
  | { type: "thinking"; phase: "model" | "between_tools" }
  | { type: "planning" }
  | { type: "plan_created"; stepCount: number }
  | { type: "plan_step_start"; index: number; total: number; task: string }
  | { type: "plan_step_complete"; index: number; total: number }
  | { type: "plan_step_failed"; index: number; total: number }
  | { type: "recovery_retry"; tool: string; attempt: number; maxAttempts: number }
  | { type: "recovery_adjusting" }
  | { type: "verifying" }
  | { type: "information_sufficient" }
  | { type: "memory_start" }
  | { type: "memory_complete" }
  | { type: "memory_error" }
  | { type: "tool_start"; tool: string; args: Record<string, unknown> }
  | ToolProgressEvent
  | { type: "tool_complete"; tool: string }
  | { type: "tool_error"; tool: string }
  | { type: "response_ready" };

export interface ProgressDisplay {
  text: string;
  animateThinking?: boolean;
}

function short(value: unknown, max = 72): string {
  return typeof value === "string"
    ? value.replaceAll("\n", " ").replaceAll("\r", " ").replaceAll("\t", " ").trim().slice(0, max)
    : "";
}

function dispatcherStatus(provider: string, args: Record<string, unknown>): string {
  const operation = String(args.operation ?? "");
  const name = short(args.name, 48);
  if (operation === "list_operations") return `Listing ${provider} operations…`;
  if (operation === "get_operation") return name ? `Inspecting ${provider}: ${name}…` : `Inspecting ${provider} operation…`;
  if (operation === "call_operation") return name ? `Using ${provider}: ${name}…` : `Working with ${provider}…`;
  return `Working with ${provider}…`;
}

function toolStatus(tool: string, args: Record<string, unknown>): string {
  switch (tool) {
    case "web_search":
      return "Searching the web…";
    case "fetch": {
      try {
        return `Reading ${new URL(String(args.url)).hostname}…`;
      } catch {
        return "Reading a webpage…";
      }
    }
    case "file_io": {
      const path = short(args.path, 90) || "workspace";
      const labels: Record<string, string> = {
        read: "Reading", write: "Writing", edit: "Editing", grep: "Searching",
        delete: "Deleting", list: "Listing", mkdir: "Creating folder"
      };
      return `${labels[String(args.operation)] ?? "Working on"} ${path}…`;
    }
    case "memory": {
      const labels: Record<string, string> = {
        recall: "Searching memory…", remember: "Saving memory…",
        update: "Updating memory…", forget: "Updating memory…"
      };
      return labels[String(args.operation)] ?? "Working with memory…";
    }
    case "academic": {
      const labels: Record<string, string> = {
        list: "Listing academic documents…",
        search: "Searching academic library…",
        get: "Opening academic document…",
        delete: "Removing academic document…",
        rename: "Renaming academic document…"
      };
      return labels[String(args.operation)] ?? "Working with academic library…";
    }
    case "schedule": {
      const labels: Record<string, string> = {
        create: "Setting up a reminder…", list: "Checking reminders…",
        cancel: "Updating a reminder…"
      };
      return labels[String(args.operation)] ?? "Checking schedules…";
    }
    case "calendar": {
      const labels: Record<string, string> = {
        list: "Checking calendar…",
        create: "Creating calendar event…",
        update: "Updating calendar event…",
        cancel: "Cancelling calendar event…"
      };
      return labels[String(args.operation)] ?? "Working with calendar…";
    }
    case "github":
      return dispatcherStatus("GitHub", args);
    case "notion":
      return dispatcherStatus("Notion", args);
    case "gmail":
      return dispatcherStatus("Gmail", args);
    case "nallputer":
      return dispatcherStatus("Nallputer", args);
    case "browse": {
      const n = Array.isArray(args.actions) ? args.actions.length : 0;
      return n > 0 ? `Browsing (${n} steps)…` : "Browsing…";
    }
    default:
      return "Working…";
  }
}

export function displayProgress(event: ProgressEvent): ProgressDisplay | null {
  switch (event.type) {
    case "thinking":
      return { text: "Thinking…", animateThinking: true };
    case "planning":
      return { text: "Planning the task…" };
    case "plan_created":
      return { text: `Plan ready: ${event.stepCount} steps…` };
    case "plan_step_start":
      return { text: `Step ${event.index}/${event.total}: ${short(event.task, 65)}…` };
    case "plan_step_complete":
      return { text: `Completed step ${event.index}/${event.total}…` };
    case "plan_step_failed":
      return { text: `Step ${event.index}/${event.total} could not be completed…` };
    case "recovery_retry":
      return { text: `Retrying ${event.tool} (${event.attempt}/${event.maxAttempts})…` };
    case "recovery_adjusting":
      return { text: "Adjusting the approach…" };
    case "verifying":
      return { text: "Verifying the collected results…" };
    case "information_sufficient":
      return { text: "Enough information collected. Preparing the answer…" };
    case "memory_start":
      return { text: "Recalling relevant memory…" };
    case "memory_complete":
    case "memory_error":
    case "tool_complete":
      return { text: "Thinking…", animateThinking: true };
    case "tool_start":
      return { text: toolStatus(event.tool, event.args) };
    case "tool_progress":
      // Universal mutation gate — show a clear status and let the Telegram layer
      // send the Deny / Allow / Always Allow keyboard.
      if (event.stage === "approval_required") {
        return { text: "Waiting for your approval…" };
      }
      switch (event.tool) {
        case "web_search":
          if (event.stage === "search_start") {
            const depth = event.depth ? ` (${event.depth})` : "";
            return { text: `Searching the web${depth}…` };
          }
          if (event.stage === "search_complete") {
            return { text: `Found ${event.resultCount} search results…` };
          }
          return { text: "Searching the web…" };
        case "fetch":
          return { text: event.stage === "fetch_redirect" ? "Following webpage redirect…" : "Reading webpage content…" };
        case "file_io": {
          const labels: Record<string, string> = {
            read: "Opening", write: "Writing", edit: "Applying changes to",
            grep: "Searching", delete: "Removing", list: "Listing", mkdir: "Creating"
          };
          return { text: `${labels[event.operation] ?? "Working on"} ${short(event.path, 90)}…` };
        }
        case "memory":
          return { text: event.stage === "memory_indexing" ? "Adding memory to semantic search…" : "Searching related memories…" };
        case "academic":
          return {
            text:
              event.stage === "academic_list"
                ? "Listing academic documents…"
                : event.stage === "academic_get"
                  ? "Opening academic document…"
                  : event.stage === "academic_delete"
                    ? "Removing academic document…"
                    : event.stage === "academic_rename"
                      ? "Renaming academic document…"
                      : "Searching academic library…"
          };
        case "schedule":
          return { text: "Saving reminder details…" };
        case "github":
          return { text: "Working with GitHub…" };
        case "notion":
          return { text: "Working with Notion…" };
        case "gmail":
          return { text: "Working with Gmail…" };
        case "nallputer":
          return { text: "Working with Nallputer…" };
        case "calendar":
          return { text: "Working with calendar…" };
        case "browse":
          return {
            text:
              typeof event.actionCount === "number" && event.actionCount > 0
                ? `Browsing (${event.actionCount} steps)…`
                : "Browsing…"
          };
        default:
          return { text: "Working…" };
      }
    case "tool_error":
      return { text: "A tool encountered an issue. Adjusting…"};
    case "response_ready":
      return null;
  }
}
