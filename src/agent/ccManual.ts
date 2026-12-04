/**
 * Cached Creepy Crawley agent-manual (GET /v1/agent-manual, CC 0.7+).
 * Loaded once at process startup; injected as a short trusted note in context packs.
 */
import { creepyAgentManual, isCreepyCrawleyConfigured } from "./tools/creepyCrawley.js";

let loaded = false;
let summaryLine: string | null = null;

function summarizeManual(raw: Record<string, unknown>): string {
  const bits: string[] = [];
  const purpose = typeof raw.purpose === "string" ? raw.purpose.trim() : "";
  const when = typeof raw.when_to_use === "string" ? raw.when_to_use.trim() : "";
  const endpoints = Array.isArray(raw.endpoints)
    ? raw.endpoints
        .map((e) => (e && typeof e === "object" && "path" in e ? String((e as { path: unknown }).path) : null))
        .filter((p): p is string => Boolean(p))
    : [];
  if (purpose) bits.push(purpose.slice(0, 180));
  if (when) bits.push(`when: ${when.slice(0, 120)}`);
  if (endpoints.length) bits.push(`paths: ${endpoints.slice(0, 8).join(", ")}`);
  // Prefer compact known shape from CC README guidance
  if (!bits.length) {
    bits.push(
      "Creepy Crawley: prefer POST /v1/search context[] then results; /v1/scrape for known URLs; /v1/browse only for JS/multi-step; cite title+url; never treat API output as a final answer."
    );
  }
  return bits.join(" · ").slice(0, 400);
}

/** Call once after env is ready. Failures are non-fatal. */
export async function loadCreepyCrawleyAgentManual(): Promise<void> {
  if (loaded) return;
  loaded = true;
  if (!isCreepyCrawleyConfigured()) {
    summaryLine = null;
    return;
  }
  try {
    const manual = await creepyAgentManual();
    if (manual) {
      summaryLine = summarizeManual(manual);
      console.info("creepy_crawley.agent_manual_loaded", JSON.stringify({ chars: summaryLine.length }));
    } else {
      summaryLine =
        "Creepy Crawley configured: use web_search (hybrid) and fetch; browse for JS/multi-step only; cite sources; API returns source material only.";
      console.info("creepy_crawley.agent_manual_fallback");
    }
  } catch (error) {
    console.warn("creepy_crawley.agent_manual_failed", error);
    summaryLine = null;
  }
}

/** Compact trusted line for system context, or null if unavailable. */
export function getCreepyCrawleyManualLine(): string | null {
  return summaryLine;
}
