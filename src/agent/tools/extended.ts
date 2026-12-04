import { and, asc, desc, eq, gt, ilike, isNull, lte, or } from "drizzle-orm";
import { lstat, mkdir, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { isIP } from "node:net";
import { lookup } from "node:dns/promises";
import { db } from "../../db/client.js";
import { memories, scheduledJobs, users } from "../../db/schema.js";
import { config } from "../../config.js";
import { diagnoseNativeMemory, indexMemoryEmbedding, deleteMemoryEmbedding, searchSavedMemories } from "../nativeRag.js";
import type { ToolProgressReporter } from "../progress.js";
import { assertTimestampMatchesTimezone, formatDateTimeInTimezone, getUserTimezone, isValidTimezone } from "../clock.js";
import { cancelWorkflow, createWorkflow, listWorkflows, pauseWorkflow } from "../workflows.js";
import { composeReminderMessage } from "../reminderMessage.js";
import { calendarTool } from "../calendar.js";
import { creepyScrape, isCreepyCrawleyConfigured } from "./creepyCrawley.js";

const MAX_FILE_BYTES = 1_000_000;
const MAX_FETCH_BYTES = 40_000;

function userWorkspace(telegramId: string): string {
  if (!/^\d{1,25}$/.test(telegramId)) throw new Error("Invalid user context.");
  return path.resolve(config.FILE_WORKSPACE, telegramId);
}

async function safePath(telegramId: string, relativePath: string, allowMissing = false): Promise<string> {
  if (!relativePath || path.isAbsolute(relativePath) || relativePath.includes("\0")) {
    throw new Error("A relative workspace path is required.");
  }

  const configuredRoot = userWorkspace(telegramId);
  await mkdir(configuredRoot, { recursive: true });
  const root = await realpath(configuredRoot);
  const target = path.resolve(root, relativePath);

  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error("Path is outside your workspace.");
  }

  // Inspect every existing path component before creating anything. In
  // particular, never follow a workspace symlink to an external location.
  const segments = path.relative(root, target).split(path.sep).filter(Boolean);
  let cursor = root;
  let missing = false;

  for (const segment of segments) {
    cursor = path.join(cursor, segment);
    if (missing) continue;
    try {
      const info = await lstat(cursor);
      if (info.isSymbolicLink()) {
        throw new Error("Symbolic links are not allowed in the workspace.");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      if (!allowMissing) throw error;
      missing = true;
    }
  }

  if (!allowMissing) {
    const resolved = await realpath(target);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      throw new Error("Path is outside your workspace.");
    }
    return resolved;
  }

  const parent = path.dirname(target);
  await mkdir(parent, { recursive: true });
  const resolvedParent = await realpath(parent);
  if (resolvedParent !== root && !resolvedParent.startsWith(root + path.sep)) {
    throw new Error("Path is outside your workspace.");
  }

  // Recheck after directory creation to catch a path component that changed
  // while the parent directories were being prepared.
  cursor = root;
  for (const segment of segments) {
    cursor = path.join(cursor, segment);
    try {
      const info = await lstat(cursor);
      if (info.isSymbolicLink()) {
        throw new Error("Symbolic links are not allowed in the workspace.");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") break;
      throw error;
    }
  }

  return target;
}

function isPrivateAddress(address: string): boolean {
  const normalized = address.toLowerCase().replace(/^\[|\]$/g, "");
  const family = isIP(normalized);

  if (family === 4) {
    const [first = -1, second = -1, third = -1] = normalized.split(".").map(Number);
    return first === 0 || first === 10 || first === 127 || first >= 224 ||
      (first === 100 && second >= 64 && second <= 127) ||
      (first === 169 && second === 254) ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168) ||
      (first === 192 && second === 0 && third === 0) ||
      (first === 198 && (second === 18 || second === 19)) ||
      (first === 198 && second === 51 && third === 100) ||
      (first === 203 && second === 0 && third === 113);
  }

  if (family !== 6) return true;

  if (normalized.startsWith("::ffff:")) {
    const mapped = normalized.slice(7);
    if (isIP(mapped) === 4) return isPrivateAddress(mapped);
    const groups = mapped.split(":").slice(-2);
    if (groups.length === 2) {
      const high = Number.parseInt(groups[0]!, 16);
      const low = Number.parseInt(groups[1]!, 16);
      if (Number.isFinite(high) && Number.isFinite(low)) {
        return isPrivateAddress([
          high >> 8, high & 255, low >> 8, low & 255
        ].join("."));
      }
    }
    return true;
  }

  // Only globally routable IPv6 unicast addresses in 2000::/3 are eligible.
  // Explicitly reject documentation, transition and tunnelling ranges.
  const firstGroup = Number.parseInt(normalized.split(":")[0] || "0", 16);
  return firstGroup < 0x2000 || firstGroup > 0x3fff ||
    normalized.startsWith("2001:db8:") ||
    normalized.startsWith("2001:0000:") ||
    normalized.startsWith("2002:");
}

