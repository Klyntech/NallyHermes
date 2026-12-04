import type { ChatCompletionTool } from "openai/resources/index.js";

/**
 * Production tool surface (v4 slim).
 * - web_search / fetch / browse → Creepy Crawley (+ Tavily hybrid)
 * - file_io / run_command → NallPuter kernel
 * - memory → local durable memory
 * - github / notion / gmail → MCP-style dispatchers (list → get → call)
 */
export const agentTools: ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "web_search",
      description:
        "Discover current or time-sensitive information. Default mode merges Creepy Crawley (hybrid multi-provider search + extract) with Tavily. Prefer depth=advanced or research=true for prices, counts, dates, or inventories. Supports time_range, prefer_text, boost_domains, and relevance_mode. Results are source-tiered. Extracted page text may be present on top hits; still fetch a primary URL when numbers must be exact.",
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
      description:
        "Read a specific public HTTP(S) page. Uses Creepy Crawley scrape when configured (readable article text), otherwise direct fetch. Use after web_search for primary URLs; does not access private networks.",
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
      description:
        "Bounded browser automation via Creepy Crawley Playwright (goto, click, type, wait, extract, screenshot, tabs). Use only when search/scrape is insufficient (JS apps, multi-step UI). Max 12 actions and 3 tabs. Reuse session_id from a previous browse response to keep cookies/tabs for up to ~6 hours. Public http(s) only.",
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
      description:
        "Read and write files in the NallPuter computer workspace (isolated kernel). Use list to explore, read for contents, write to create/overwrite. Writes require user approval. Prefer this for project/session files on the computer.",
      parameters: {
        type: "object",
        properties: {
          operation: {
            type: "string",
            enum: ["list", "read", "write"],
            description: "list: directory listing; read: file contents; write: create or overwrite (approval required)."
          },
          path: { type: "string", description: "Path relative to the NallPuter workspace (default . for list)." },
          content: { type: "string", description: "File content for write." },
          session_id: { type: "string", description: "Optional NallPuter session id." }
        },
        required: ["operation"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description:
        "Run a bounded shell command on the NallPuter computer kernel. Always requires user approval (Allow / Deny / Always Allow). Prefer file_io for simple file reads/writes. Keep commands short and non-interactive.",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Shell command to run (bounded length)." },
          session_id: { type: "string", description: "Optional NallPuter session id." }
        },
        required: ["command"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "memory",
      description:
        "Dynamically retrieve relevant past context or manage durable memories for the current Telegram user. Choose recall only when it materially helps the current task; use a focused query. Recall is read-only; remember/update/forget change stored data and must follow memory consent and confirmation rules.",
      parameters: {
        type: "object",
        properties: {
          operation: { type: "string", enum: ["recall", "remember", "forget", "update"] },
          content: { type: "string", description: "Memory text for remember or update." },
          id: { type: "string", description: "Memory ID for update or forget." },
          query: { type: "string", description: "Focused text query for recall." },
          kind: {
            type: "string",
            enum: ["fact", "preference", "project", "commitment", "entity", "episode"]
          },
          subject: { type: "string" },
          predicate: { type: "string" },
          object: { type: "string" },
          confidence: { type: "integer", minimum: 0, maximum: 100 },
          expires_at: { type: "string", description: "Optional ISO expiry." },
          confirmed_sensitive: { type: "boolean" }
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
      description:
        "Use Nally's token-authenticated GitHub connector through one dispatcher. Use list_operations to discover supported operations, get_operation to inspect one schema, then call_operation with name + arguments. Reads are safe; writes require approval.",
      parameters: {
        type: "object",
        properties: {
          operation: { type: "string", enum: ["list_operations", "get_operation", "call_operation"] },
          name: { type: "string", description: "GitHub operation name for get_operation or call_operation." },
          arguments: { type: "object", description: "Arguments for call_operation (must match the operation schema)." },
          approved: { type: "boolean", description: "Legacy flag; prefer the approval keyboard for writes." }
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
      description:
        "Use Nally's token-authenticated Notion connector through one dispatcher. Discover operations before use; reads are fail-closed when unconfigured and writes require approval.",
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
      description:
        "Use Nally's OAuth-backed Gmail connector through one dispatcher. Search and read are bounded; drafts and sending require the provider gate plus explicit approval.",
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
  }
];
