/**
 * Nally native RAG (TypeScript + Postgres/Neon).
 * Source of truth: `memories` table. No LightRAG dependency.
 *
 * Retrieve pipeline:
 *   1) Postgres FTS (tsvector / websearch_to_tsquery + ts_rank_cd)
 *   2) ILIKE substring boost on content/subject
 *   3) Token-overlap fallback over recent rows
 *   4) Rank: relevance + confidence + recency → top-k
 */
import { and, desc, eq, gt, ilike, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { academicDocuments, memories } from "../db/schema.js";

const MAX_MEMORY_RESULTS = 8;
const MAX_MEMORY_FALLBACK_SCAN = 48;
const MAX_ACADEMIC_RESULTS = 8;
const RECENCY_HALF_LIFE_MS = 30 * 86_400_000;

export type MemoryMatchType = "full_text" | "substring" | "token_overlap" | "merged";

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
  const rel = Math.max(0, relevance);
  return rel * 0.6 + conf * 0.25 + recency * 0.15;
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
        or(
          ilike(memories.content, pattern),
          ilike(memories.subject, pattern),
          ilike(memories.object, pattern)
        )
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

/**
 * Primary native RAG entrypoint for personal memory.
 * Hybrid FTS + substring + token overlap, merged and re-ranked.
 */
export async function retrieveMemories(
  userId: string,
  query: string,
  options?: { limit?: number }
): Promise<MemoryHit[]> {
  const normalizedQuery = query.trim().slice(0, 500);
  if (!normalizedQuery) return [];
  const limit = Math.min(MAX_MEMORY_RESULTS, Math.max(1, options?.limit ?? MAX_MEMORY_RESULTS));

  const [fts, sub, tokens] = await Promise.all([
    ftsSearch(userId, normalizedQuery, limit).catch(() => [] as MemoryHit[]),
    substringSearch(userId, normalizedQuery, limit).catch(() => [] as MemoryHit[]),
    tokenOverlapSearch(userId, normalizedQuery, limit).catch(() => [] as MemoryHit[])
  ]);

  return mergeHits([...fts, ...sub, ...tokens], limit);
}

/** @deprecated Use retrieveMemories */
export async function searchSavedMemories(userId: string, query: string) {
  return retrieveMemories(userId, query);
}

/** Search only this user's extracted academic source text (library, not personal memory). */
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

/**
 * Native "index" is a no-op: rows in `memories` are already the index.
 * Kept so call sites can stay symmetric with insert/delete.
 */
export async function indexMemoryLocal(_telegramId: string, _memoryId: string, _content: string): Promise<boolean> {
  return true;
}

export async function diagnoseNativeMemory(userId: string): Promise<{
  backend: "native_postgres";
  sample_count: number;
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
  return { backend: "native_postgres", sample_count: rows.length, fts_ok: ftsOk };
}