async function validatePublicUrl(raw: string): Promise<URL> {
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Only public HTTP(S) URLs are supported.");
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (url.port && !["80", "443"].includes(url.port)) {
    throw new Error("Only standard HTTP and HTTPS ports are allowed.");
  }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new Error("Private network addresses are not allowed.");
  }
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (!addresses.length || addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new Error("Private network addresses are not allowed.");
  }
  return url;
}

export async function fetchUrl(input: { url: string }, onProgress?: ToolProgressReporter): Promise<unknown> {
  // Prefer Creepy Crawley scrape for readable article text when configured.
  if (isCreepyCrawleyConfigured()) {
    try {
      await onProgress?.({ type: "tool_progress", tool: "fetch", stage: "fetch_reading" });
      const scraped = await creepyScrape(input.url);
      return {
        url: scraped.url,
        title: scraped.title,
        status: 200,
        contentType: "text/plain",
        fetched_at: scraped.fetched_at,
        provider: scraped.provider,
        content_truncated: scraped.content_truncated ?? false,
        structured: scraped.structured,
        content: (scraped.content || "").slice(0, MAX_FETCH_BYTES)
      };
    } catch (error) {
      console.warn("Creepy Crawley scrape failed; falling back to direct fetch:", error);
    }
  }

  let url = await validatePublicUrl(input.url);
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await fetch(url, {
      redirect: "manual",
      headers: { "user-agent": "NallyHermes/1.0" },
      signal: AbortSignal.timeout(15_000)
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || redirects === 3) throw new Error("Too many or invalid redirects.");
      url = await validatePublicUrl(new URL(location, url).toString());
      await onProgress?.({ type: "tool_progress", tool: "fetch", stage: "fetch_redirect" });
      continue;
    }
    if (!response.ok) throw new Error(`Fetch failed with HTTP ${response.status}.`);
    const type = response.headers.get("content-type") ?? "";
    if (!/(text\/|application\/(json|xml|javascript|xhtml\+xml))/.test(type)) {
      throw new Error("This tool only retrieves text-based web content.");
    }
    await onProgress?.({ type: "tool_progress", tool: "fetch", stage: "fetch_reading" });
    const text = await response.text();
    return {
      url: url.toString(),
      status: response.status,
      contentType: type,
      fetched_at: new Date().toISOString(),
      last_modified: response.headers.get("last-modified"),
      provider: "direct",
      content: text.slice(0, MAX_FETCH_BYTES)
    };
  }
  throw new Error("Unable to fetch this URL.");
}

