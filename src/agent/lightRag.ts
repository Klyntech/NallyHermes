/**
 * @deprecated LightRAG has been removed from the hot path.
 * Nally uses native TypeScript RAG on Postgres (see nativeRag.ts).
 * These exports remain as no-op / redirect shims so existing imports compile.
 */
import { db } from "../db/client.js";
import { users } from "../db/schema.js";
import { eq } from "drizzle-orm";
import { diagnoseNativeMemory, retrieveMemories } from "./nativeRag.js";

/** No-op: memory rows in Neon are the index. */
export async function indexMemory(_telegramId: string, _memoryId: string, _content: string): Promise<boolean> {
  return true;
}

/** Redirect to native hybrid retrieve; returns a plain text blob for legacy callers. */
export async function retrieveMemory(telegramId: string, query: string): Promise<string> {
  const rows = await db.select({ id: users.id }).from(users).where(eq(users.telegramId, telegramId)).limit(1);
  const userId = rows[0]?.id;
  if (!userId || !query.trim()) return "";
  const hits = await retrieveMemories(userId, query);
  return hits.map((h) => h.content).join("\n").slice(0, 4000);
}

/** Academic path no longer uses LightRAG; return empty (use native academic FTS if re-exposed). */
export async function retrieveAcademic(_telegramId: string, _query: string): Promise<string> {
  return "";
}

export async function indexAcademicDocument(_args: {
  telegramId: string;
  documentId: string;
  title?: string;
  text: string;
}): Promise<boolean> {
  return false;
}

export async function deleteMemory(_telegramId: string, _memoryId: string): Promise<void> {
  /* native deletes happen in SQL via memory tool */
}

export async function diagnoseMemoryPipeline(telegramId: string): Promise<{
  backend: string;
  lightRag: false;
  native: Awaited<ReturnType<typeof diagnoseNativeMemory>> | { error: string };
}> {
  try {
    const rows = await db.select({ id: users.id }).from(users).where(eq(users.telegramId, telegramId)).limit(1);
    const userId = rows[0]?.id;
    if (!userId) {
      return { backend: "native_postgres", lightRag: false, native: { error: "user_not_found" } };
    }
    const native = await diagnoseNativeMemory(userId);
    return { backend: "native_postgres", lightRag: false, native };
  } catch (error) {
    return {
      backend: "native_postgres",
      lightRag: false,
      native: { error: error instanceof Error ? error.message : String(error) }
    };
  }
}

/** Rerank bench removed with LightRAG. */
export async function benchmarkRerankers(): Promise<{
  query_passages: number;
  note: string;
}> {
  return {
    query_passages: 0,
    note: "LightRAG/rerank bench removed. Native RAG does not use an external reranker service."
  };
}
