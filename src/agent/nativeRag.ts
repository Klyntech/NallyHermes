/**
 * Nally native RAG — TypeScript + Postgres/Neon only.
 *
 * Personal memory:
 *   FTS + substring + token overlap + optional embedding similarity (memory_embeddings)
 *
 * Document RAG (separate namespace):
 *   academic_documents → document_chunks → optional embeddings → retrieveDocumentChunks
 */
import { and, desc, eq, gt, ilike, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import {
  academicDocuments,
  documentChunks,
  memories,
  memoryEmbeddings
} from "../db/schema.js";
import { config } from "../config.js";
import {
  chunkText,
  embedQuery,
  embedPassages,
  embeddingsEnabled,
  vectorLiteral
} from "./embeddings.js";
import { rerankEnabled, rerankPassages } from "./rerank.js";

const MAX_MEMORY_RESULTS = 8;
const MAX_MEMORY_FALLBACK_SCAN = 48;
const MAX_ACADEMIC_RESULTS = 8;
const MAX_DOC_CHUNK_RESULTS = 8;
const RECENCY_HALF_LIFE_MS = 30 * 86_400_000;

export type MemoryMatchType = "full_text" | "substring" | "token_overlap" | "vector" | "merged";

export type MemoryHit = {
  id: string;
  content: string;
  kind: string;
  subject: string | null;
  predicate: string | null;
  object: string | null;
  confidence: number;
  updated_at: Date;
  relevance: number;
  rank_score: number;
  match_type: MemoryMatchType;
};

export type DocumentChunkHit = {
  chunk_id: string;
  document_id: string;
  title: string | null;
  course: string | null;
  chunk_index: number;
  content: string;
  score: number;
  match_type: "full_text" | "vector" | "merged";
};

function memorySearchVector() {
  return sql`
    setweight(to_tsvector('english', coalesce(${memories.content}, '')), 'A') ||
    setweight(
      to_tsvector(
        'english',
        coalesce(${memories.subject}, '') || ' ' ||
        coalesce(${memories.predicate}, '') || ' ' ||
        coalesce(${memories.object}, '')
      ),
      'B'
    )
  `;
}

function academicSearchVector() {
  return sql`
    setweight(to_tsvector('english', coalesce(${academicDocuments.title}, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(${academicDocuments.course}, '')), 'B') ||
    to_tsvector('english', coalesce(${academicDocuments.extractedText}, ''))
  `;
}

function normalizedTokens(query: string): string[] {
  return query
    .toLocaleLowerCase()
    .split(/[^a-z0-9_]+/i)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .slice(0, 24);
}

function activeMemoryClause() {
  return or(isNull(memories.expiresAt), gt(memories.expiresAt, new Date()));
}

function rankScore(relevance: number, confidence: number, updatedAt: Date, now = Date.now()): number {
  const ageMs = Math.max(0, now - updatedAt.getTime());
  const recency = Math.max(0, 1 - ageMs / RECENCY_HALF_LIFE_MS);
  const conf = Math.min(100, Math.max(0, confidence ?? 50)) / 100;
  return Math.max(0, relevance) * 0.55 + conf * 0.25 + recency * 0.1 + Math.min(1, relevance) * 0.1;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const ai = a[i] ?? 0;
    const bi = b[i] ?? 0;
    dot += ai * bi;
    na += ai * ai;
    nb += bi * bi;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function mergeHits(parts: MemoryHit[], limit: number): MemoryHit[] {
  const byId = new Map<string, MemoryHit>();
  for (const hit of parts) {
    const prev = byId.get(hit.id);
    if (!prev || (hit.rank_score ?? 0) > (prev.rank_score ?? 0)) {
      byId.set(hit.id, {
        ...hit,
        match_type: prev && prev.match_type !== hit.match_type ? "merged" : hit.match_type
      });
    }
  }
  return [...byId.values()].sort((a, b) => (b.rank_score ?? 0) - (a.rank_score ?? 0)).slice(0, limit);
}

async function ftsSearch(userId: string, query: string, limit: number): Promise<MemoryHit[]> {
  const vector = memorySearchVector();
  const tsQuery = sql`websearch_to_tsquery('english', ${query})`;
  const rows = await db
    .select({
      id: memories.id,
      content: memories.content,
      kind: memories.kind,
      subject: memories.subject,
      predicate: memories.predicate,
      object: memories.object,
      confidence: memories.confidence,
      updated_at: memories.updatedAt,
      relevance: sql<number>`ts_rank_cd(${vector}, ${tsQuery}, 32)`
    })
    .from(memories)
    .where(
      and(
        eq(memories.userId, userId),
        activeMemoryClause(),
        sql`numnode(${tsQuery}) > 0`,
        sql`${vector} @@ ${tsQuery}`
      )
    )
    .orderBy(desc(sql`ts_rank_cd(${vector}, ${tsQuery}, 32)`), desc(memories.updatedAt))
    .limit(limit);

  const now = Date.now();
  return rows.map((item) => ({
    ...item,
    relevance: Number(item.relevance) || 0,
    rank_score: rankScore(Number(item.relevance) || 0, item.confidence ?? 50, item.updated_at, now),
    match_type: "full_text" as const
  }));
}

async function substringSearch(userId: string, query: string, limit: number): Promise<MemoryHit[]> {
  const q = query.trim().slice(0, 120);
  if (q.length < 3) return [];
  const pattern = `%${q.replace(/[%_]/g, "")}%`;
  const rows = await db
    .select({
      id: memories.id,
      content: memories.content,
      kind: memories.kind,
      subject: memories.subject,
      predicate: memories.predicate,
      object: memories.object,
      confidence: memories.confidence,
      updated_at: memories.updatedAt
    })
    .from(memories)
    .where(
      and(
        eq(memories.userId, userId),
        activeMemoryClause(),
        or(ilike(memories.content, pattern), ilike(memories.subject, pattern), ilike(memories.object, pattern))
      )
    )
    .orderBy(desc(memories.updatedAt))
    .limit(limit);

  const now = Date.now();
  return rows.map((item) => ({
    ...item,
    relevance: 0.55,
    rank_score: rankScore(0.55, item.confidence ?? 50, item.updated_at, now),
    match_type: "substring" as const
  }));
}

async function tokenOverlapSearch(userId: string, query: string, limit: number): Promise<MemoryHit[]> {
  const tokens = normalizedTokens(query);
  if (!tokens.length) return [];
  const candidates = await db
    .select({
      id: memories.id,
      content: memories.content,
      kind: memories.kind,
      subject: memories.subject,
      predicate: memories.predicate,
      object: memories.object,
      confidence: memories.confidence,
      updated_at: memories.updatedAt
    })
    .from(memories)
    .where(and(eq(memories.userId, userId), activeMemoryClause()))
    .orderBy(desc(memories.updatedAt))
    .limit(MAX_MEMORY_FALLBACK_SCAN);

  const now = Date.now();
  return candidates
    .map((item) => {
      const searchable = [item.content, item.subject, item.predicate, item.object]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase();
      const matched = tokens.filter((token) => searchable.includes(token));
      const relevance = matched.length / tokens.length;
      return {
        ...item,
        relevance,
        matched_tokens: matched.length,
        rank_score: rankScore(relevance, item.confidence ?? 50, item.updated_at, now),
        match_type: "token_overlap" as const
      };
    })
    .filter((item) => item.matched_tokens > 0)
    .sort((a, b) => (b.rank_score ?? 0) - (a.rank_score ?? 0))
    .slice(0, limit);
}

/** Embedding similarity over memory_embeddings.embedding_json (works without pgvector opclass). */
async function vectorMemorySearch(userId: string, query: string, limit: number): Promise<MemoryHit[]> {
  if (!embeddingsEnabled()) return [];
  const qVec = await embedQuery(query);
  if (!qVec?.length) return [];

  const rows = await db
    .select({
      id: memories.id,
      content: memories.content,
      kind: memories.kind,
      subject: memories.subject,
      predicate: memories.predicate,
      object: memories.object,
      confidence: memories.confidence,
      updated_at: memories.updatedAt,
      embeddingJson: memoryEmbeddings.embeddingJson
    })
    .from(memoryEmbeddings)
    .innerJoin(memories, eq(memoryEmbeddings.memoryId, memories.id))
    .where(and(eq(memoryEmbeddings.userId, userId), activeMemoryClause()))
    .orderBy(desc(memories.updatedAt))
    .limit(120);

  const now = Date.now();
  return rows
    .map((row) => {
      const sim = cosineSimilarity(qVec, row.embeddingJson ?? []);
      return {
        id: row.id,
        content: row.content,
        kind: row.kind,
        subject: row.subject,
        predicate: row.predicate,
        object: row.object,
        confidence: row.confidence,
        updated_at: row.updated_at,
        relevance: sim,
        rank_score: rankScore(sim, row.confidence ?? 50, row.updated_at, now),
        match_type: "vector" as const
      };
    })
    .filter((h) => h.relevance >= 0.25)
    .sort((a, b) => b.rank_score - a.rank_score)
    .slice(0, limit);
}

export async function retrieveMemories(
  userId: string,
  query: string,
  options?: { limit?: number }
): Promise<MemoryHit[]> {
  const normalizedQuery = query.trim().slice(0, 500);
  if (!normalizedQuery) return [];
  const limit = Math.min(MAX_MEMORY_RESULTS, Math.max(1, options?.limit ?? MAX_MEMORY_RESULTS));

  const [fts, sub, tokens, vectors] = await Promise.all([
    ftsSearch(userId, normalizedQuery, limit).catch(() => [] as MemoryHit[]),
    substringSearch(userId, normalizedQuery, limit).catch(() => [] as MemoryHit[]),
    tokenOverlapSearch(userId, normalizedQuery, limit).catch(() => [] as MemoryHit[]),
    vectorMemorySearch(userId, normalizedQuery, limit).catch(() => [] as MemoryHit[])
  ]);

  const merged = mergeHits([...fts, ...sub, ...tokens, ...vectors], Math.max(limit, 12));
  if (!rerankEnabled() || merged.length <= 1) {
    return merged.slice(0, limit);
  }
  try {
    const ranked = await rerankPassages(
      normalizedQuery,
      merged.map((h) => h.content),
      { topK: limit }
    );
    const byIndex = new Map(ranked.map((r, order) => [r.index, { order, logit: r.logit }]));
    return merged
      .map((hit, index) => {
        const r = byIndex.get(index);
        if (!r) return { ...hit, rank_score: hit.rank_score * 0.5 };
        return { ...hit, rank_score: hit.rank_score * 0.35 + (r.logit + 10) * 0.05 + (1 - r.order / Math.max(1, ranked.length)) * 0.6 };
      })
      .sort((a, b) => b.rank_score - a.rank_score)
      .slice(0, limit);
  } catch (error) {
    console.warn("rerankPassages failed; using hybrid scores:", error);
    return merged.slice(0, limit);
  }
}

export async function searchSavedMemories(userId: string, query: string) {
  return retrieveMemories(userId, query);
}

/** Index one memory into memory_embeddings (best-effort). */
export async function indexMemoryEmbedding(
  userId: string,
  memoryId: string,
  content: string
): Promise<boolean> {
  if (!embeddingsEnabled()) return false;
  try {
    const [vec] = await embedPassages([content]);
    if (!vec?.length) return false;
    await db
      .insert(memoryEmbeddings)
      .values({
        memoryId,
        userId,
        embeddingJson: vec,
        model: config.EMBEDDING_MODEL,
        dims: vec.length,
        updatedAt: new Date()
      })
      .onConflictDoUpdate({
        target: memoryEmbeddings.memoryId,
        set: {
          embeddingJson: vec,
          model: config.EMBEDDING_MODEL,
          dims: vec.length,
          updatedAt: new Date()
        }
      });
    return true;
  } catch (error) {
    console.warn("indexMemoryEmbedding failed:", error);
    return false;
  }
}

export async function deleteMemoryEmbedding(memoryId: string): Promise<void> {
  try {
    await db.delete(memoryEmbeddings).where(eq(memoryEmbeddings.memoryId, memoryId));
  } catch {
    /* table may not exist yet */
  }
}

/** Chunk + embed a document into document_chunks (document RAG namespace). */
export async function indexDocumentChunks(input: {
  userId: string;
  documentId: string;
  text: string;
}): Promise<{ chunks: number; embedded: number }> {
  const pieces = chunkText(input.text);
  if (!pieces.length) return { chunks: 0, embedded: 0 };

  await db.delete(documentChunks).where(eq(documentChunks.documentId, input.documentId));

  let vectors: number[][] = [];
  if (embeddingsEnabled()) {
    try {
      vectors = await embedPassages(pieces);
    } catch (error) {
      console.warn("document embed batch failed:", error);
    }
  }

  let embedded = 0;
  for (let i = 0; i < pieces.length; i++) {
    const emb = vectors[i];
    if (emb?.length) embedded += 1;
    const piece = pieces[i] ?? "";
    await db.insert(documentChunks).values({
      userId: input.userId,
      documentId: input.documentId,
      chunkIndex: i,
      content: piece,
      tokenEstimate: Math.ceil(piece.length / 4),
      embeddingJson: emb?.length ? emb : null,
      model: emb?.length ? config.EMBEDDING_MODEL : null,
      dims: emb?.length ?? null
    });
  }
  return { chunks: pieces.length, embedded };
}

/** Retrieve document chunks (never mixed into personal memory ranking). */
export async function retrieveDocumentChunks(
  userId: string,
  query: string,
  options?: { limit?: number; documentId?: string }
): Promise<DocumentChunkHit[]> {
  const normalizedQuery = query.trim().slice(0, 500);
  if (!normalizedQuery) return [];
  const limit = Math.min(MAX_DOC_CHUNK_RESULTS, Math.max(1, options?.limit ?? MAX_DOC_CHUNK_RESULTS));

  const where = [eq(documentChunks.userId, userId)];
  if (options?.documentId) where.push(eq(documentChunks.documentId, options.documentId));

  const rows = await db
    .select({
      chunk_id: documentChunks.id,
      document_id: documentChunks.documentId,
      chunk_index: documentChunks.chunkIndex,
      content: documentChunks.content,
      embeddingJson: documentChunks.embeddingJson,
      title: academicDocuments.title,
      course: academicDocuments.course
    })
    .from(documentChunks)
    .innerJoin(academicDocuments, eq(documentChunks.documentId, academicDocuments.id))
    .where(and(...where))
    .orderBy(desc(documentChunks.createdAt))
    .limit(200);

  const tokens = normalizedTokens(normalizedQuery);
  const qVec = embeddingsEnabled() ? await embedQuery(normalizedQuery) : null;

  const scored: DocumentChunkHit[] = rows.map((row) => {
    const searchable = row.content.toLocaleLowerCase();
    const overlap = tokens.length
      ? tokens.filter((t) => searchable.includes(t)).length / tokens.length
      : 0;
    const sim = qVec && row.embeddingJson ? cosineSimilarity(qVec, row.embeddingJson) : 0;
    const score = Math.max(overlap * 0.45, sim * 0.85);
    const match_type: DocumentChunkHit["match_type"] =
      sim >= 0.25 && overlap >= 0.2 ? "merged" : sim >= overlap ? "vector" : "full_text";
    return {
      chunk_id: row.chunk_id,
      document_id: row.document_id,
      title: row.title,
      course: row.course,
      chunk_index: row.chunk_index,
      content: row.content,
      score,
      match_type
    };
  });

  return scored
    .filter((h) => h.score >= 0.12)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export async function searchAcademicSources(userId: string, query: string, course?: string) {
  const normalizedQuery = query.trim().slice(0, 500);
  if (!normalizedQuery) return [];

  const vector = academicSearchVector();
  const tsQuery = sql`websearch_to_tsquery('english', ${normalizedQuery})`;
  const where = [
    eq(academicDocuments.userId, userId),
    isNotNull(academicDocuments.extractedText),
    sql`numnode(${tsQuery}) > 0`,
    sql`${vector} @@ ${tsQuery}`
  ];
  const normalizedCourse = course?.trim();
  if (normalizedCourse) {
    where.push(ilike(academicDocuments.course, `%${normalizedCourse.slice(0, 100)}%`));
  }

  return db
    .select({
      document_id: academicDocuments.id,
      title: academicDocuments.title,
      course: academicDocuments.course,
      original_name: academicDocuments.originalName,
      status: academicDocuments.status,
      relevance: sql<number>`ts_rank_cd(${vector}, ${tsQuery}, 32)`,
      excerpt: sql<string>`ts_headline(
        'english',
        coalesce(${academicDocuments.extractedText}, ''),
        ${tsQuery},
        'MaxFragments=3, MaxWords=48, MinWords=12, StartSel=【, StopSel=】'
      )`
    })
    .from(academicDocuments)
    .where(and(...where))
    .orderBy(desc(sql`ts_rank_cd(${vector}, ${tsQuery}, 32)`))
    .limit(MAX_ACADEMIC_RESULTS);
}

export async function diagnoseNativeMemory(userId: string): Promise<{
  backend: "native_postgres";
  sample_count: number;
  embeddings_enabled: boolean;
  fts_ok: boolean;
}> {
  const rows = await db
    .select({ id: memories.id })
    .from(memories)
    .where(and(eq(memories.userId, userId), activeMemoryClause()))
    .limit(5);
  let ftsOk = true;
  try {
    await retrieveMemories(userId, "test", { limit: 1 });
  } catch {
    ftsOk = false;
  }
  return {
    backend: "native_postgres",
    sample_count: rows.length,
    embeddings_enabled: embeddingsEnabled(),
    fts_ok: ftsOk
  };
}

// silence unused import when vectorLiteral reserved for future pgvector SQL path
void vectorLiteral;