type FileInput = { operation: "read" | "write" | "edit" | "grep" | "delete" | "list" | "mkdir"; path: string; content?: string; search?: string; replace?: string };
export async function fileIO(telegramId: string, input: FileInput, onProgress?: ToolProgressReporter): Promise<unknown> {
  const target = await safePath(telegramId, input.path, ["write", "mkdir"].includes(input.operation));
  await onProgress?.({ type: "tool_progress", tool: "file_io", stage: "file_processing", operation: input.operation, path: input.path });
  switch (input.operation) {
    case "read": {
      const info = await stat(target);
      if (!info.isFile() || info.size > MAX_FILE_BYTES) throw new Error("File is too large or not a regular file.");
      return { path: input.path, content: await readFile(target, "utf8") };
    }
    case "write": {
      if (typeof input.content !== "string" || Buffer.byteLength(input.content) > MAX_FILE_BYTES) throw new Error("Content is missing or exceeds the 1 MB limit.");
      await writeFile(target, input.content, { encoding: "utf8", flag: "w" });
      return { success: true, path: input.path };
    }
    case "edit": {
      if (!input.search || typeof input.replace !== "string") throw new Error("Both search and replace text are required.");
      const current = await readFile(target, "utf8");
      if (!current.includes(input.search)) throw new Error("The target text was not found.");
      const updated = current.replace(input.search, input.replace);
      if (Buffer.byteLength(updated) > MAX_FILE_BYTES) throw new Error("Edited file exceeds the 1 MB limit.");
      await writeFile(target, updated, "utf8");
      return { success: true, path: input.path };
    }
    case "delete":
      await rm(target, { recursive: false, force: false });
      return { success: true, path: input.path };
    case "mkdir":
      await mkdir(target, { recursive: true });
      return { success: true, path: input.path };
    case "list": {
      const entries = await readdir(target, { withFileTypes: true });
      return entries.slice(0, 200).map((entry) => ({ name: entry.name, type: entry.isDirectory() ? "directory" : "file" }));
    }
    case "grep": {
      if (!input.search) throw new Error("A search string is required.");
      const matches: Array<{ path: string; line: number; text: string }> = [];
      const walk = async (dir: string, prefix: string): Promise<void> => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          if (matches.length >= 100) return;
          const full = path.join(dir, entry.name);
          const relative = path.join(prefix, entry.name);
          if (entry.isDirectory()) await walk(full, relative);
          else if (entry.isFile() && (await stat(full)).size <= MAX_FILE_BYTES) {
            const lines = (await readFile(full, "utf8")).split(/\r?\n/);
            lines.forEach((line, index) => { if (line.includes(input.search!) && matches.length < 100) matches.push({ path: relative, line: index + 1, text: line.slice(0, 500) }); });
          }
        }
      };
      const info = await stat(target);
      if (info.isDirectory()) await walk(target, input.path);
      else {
        const lines = (await readFile(target, "utf8")).split(/\r?\n/);
        lines.forEach((line, index) => { if (line.includes(input.search!) && matches.length < 100) matches.push({ path: input.path, line: index + 1, text: line.slice(0, 500) }); });
      }
      return { matches };
    }
  }
}

async function getUserId(telegramId: string): Promise<string> {
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.telegramId, telegramId)).limit(1);
  if (!user) throw new Error("User profile is not ready yet.");
  return user.id;
}

const SENSITIVE_MEMORY =
  /\b(password|passcode|otp|one[- ]time code|ssn|social security|credit card|card number|cvv|bank account|private key|secret key|api[- ]?key|seed phrase|recovery phrase)\b/i;

