/**
 * NVIDIA Nemotron rerank for native RAG post-retrieval.
 * Endpoint pattern:
 *   POST {NVIDIA_RERANK_URL}
 *   { model, query: { text }, passages: [{ text }, ...] }
 *   → rankings: [{ index, logit }, ...]
 */
import { config } from "../config.js";

export type RankedPassage<T = { text: string }> = T & { index: number; logit: number };

export function rerankEnabled(): boolean {
  return Boolean(config.RERANK_ENABLED && config.NVIDIA_NIM_API_KEY);
}

export async function rerankPassages(
  query: string,
  passages: string[],
  options?: { topK?: number }
): Promise<Array<{ index: number; logit: number; text: string }>> {
  if (!rerankEnabled() || !query.trim() || passages.length === 0) {
    return passages.map((text, index) => ({ index, logit: 0, text }));
  }

  const topK = options?.topK ?? passages.length;
  const url =
    config.RERANK_URL ||
    "https://ai.api.nvidia.com/v1/retrieval/nvidia/nemotron-3.5-rerank-8b/reranking";

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.NVIDIA_NIM_API_KEY}`,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify({
      model: config.RERANK_MODEL,
      query: { text: query.trim().slice(0, 2000) },
      passages: passages.map((text) => ({ text: text.slice(0, 4000) }))
    }),
    signal: AbortSignal.timeout(config.RERANK_TIMEOUT_MS)
  });

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`Rerank request failed (${response.status}): ${detail}`);
  }

  const data = (await response.json()) as {
    rankings?: Array<{ index?: number; logit?: number }>;
  };
  const rankings = (data.rankings ?? [])
    .map((r) => ({
      index: typeof r.index === "number" ? r.index : -1,
      logit: typeof r.logit === "number" ? r.logit : 0
    }))
    .filter((r) => r.index >= 0 && r.index < passages.length)
    .sort((a, b) => b.logit - a.logit)
    .slice(0, topK);

  return rankings.map((r) => ({
    index: r.index,
    logit: r.logit,
    text: passages[r.index] ?? ""
  }));
}
