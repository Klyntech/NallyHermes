/**
 * Hosted embeddings for native RAG (NVIDIA NIM).
 * Models: nvidia/nemotron-3.5-embed-1b (2048-d) or nvidia/nemotron-3.5-embed-8b (4096-d).
 *
 * Neon / pgvector note:
 * - HNSW/IVFFlat on type `vector` max 2000 dimensions.
 * - `halfvec` indexes up to 4000 dimensions.
 * - 2048-d (embed-1b) exceeds vector index limit → we store JSON (+ optional halfvec later)
 *   and rank with in-process cosine at personal-memory scale. Avoid embed-8b (4096)
 *   unless you accept halfvec-only or no ANN index.
 */
import { config } from "../config.js";

export type EmbedInputType = "query" | "passage" | "document";

export function embeddingsEnabled(): boolean {
  return Boolean(config.EMBEDDING_ENABLED && config.NVIDIA_NIM_API_KEY);
}

export function embeddingDimensions(): number {
  return config.EMBEDDING_DIM;
}

/** Prefer embed-1b (2048). embed-8b (4096) is harder on Neon indexes. */
export function recommendedEmbeddingModel(): string {
  return config.EMBEDDING_MODEL;
}

export async function embedTexts(
  texts: string[],
  inputType: EmbedInputType = "passage"
): Promise<number[][]> {
  if (!embeddingsEnabled() || texts.length === 0) return [];
  const inputs = texts.map((t) => t.replace(/\s+/g, " ").trim().slice(0, 8000)).filter(Boolean);
  if (!inputs.length) return [];

  const endpoint = `${config.NVIDIA_NIM_BASE_URL.replace(/\/$/, "")}/embeddings`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.NVIDIA_NIM_API_KEY}`,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify({
      model: config.EMBEDDING_MODEL,
      input: inputs,
      encoding_format: "float",
      // Nemotron 3.5 embed requires input_type (query vs passage/document)
      input_type: inputType === "query" ? "query" : "passage"
    }),
    signal: AbortSignal.timeout(config.EMBEDDING_TIMEOUT_MS)
  });

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`Embedding request failed (${response.status}): ${detail}`);
  }

  const data = (await response.json()) as {
    data?: Array<{ embedding?: number[]; index?: number }>;
  };
  const rows = data.data ?? [];
  const byIndex = new Map<number, number[]>();
  for (const row of rows) {
    if (typeof row.index === "number" && Array.isArray(row.embedding)) {
      byIndex.set(row.index, row.embedding);
    }
  }
  return inputs.map((_, i) => byIndex.get(i) ?? rows[i]?.embedding ?? []);
}

export async function embedQuery(text: string): Promise<number[] | null> {
  try {
    const [vec] = await embedTexts([text], "query");
    return vec?.length ? vec : null;
  } catch (error) {
    console.warn("embedQuery failed:", error);
    return null;
  }
}

export async function embedPassages(texts: string[]): Promise<number[][]> {
  return embedTexts(texts, "passage");
}

/** Simple character chunker with overlap for document RAG. */
export function chunkText(
  text: string,
  options?: { maxChars?: number; overlap?: number }
): string[] {
  const maxChars = options?.maxChars ?? config.DOC_CHUNK_CHARS;
  const overlap = options?.overlap ?? config.DOC_CHUNK_OVERLAP;
  const cleaned = text.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];

  const chunks: string[] = [];
  let start = 0;
  while (start < cleaned.length) {
    let end = Math.min(cleaned.length, start + maxChars);
    if (end < cleaned.length) {
      const slice = cleaned.slice(start, end);
      const breakAt = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf(". "), slice.lastIndexOf("\n"));
      if (breakAt > maxChars * 0.5) end = start + breakAt + 1;
    }
    const piece = cleaned.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= cleaned.length) break;
    start = Math.max(0, end - overlap);
  }
  return chunks.slice(0, config.DOC_CHUNK_MAX_PER_DOC);
}

export function vectorLiteral(values: number[]): string {
  return `[${values.map((n) => (Number.isFinite(n) ? n : 0)).join(",")}]`;
}