type MemoryInput = { operation: "recall" | "remember" | "forget" | "update"; content?: string; id?: string; query?: string; kind?: "fact" | "preference" | "project" | "commitment" | "entity" | "episode"; subject?: string; predicate?: string; object?: string; confidence?: number; expires_at?: string; confirmed_sensitive?: boolean };
export async function memoryTool(telegramId: string, input: MemoryInput, onProgress?: ToolProgressReporter): Promise<unknown> {
  const userId = await getUserId(telegramId);
  switch (input.operation) {
    case "remember": {
      if (!input.content?.trim() || input.content.length > 4000) throw new Error("Memory content must be 1–4000 characters.");
      if (SENSITIVE_MEMORY.test(input.content) && input.confirmed_sensitive !== true) {
        return {
          status: "needs_consent",
          message: "This looks like sensitive personal data. Ask the user to confirm they want it stored, then call remember again with confirmed_sensitive=true only if they clearly agree."
        };
      }
      const confidence = Math.min(100, Math.max(0, Math.round(input.confidence ?? 80)));
      const expiresAt = input.expires_at ? new Date(input.expires_at) : undefined;
      if (expiresAt && !Number.isFinite(expiresAt.getTime())) throw new Error("expires_at must be a valid ISO-8601 timestamp.");
      const [saved] = await db.insert(memories).values({ userId, content: input.content.trim(), kind: input.kind ?? "fact", subject: input.subject?.trim().slice(0, 200) || null, predicate: input.predicate?.trim().slice(0, 200) || null, object: input.object?.trim().slice(0, 500) || null, confidence, source: "user", expiresAt: expiresAt ?? null, lastConfirmedAt: new Date() }).returning({ id: memories.id, content: memories.content, kind: memories.kind, subject: memories.subject, predicate: memories.predicate, object: memories.object, confidence: memories.confidence });
      if (!saved) throw new Error("Memory could not be saved.");
      void indexMemoryEmbedding(userId, saved.id, saved.content);
      return { ...saved, search_index: "native_postgres_hybrid" };
    }
    case "recall": {
      if (input.query) await onProgress?.({ type: "tool_progress", tool: "memory", stage: "memory_retrieving" });
      const rows = input.query
        ? await searchSavedMemories(userId, input.query)
        : await db.select({
            id: memories.id,
            content: memories.content,
            kind: memories.kind,
            subject: memories.subject,
            predicate: memories.predicate,
            object: memories.object,
            confidence: memories.confidence,
            updated_at: memories.updatedAt
          }).from(memories).where(and(
            eq(memories.userId, userId),
            or(isNull(memories.expiresAt), gt(memories.expiresAt, new Date()))
          )).orderBy(desc(memories.updatedAt)).limit(20);
      return {
        memories: rows,
        retrieval_method: input.query ? "native_postgres_full_text" : "recent_structured_memories",
        retrieval_status: rows.length ? "matched" : "no_match",
        note: "These are this user's saved memories, retrieved directly from the application database. Native Postgres RAG only (FTS + optional embeddings). LightRAG is not used."
      };
    }
    case "forget": {
      if (!input.id) throw new Error("Provide the memory ID to forget.");
      const [existing] = await db.select({ id: memories.id }).from(memories)
        .where(and(eq(memories.id, input.id), eq(memories.userId, userId))).limit(1);
      if (!existing) return { deleted: false };
      const removed = await db.delete(memories).where(and(eq(memories.id, input.id), eq(memories.userId, userId))).returning({ id: memories.id });
      if (removed[0]?.id) await deleteMemoryEmbedding(removed[0].id);
      return { deleted: removed.length > 0, search_index_cleanup: "native_embedding_row" };
    }
    case "update": {
      if (!input.id || !input.content?.trim() || input.content.length > 4000) throw new Error("A memory ID and new content (1–4000 characters) are required.");
      const [existing] = await db.select({ id: memories.id }).from(memories)
        .where(and(eq(memories.id, input.id), eq(memories.userId, userId))).limit(1);
      if (!existing) return { updated: false };
      const [updated] = await db.update(memories).set({ content: input.content.trim(), kind: input.kind ?? undefined, subject: input.subject?.trim().slice(0, 200) || undefined, predicate: input.predicate?.trim().slice(0, 200) || undefined, object: input.object?.trim().slice(0, 500) || undefined, confidence: input.confidence === undefined ? undefined : Math.min(100, Math.max(0, Math.round(input.confidence))), lastConfirmedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(memories.id, input.id), eq(memories.userId, userId))).returning({ id: memories.id, content: memories.content });
      if (!updated) return { updated: false };
      void indexMemoryEmbedding(userId, updated.id, updated.content);
      return { ...updated, search_index: "native_postgres_hybrid" };
    }
  }
}

type Recurrence = "daily" | "weekly" | "monthly";
type ScheduleInput = { operation: "create" | "list" | "cancel"; task?: string; run_at?: string; recurrence?: Recurrence; timezone?: string; id?: string };

function zonedParts(date: Date, timezone: string): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: value("year"), month: value("month"), day: value("day"), hour: value("hour"), minute: value("minute"), second: value("second") };
}

function localTimeToUtc(parts: ReturnType<typeof zonedParts>, timezone: string): Date {
  let guess = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  for (let i = 0; i < 4; i++) {
    const actual = zonedParts(new Date(guess), timezone);
    const represented = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second);
    const desired = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    guess += desired - represented;
  }
  return new Date(guess);
}

function nextOccurrence(previous: Date, recurrence: Recurrence, timezone: string): Date {
  const parts = zonedParts(previous, timezone);
  if (recurrence === "daily" || recurrence === "weekly") {
    const next = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + (recurrence === "daily" ? 1 : 7)));
    parts.year = next.getUTCFullYear(); parts.month = next.getUTCMonth() + 1; parts.day = next.getUTCDate();
  } else {
    const year = parts.month === 12 ? parts.year + 1 : parts.year;
    const month = parts.month === 12 ? 1 : parts.month + 1;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    parts.year = year; parts.month = month; parts.day = Math.min(parts.day, lastDay);
  }
  const next = localTimeToUtc(parts, timezone);
  if (next <= previous) throw new Error("Could not calculate the next recurring schedule.");
  return next;
}

