import type { ChatCompletionTool } from "openai/resources/index.js";
import { academicAgentTool } from "./academicToolDef.js";

export { SYSTEM_PROMPT } from "./systemPrompt.js";

export const agentTools: ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "web_search",
      description: "Discover current or time-sensitive information. Default mode merges Creepy Crawley (hybrid multi-provider search + extract) with Tavily. Prefer depth=advanced or research=true for prices, counts, dates, or inventories. Supports time_range, prefer_text, boost_domains, and relevance_mode (Creepy Crawley 0.4+). Results are source-tiered. Extracted page text may be present on top hits; still fetch a primary URL when numbers must be exact.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "A focused search query that matches the measurable ask." },
          max_results: { type: "integer", minimum: 1, maximum: 10, description: "Number of results (default 5)." },
          depth: { type: "string", enum: ["basic", "advanced"], description: "basic for casual discovery; advanced for factual research (default basic)." },
          research: { type: "boolean", description: "When true, expand queries, use advanced depth, and extract full page text on top hits." },
          topic: { type: "string", enum: ["general", "news"], description: "Search topic bias (default general)." },
          include_domains: { type: "array", items: { type: "string" }, description: "Optional hostname allowlist (e.g. anthropic.com)." },
          exclude_domains: { type: "array", items: { type: "string" }, description: "Optional hostname blocklist." },
          time_range: { type: "string", enum: ["day", "week", "month", "year"], description: "Optional freshness window for results." },
          prefer_text: { type: "boolean", description: "Prefer readable text pages over video hosts (default true)." },
          exclude_video: { type: "boolean", description: "Drop known video hosts from results (default true)." },
          boost_domains: { type: "array", items: { type: "string" }, description: "Soft-boost these domains in ranking." },
          demote_domains: { type: "array", items: { type: "string" }, description: "Soft-demote these domains in ranking." },
          relevance_mode: { type: "string", enum: ["balanced", "strict"], description: "strict keeps only high-overlap passages; balanced is default." }
        },
        required: ["query"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "fetch",
      description: "Read a specific public HTTP(S) page. Uses Creepy Crawley scrape when configured (readable article text), otherwise direct fetch. Use after web_search for primary URLs; does not access private networks.",
      parameters: {
        type: "object",
        properties: { url: { type: "string", description: "Public HTTP(S) URL to retrieve." } },
        required: ["url"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "browse",
      description: "Bounded browser automation via Creepy Crawley Playwright (goto, click, type, wait, extract, screenshot, tabs). Use only when search/scrape is insufficient (JS apps, multi-step UI). Max 12 actions and 3 tabs. Reuse session_id from a previous browse response to keep cookies/tabs for up to ~6 hours. Public http(s) only. Requires Creepy Crawley with PLAYWRIGHT_ENABLED.",
      parameters: {
        type: "object",
        properties: {
          actions: {
            type: "array",
            description: "Ordered actions: goto | click | type | press | wait | wait_ms | extract | screenshot | new_tab | switch_tab | close_tab.",
            items: {
              type: "object",
              properties: {
                type: { type: "string", description: "Action type." },
                url: { type: "string", description: "Required for goto." },
                selector: { type: "string", description: "CSS selector for click/type/wait/press." },
                text: { type: "string", description: "Text for type." },
                key: { type: "string", description: "Key for press (e.g. Enter)." },
                ms: { type: "integer", description: "Milliseconds for wait_ms." },
                timeout_ms: { type: "integer", description: "Optional timeout override." },
                state: { type: "string", description: "wait state: visible | attached | hidden." },
                tab: { type: "integer", description: "Tab index for switch_tab/close_tab." },
                clear: { type: "boolean", description: "For type: clear field first (default true)." },
                full_page: { type: "boolean", description: "For screenshot: full page vs viewport." }
              },
              required: ["type"],
              additionalProperties: false
            },
            minItems: 1,
            maxItems: 12
          },
          session_id: { type: "string", description: "Reuse a previous browse session_id to keep tabs and cookies." }
        },
        required: ["actions"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "file_io",
      description: "Manage files inside the current Telegram user's isolated workspace. Use read/list/grep to inspect; use write/edit/delete/mkdir only when the user has clearly requested the change and required confirmation has been obtained.",
      parameters: {
        type: "object",
        properties: {
          operation: { type: "string", enum: ["read", "write", "edit", "grep", "delete", "list", "mkdir"] },
          path: { type: "string", description: "Relative path inside your workspace." },
          content: { type: "string", description: "Content for write, or replacement text for edit." },
          search: { type: "string", description: "Literal text to find for edit or grep." },
          replace: { type: "string", description: "Replacement text for edit." }
        },
        required: ["operation", "path"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "memory",
      description: "Dynamically retrieve relevant past context or manage durable memories for the current Telegram user. Choose recall only when it materially helps the current task; use a focused query. Recall is read-only; remember/update/forget change stored data and must follow memory consent and confirmation rules.",
      parameters: {
        type: "object",
        properties: {
          operation: { type: "string", enum: ["recall", "remember", "forget", "update"] },
          content: { type: "string", description: "Memory text for remember or update." },
          id: { type: "string", description: "Memory ID for update or forget." },
          query: { type: "string", description: "Focused text query for recall." },
          kind: { type: "string", enum: ["fact", "preference", "project", "commitment", "entity", "episode"] },
          subject: { type: "string", description: "Entity or subject of a durable memory." },
          predicate: { type: "string", description: "Relation, such as favorite_club or studies." },
          object: { type: "string", description: "Value of the relation, such as Real Madrid." },
          confidence: { type: "integer", minimum: 0, maximum: 100 },
          expires_at: { type: "string", description: "Optional ISO-8601 expiry for time-bound context." }
        },
        required: ["operation"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "schedule",
      description: "List reminders, create a one-time or recurring reminder, or cancel one. Use only when the user gives a known clock time. Requests such as 'when the match starts', 'keep checking', or 'update me every 30 minutes' require a condition-monitoring workflow or a clarification; never turn them into a guessed fixed-time reminder. Listing is read-only; creation and cancellation change schedule state. Due reminders are proactively delivered by Telegram.",
      parameters: {
        type: "object",
        properties: {
          operation: { type: "string", enum: ["create", "list", "cancel"] },
          task: { type: "string", description: "Reminder text." },
          run_at: { type: "string", description: "First future ISO-8601 date/time including timezone offset." },
          recurrence: { type: "string", enum: ["daily", "weekly", "monthly"], description: "Optional recurrence pattern." },
          timezone: { type: "string", description: "Optional IANA timezone override; defaults to the user's saved timezone, e.g. Africa/Lagos." },
          id: { type: "string", description: "Reminder ID for cancellation." }
        },
        required: ["operation"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "workflow",
      description: "Create and manage one-time or recurring workflows. Workflows record run history and proactively deliver reports to Telegram. Omit recurrence or use once for a one-time run; daily/weekly/monthly workflows may be bounded by max_runs and/or until_at, and users can cancel them when no longer needed. Use this for multi-step work and source checks; do not downgrade an event-triggered request into a plain reminder.",
      parameters: {
        type: "object",
        properties: {
          operation: { type: "string", enum: ["create", "list", "pause", "cancel"] },
          name: { type: "string", description: "Short workflow name." },
          instructions: { type: "string", description: "Exact instructions for the one-time or recurring task." },
          run_at: { type: "string", description: "First run as ISO-8601 with explicit timezone." },
          recurrence: { type: "string", enum: ["once", "daily", "weekly", "monthly"], description: "Omit or set once for a single execution; otherwise choose a recurring cadence." },
          timezone: { type: "string", description: "IANA timezone for recurring wall-clock behavior." },
          max_runs: { type: "integer", minimum: 1, maximum: 1000, description: "Optional maximum number of successful runs, e.g. 2." },
          until_at: { type: "string", description: "Optional ISO-8601 end date/time. No occurrence after this time will run." },
          allowed_tools: { type: "array", items: { type: "string", enum: ["web_search", "fetch", "browse", "memory", "academic", "file_io", "schedule", "calendar", "github", "notion", "gmail", "nallputer", "deskdear", "activity"] }, maxItems: 10 },
          approval_policy: { type: "string", description: "Policy label such as confirm_mutations or read_only." },
          output_destination: { type: "string", enum: ["telegram"] },
          id: { type: "string", description: "Workflow ID for pause or cancel." }
        },
        required: ["operation"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "calendar",
      description: "Use the connected calendar when configured. List events or create, update, and cancel events. Reads are safe; mutations require the applicable approval policy and must never be claimed complete without provider confirmation.",
      parameters: {
        type: "object",
        properties: {
          operation: { type: "string", enum: ["list", "create", "update", "cancel"] },
          from: { type: "string", description: "ISO-8601 start of the range for listing events." },
          to: { type: "string", description: "ISO-8601 end of the range for listing events." },
          title: { type: "string", description: "Event title." },
          start: { type: "string", description: "ISO-8601 event start." },
          end: { type: "string", description: "ISO-8601 event end." },
          timezone: { type: "string", description: "IANA timezone for the event." },
          description: { type: "string" },
          location: { type: "string" },
          attendees: { type: "array", items: { type: "string" }, maxItems: 50 },
          calendar_id: { type: "string" },
          event_id: { type: "string" }
        },
        required: ["operation"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "github",
      description: "Use Nally's token-authenticated GitHub connector through one dispatcher. Use list_operations to discover supported operations, get_operation to inspect one schema, and call_operation to execute it. GitHub access is fail-closed to configured repositories; read operations are allowed when configured, while writes require explicit approval and are never replayed automatically.",
      parameters: {
        type: "object",
        properties: {
          operation: { type: "string", enum: ["list_operations", "get_operation", "call_operation"] },
          name: { type: "string", description: "GitHub operation name for get_operation or call_operation." },
          arguments: { type: "object", description: "Arguments matching the selected GitHub operation schema." },
          approved: { type: "boolean", description: "Explicit approval for the requested GitHub write operation." }
        },
        required: ["operation"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "notion",
      description: "Use Nally's token-authenticated Notion connector through one dispatcher. Discover operations before use; reads are fail-closed when unconfigured and writes require the provider gate plus explicit approval.",
      parameters: {
        type: "object",
        properties: {
          operation: { type: "string", enum: ["list_operations", "get_operation", "call_operation"] },
          name: { type: "string", maxLength: 100 },
          arguments: { type: "object" },
          approved: { type: "boolean" }
        },
        required: ["operation"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "gmail",
      description: "Use Nally's OAuth-backed Gmail connector through one dispatcher. Search and read are bounded; drafts and sending require the provider gate plus explicit approval.",
      parameters: {
        type: "object",
        properties: {
          operation: { type: "string", enum: ["list_operations", "get_operation", "call_operation"] },
          name: { type: "string", maxLength: 100 },
          arguments: { type: "object" },
          approved: { type: "boolean" }
        },
        required: ["operation"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "nallputer",
      description: "Use the NallPuter computer kernel (isolated session workspace). Prefer for computer/session file work; use file_io for quick local Hermes files. Operations: health, list_workspace, read_file, write_file (needs approval + NALLPUTER_ALLOW_WRITES), run_command (gated). Pass session_id to continue a session.",
      parameters: {
        type: "object",
        properties: {
          operation: { type: "string", enum: ["list_operations", "get_operation", "call_operation"] },
          name: { type: "string", maxLength: 100 },
          arguments: { type: "object" },
          approved: { type: "boolean" }
        },
        required: ["operation"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "deskdear",
      description: "NallyDeskDear desktop endpoint. Public tool names match the device registry: status, read, write, list, info, mkdir, mv, delete, open, shot, zoom, cursor, move, click, drag, scroll, type, key, hold, wait, pause, resume, cancel. Discover with list_operations. Tools with approval_required need user approval. Prefer API connectors over GUI when both work. Until a device is paired, remote ops return unavailable — never invent success.",
      parameters: {
        type: "object",
        properties: {
          operation: { type: "string", enum: ["list_operations", "get_operation", "call_operation"] },
          name: { type: "string", maxLength: 100, description: "Operation name for get_operation or call_operation." },
          arguments: { type: "object", description: "Arguments for the selected DeskDear operation." },
          approved: { type: "boolean", description: "Explicit approval for mutating DeskDear operations." }
        },
        required: ["operation"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "activity",
      description: "Recall this user's cross-session activity with Nally. Use for 'what did we do', 'last week', or when something happened. Operations: recall (episodes by date range), weeks (dated weekly summaries), working_state (active projects/open loops). Never invent history — only report returned rows. Dates are UTC YYYY-MM-DD.",
      parameters: {
        type: "object",
        properties: {
          operation: { type: "string", enum: ["recall", "weeks", "working_state"] },
          since_date: { type: "string", maxLength: 10, description: "UTC YYYY-MM-DD inclusive start" },
          until_date: { type: "string", maxLength: 10, description: "UTC YYYY-MM-DD inclusive end" },
          query: { type: "string", maxLength: 200, description: "Optional topic filter" },
          limit: { type: "integer", minimum: 1, maximum: 50 }
        },
        required: ["operation"],
        additionalProperties: false
      }
    }
  },
  academicAgentTool
];


