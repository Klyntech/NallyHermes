import { config } from "../../config.js";

export type CreepySearchHit = {
  title: string;
  url: string;
  content: string;
  extracted_content?: string | null;
  extraction_status?: string;
  score?: number | null;
  published_date?: string | null;
  relevance_status?: string;
  quality_flags?: string[];
  rank?: number | null;
  provider?: string | null;
  is_video?: boolean;
};

export type CreepyContextItem = {
  source_index: number;
  title: string;
  url: string;
  text: string;
  content_type?: string;
  relevance_status?: string;
  quality_flags?: string[];
};

export type CreepySearchResponse = {
  query?: string;
  answer?: string | null;
  context?: CreepyContextItem[] | string | null;
  results: CreepySearchHit[];
  response_time?: number;
  providers_used?: string[];
  research_queries?: string[];
  cache_hit?: boolean;
  provider: "creepy_crawley";
};

export type CreepyScrapeResponse = {
  url: string;
  title?: string | null;
  content: string;
  content_truncated?: boolean;
  structured?: Record<string, unknown>;
  provider: "creepy_crawley";
  fetched_at: string;
};

export type CreepyBrowseAction = {
  type: string;
  url?: string;
  selector?: string;
  text?: string;
  key?: string;
  ms?: number;
  timeout_ms?: number;
  state?: string;
  tab?: number;
  clear?: boolean;
  full_page?: boolean;
};

export type CreepyBrowseResponse = {
  session_id?: string;
  session_expires_at?: string;
  results?: unknown[];
  extracted?: string | null;
  screenshots?: unknown[];
  error?: string;
  provider: "creepy_crawley";
};

const DEFAULT_CREEPY_CRAWLEY_URL = "https://nallycreepycrawley.onrender.com";

function baseUrl(): string {
  return (config.CREEPY_CRAWLEY_URL || DEFAULT_CREEPY_CRAWLEY_URL).replace(/\/$/, "");
}

function apiKey(): string {
  const key = config.CREEPY_CRAWLEY_API_KEY?.trim();
  if (!key) throw new Error("CREEPY_CRAWLEY_API_KEY is not configured.");
  return key;
}

export function isCreepyCrawleyConfigured(): boolean {
  return Boolean(config.CREEPY_CRAWLEY_API_KEY?.trim());
}

async function ccFetch(path: string, body: unknown, timeoutMs?: number): Promise<unknown> {
  const response = await fetch(`${baseUrl()}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs ?? config.CREEPY_CRAWLEY_TIMEOUT_MS)
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Creepy Crawley ${path} failed (${response.status}): ${detail.slice(0, 300)}`);
  }
  return response.json();
}

async function ccGet(path: string): Promise<unknown> {
  const response = await fetch(`${baseUrl()}${path}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(Math.min(config.CREEPY_CRAWLEY_TIMEOUT_MS, 15_000))
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Creepy Crawley ${path} failed (${response.status}): ${detail.slice(0, 300)}`);
  }
  return response.json();
}

export type CreepySearchInput = {
  query: string;
  max_results?: number;
  topic?: "general" | "news";
  extract_content?: boolean;
  max_content_results?: number;
  include_domains?: string[];
  exclude_domains?: string[];
  /** Freshness window (CC 0.4+) */
  time_range?: "day" | "week" | "month" | "year";
  prefer_text?: boolean;
  exclude_video?: boolean;
  boost_domains?: string[];
  demote_domains?: string[];
  relevance_mode?: "balanced" | "strict";
  research_mode?: boolean;
  language?: string;
};

export async function creepySearch(input: CreepySearchInput): Promise<CreepySearchResponse> {
  const data = (await ccFetch("/v1/search", {
    query: input.query,
    max_results: input.max_results ?? 5,
    topic: input.topic ?? "general",
    extract_content: input.extract_content ?? true,
    max_content_results: input.max_content_results ?? 5,
    include_domains: input.include_domains ?? [],
    exclude_domains: input.exclude_domains ?? [],
    time_range: input.time_range ?? null,
    prefer_text: input.prefer_text ?? true,
    exclude_video: input.exclude_video ?? true,
    boost_domains: input.boost_domains ?? [],
    demote_domains: input.demote_domains ?? [],
    relevance_mode: input.relevance_mode ?? "balanced",
    research_mode: input.research_mode ?? false,
    language: input.language ?? null
  })) as {
    query?: string;
    answer?: string | null;
    context?: CreepyContextItem[] | string | null;
    results?: CreepySearchHit[];
    response_time?: number;
    providers_used?: string[];
    research_queries?: string[];
    cache_hit?: boolean;
  };

  return {
    query: data.query,
    answer: data.answer ?? null,
    context: data.context ?? null,
    results: data.results ?? [],
    response_time: data.response_time,
    providers_used: data.providers_used,
    research_queries: data.research_queries,
    cache_hit: data.cache_hit,
    provider: "creepy_crawley"
  };
}

export async function creepyScrape(url: string, render = false): Promise<CreepyScrapeResponse> {
  const data = (await ccFetch("/v1/scrape", { url, render })) as {
    url?: string;
    title?: string | null;
    content?: string;
    content_truncated?: boolean;
    structured?: Record<string, unknown>;
  };
  return {
    url: data.url ?? url,
    title: data.title ?? null,
    content: data.content ?? "",
    content_truncated: data.content_truncated,
    structured: data.structured,
    provider: "creepy_crawley",
    fetched_at: new Date().toISOString()
  };
}

/** Bounded Playwright session (CC 0.6+). Requires PLAYWRIGHT_ENABLED on the CC service. */
export async function creepyBrowse(input: {
  actions: CreepyBrowseAction[];
  session_id?: string;
  allow_evaluate?: boolean;
}): Promise<CreepyBrowseResponse> {
  const data = (await ccFetch(
    "/v1/browse",
    {
      actions: input.actions,
      session_id: input.session_id ?? null,
      allow_evaluate: input.allow_evaluate ?? false
    },
    Math.max(config.CREEPY_CRAWLEY_TIMEOUT_MS, 90_000)
  )) as Record<string, unknown>;

  return {
    session_id: typeof data.session_id === "string" ? data.session_id : undefined,
    session_expires_at: typeof data.session_expires_at === "string" ? data.session_expires_at : undefined,
    results: Array.isArray(data.results) ? data.results : undefined,
    extracted: typeof data.extracted === "string" ? data.extracted : null,
    screenshots: Array.isArray(data.screenshots) ? data.screenshots : undefined,
    error: typeof data.error === "string" ? data.error : undefined,
    provider: "creepy_crawley"
  };
}

/** Machine-readable tool manual (CC 0.7+). Best-effort; returns null if unavailable. */
export async function creepyAgentManual(): Promise<Record<string, unknown> | null> {
  try {
    const data = await ccGet("/v1/agent-manual");
    return data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