export async function scheduleTool(telegramId: string, input: ScheduleInput, onProgress?: ToolProgressReporter): Promise<unknown> {
  const userId = await getUserId(telegramId);
  if (input.operation === "create") {
    if (!input.task?.trim() || input.task.trim().length > 1000 || Buffer.byteLength(input.task.trim(), "utf8") > 4000 || !input.run_at) {
      throw new Error("A task and ISO-8601 date/time are required.");
    }
    if (/\bwhen\b.+\b(starts?|begins?|ends?|changes?)\b|\bkeep checking\b|\bevery\s+\d+\s*(minutes?|hours?)\b/i.test(input.task) && !input.recurrence) {
      throw new Error("This is an event-monitoring request, not a fixed reminder. Use a workflow instead of guessing a clock time.");
    }
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(input.run_at)) {
      throw new Error("run_at must be ISO-8601 with an explicit Z or timezone offset.");
    }
    const runAt = new Date(input.run_at);
    if (!Number.isFinite(runAt.getTime()) || runAt <= new Date() || runAt.getTime() > Date.now() + 365 * 86400_000) {
      throw new Error("The first run must be in the future and within one year.");
    }

    const timezone = input.timezone ?? await getUserTimezone(telegramId);
    if (!isValidTimezone(timezone)) throw new Error("Invalid IANA timezone.");
    assertTimestampMatchesTimezone(input.run_at, runAt, timezone);
    if (input.recurrence && !["daily", "weekly", "monthly"].includes(input.recurrence)) {
      throw new Error("Recurrence must be daily, weekly, or monthly.");
    }
    if (input.recurrence && input.recurrence === "daily" && runAt.getTime() > Date.now() + 365 * 86400_000) throw new Error("Recurring schedules must begin within one year.");

    const calendarWindow = await calendarTool(telegramId, {
      operation: "list",
      from: new Date(runAt.getTime() - 30 * 60_000).toISOString(),
      to: new Date(runAt.getTime() + 30 * 60_000).toISOString(),
      timezone
    });
    if (Array.isArray(calendarWindow) && calendarWindow.length > 0) {
      return {
        scheduled: false,
        requires_confirmation: true,
        reason: "A calendar event overlaps the requested reminder time.",
        calendar_conflicts: calendarWindow
      };
    }

    await onProgress?.({ type: "tool_progress", tool: "schedule", stage: "schedule_saving" });
    const [job] = await db.insert(scheduledJobs).values({
      userId,
      task: input.task.trim(),
      runAt,
      recurrence: input.recurrence ?? null,
      timezone
    }).returning({
      id: scheduledJobs.id,
      task: scheduledJobs.task,
      runAt: scheduledJobs.runAt,
      recurrence: scheduledJobs.recurrence,
      timezone: scheduledJobs.timezone
    });
    return job ? { ...job, run_at_local: formatDateTimeInTimezone(job.runAt, timezone) } : null;
  }

  if (input.operation === "list") {
    const jobs = await db.select({
      id: scheduledJobs.id,
      task: scheduledJobs.task,
      runAt: scheduledJobs.runAt,
      recurrence: scheduledJobs.recurrence,
      timezone: scheduledJobs.timezone,
      status: scheduledJobs.status
    }).from(scheduledJobs)
      .where(eq(scheduledJobs.userId, userId))
      .orderBy(asc(scheduledJobs.runAt))
      .limit(50);
    const fallbackTimezone = await getUserTimezone(telegramId);
    return jobs.map((job) => ({
      ...job,
      run_at_local: formatDateTimeInTimezone(job.runAt, job.timezone ?? fallbackTimezone)
    }));
  }

  if (!input.id || !/^[0-9a-f-]{20,100}$/i.test(input.id)) throw new Error("Provide a valid scheduled job ID to cancel.");
  const cancelled = await db.update(scheduledJobs).set({ status: "cancelled" })
    .where(and(eq(scheduledJobs.id, input.id), eq(scheduledJobs.userId, userId), eq(scheduledJobs.status, "pending")))
    .returning({ id: scheduledJobs.id });
  return { cancelled: cancelled.length > 0 };
}

type WorkflowInput = {
  operation: "create" | "list" | "pause" | "cancel";
  name?: string;
  instructions?: string;
  run_at?: string;
  recurrence?: "once" | "daily" | "weekly" | "monthly";
  max_runs?: number;
  until_at?: string;
  timezone?: string;
  allowed_tools?: string[];
  approval_policy?: string;
  output_destination?: "telegram";
  id?: string;
};

export async function workflowTool(telegramId: string, input: WorkflowInput): Promise<unknown> {
  if (input.operation === "list") return listWorkflows(telegramId);
  if (!input.id && (input.operation === "pause" || input.operation === "cancel")) throw new Error("Provide a workflow ID.");
  if (input.operation === "pause") return { paused: await pauseWorkflow(telegramId, input.id!) };
  if (input.operation === "cancel") return { cancelled: await cancelWorkflow(telegramId, input.id!) };
  if (!input.name || !input.instructions || !input.run_at) {
    throw new Error("A workflow name, instructions, and first run are required.");
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(input.run_at)) {
    throw new Error("run_at must be ISO-8601 with an explicit Z or timezone offset.");
  }
  const runAt = new Date(input.run_at);
  if (!Number.isFinite(runAt.getTime()) || runAt <= new Date()) throw new Error("The first workflow run must be in the future.");
  let untilAt: Date | undefined;
  if (input.until_at !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(input.until_at)) {
      throw new Error("until_at must be ISO-8601 with an explicit Z or timezone offset.");
    }
    untilAt = new Date(input.until_at);
    if (!Number.isFinite(untilAt.getTime()) || untilAt < runAt) throw new Error("until_at must be at or after the first run.");
  }
  const workflow = await createWorkflow(telegramId, {
    name: input.name,
    instructions: input.instructions,
    runAt,
    recurrence: input.recurrence ?? "once",
    timezone: input.timezone,
    maxRuns: input.max_runs,
    untilAt,
    allowedTools: input.allowed_tools,
    approvalPolicy: input.approval_policy,
    outputDestination: input.output_destination
  });
  return { ...workflow, run_at: workflow.runAt.toISOString(), until_at: workflow.untilAt?.toISOString() ?? null };
}

export function startScheduleWorker(sendMessage: (telegramId: string, text: string) => Promise<unknown>): void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const due = await db.select({ id: scheduledJobs.id, task: scheduledJobs.task, runAt: scheduledJobs.runAt, recurrence: scheduledJobs.recurrence, timezone: scheduledJobs.timezone, telegramId: users.telegramId, firstName: users.firstName, userTimezone: users.timezone })
        .from(scheduledJobs).innerJoin(users, eq(scheduledJobs.userId, users.id))
        .where(and(eq(scheduledJobs.status, "pending"), lte(scheduledJobs.runAt, new Date()))).orderBy(asc(scheduledJobs.runAt)).limit(20);
      for (const job of due) {
        const claimed = await db.update(scheduledJobs).set({ status: "sent" })
          .where(and(eq(scheduledJobs.id, job.id), eq(scheduledJobs.status, "pending"))).returning({ id: scheduledJobs.id });
        if (!claimed.length) continue;
        try {
          const timezone = job.timezone ?? job.userTimezone;
          const localTime = formatDateTimeInTimezone(job.runAt, timezone);
          const message = await composeReminderMessage({
            task: job.task,
            localTime,
            timezone,
            firstName: job.firstName
          });
          await sendMessage(job.telegramId, message);
          if (job.recurrence) {
            const nextRun = nextOccurrence(job.runAt, job.recurrence as Recurrence, job.timezone ?? job.userTimezone);
            await db.update(scheduledJobs).set({ runAt: nextRun, status: "pending" }).where(eq(scheduledJobs.id, job.id));
          }
        } catch (error) {
          await db.update(scheduledJobs).set({ status: "pending" }).where(eq(scheduledJobs.id, job.id));
          console.error("Reminder delivery or recurrence update failed:", error);
        }
      }
    } catch (error) { console.error("Schedule worker failed:", error); }
    finally { running = false; }
  };
  setInterval(() => { void tick(); }, 15_000);
  void tick();
}

export async function checkMemoryPipeline(telegramId: string): Promise<unknown> {
  const rows = await db.select({ id: users.id }).from(users).where(eq(users.telegramId, telegramId)).limit(1);
  const userId = rows[0]?.id;
  if (!userId) return { success: false, error: "user_not_found", backend: "native_postgres" };
  const native = await diagnoseNativeMemory(userId);
  return { success: native.fts_ok, backend: "native_postgres", lightRag: false, ...native };
}
