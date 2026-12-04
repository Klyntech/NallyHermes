import { createServer } from "node:http";
import { Bot, InlineKeyboard, InputFile } from "grammy";
import { config } from "./config.js";
import { db, ensureDatabase } from "./db/client.js";
import { users } from "./db/schema.js";
import {
  appendConversationExchange,
  appendConversationMessage,
  completeLatestAwaitingMessage,
  findConversationMessageSource,
  getOrCreateConversation,
  loadConversationHistory,
  setConversationMessageStatus
} from "./db/conversationStore.js";
import { createDesktopPairingCode, createMobilePairingCode, type MobileSession } from "./db/mobileStore.js";
import { handleMobileApiRequest } from "./mobile/http.js";
import { handleAuthRequest, readOAuthEnv } from "./mobile/oauthWeb.js";
import { buildLinkAccountView, handleUnlinkCallback } from "./mobile/linkAccount.js";
import * as oauthStore from "./db/oauthStore.js";
import { handleDesktopApiRequest } from "./desktop/http.js";
import { attachVoiceWebSocket } from "./mobile/voiceSession.js";
import { respond } from "./agent/orchestrator.js";
import { splitAnswerAndSources } from "./agent/sourceAttribution.js";
import { isVoiceConfigured, speechToText, prepareSpokenDelivery } from "./agent/voice/index.js";
import { normalizeTelegramAudio, readResponseWithLimit } from "./agent/voice/audio.js";
import { checkMemoryPipeline, startScheduleWorker } from "./agent/tools/extended.js";
import { startWorkflowWorker } from "./agent/workflows.js";
import { editFormatted, replyFormatted } from "./telegram/presentation.js";
import { formatIngestionGuidance, looksLikeStructuredLabel, parseIngestionCaption } from "./telegram/ingestionMeta.js";
import { benchmarkRerankers } from "./agent/lightRag.js";
import { displayProgress } from "./agent/progress.js";
import { getDefaultTimezone, getUserTimezone, setUserTimezone } from "./agent/clock.js";
import type { ProgressEvent } from "./agent/progress.js";
import type { ChatCompletionMessageParam } from "openai/resources/index.js";
import { ingestAcademicDocument } from "./academic/ingestion.js";
import { updateAcademicDocumentMetadata } from "./academic/store.js";
import {
  claimPendingApproval,
  getLatestPendingForUser,
  getPendingApproval,
  grantAlwaysAllow,
  isPendingExpired,
  markPending
} from "./agent/approvals.js";
import { callV22Operation } from "./connectors/v22.js";
import { fileIO, memoryTool, scheduleTool, workflowTool } from "./agent/tools/extended.js";
import { calendarTool } from "./agent/calendar.js";
import { callGitHubOperation } from "./connectors/github.js";

const bot = new Bot(config.TELEGRAM_BOT_TOKEN);

async function notifyApprovalIfNeeded(chatId: number | undefined, event: ProgressEvent): Promise<boolean> {
  if (!chatId) return false;
  if (event.type !== "tool_progress" || event.stage !== "approval_required") return false;
  const pendingId = event.pending_id;
  if (!pendingId) return false;
  try {
    await sendApprovalKeyboard(chatId, pendingId, event.summary ?? "Write operation");
    console.info("approval.keyboard_sent", JSON.stringify({ chatId, pending_id: pendingId }));
  } catch (error) {
    console.error("approval.keyboard_failed", JSON.stringify({
      chatId,
      pending_id: pendingId,
      error: error instanceof Error ? error.message : String(error)
    }));
  }
  return true;
}

async function sendApprovalKeyboard(
  chatId: number,
  pendingId: string,
  summary: string
): Promise<void> {
  const keyboard = new InlineKeyboard()
    .text("Allow", `appr:allow:${pendingId}`)
    .text("Deny", `appr:deny:${pendingId}`)
    .text("Always Allow", `appr:always:${pendingId}`);
  await bot.api.sendMessage(
    chatId,
    `Approval needed\n${summary}\n\nTap a button below, or reply with yes / no / always.`,
    { reply_markup: keyboard }
  );
}

async function saveApprovalContinuation(telegramId: string, answer: string | null): Promise<void> {
  if (answer === null) return;
  const conversationId = await getOrCreateConversation(telegramId, telegramId);
  await completeLatestAwaitingMessage(conversationId, answer);
  publishMobileActivity(telegramId, { type: "response_ready" });
}

/** Map common short replies onto the three approval decisions. */
function parseTextApprovalDecision(text: string): "deny" | "allow" | "always" | null {
  const t = text.trim().toLowerCase();
  if (!t || t.length > 32) return null;
  if (/^(no|n|deny|cancel|stop|reject)$/i.test(t)) return "deny";
  if (/^(yes|y|ok|okay|allow|approve|go|do it|proceed)$/i.test(t)) return "allow";
  if (/^(always|always allow|always approve|remember)$/i.test(t)) return "always";
  return null;
}

/**
 * Text-path fallback when the inline keyboard did not appear or the user prefers typing.
 * Returns true when a pending approval was found and handled (caller should stop).
 */
async function handleTextApprovalDecision(
  ctx: { chat: { id: number }; reply: (text: string) => Promise<unknown> },
  telegramId: string,
  decision: "deny" | "allow" | "always"
): Promise<boolean> {
  const pending = await getLatestPendingForUser(telegramId);
  if (!pending) return false;

  if (decision === "deny") {
    await markPending(pending.id, "denied");
    const resumeRequest = typeof pending.arguments.__resume_request === "string"
      ? pending.arguments.__resume_request
      : undefined;
    if (!resumeRequest) {
      await ctx.reply(`Denied: ${pending.summary}`);
      return true;
    }
    await ctx.reply("Denied. Continuing your request…");
    const continuation = await respond(
      [],
      [
        "Continue the user's previously paused request through the orchestra.",
        "The requested mutation was denied. Do not retry or re-execute it.",
        `Original request: ${resumeRequest}`,
        `Denied operation: ${pending.summary}`,
        "Explain the limitation briefly and finish the request using only safe verified information."
      ].join("\n\n"),
      telegramId,
      async (event) => {
        publishMobileActivity(telegramId, event);
        await notifyApprovalIfNeeded(ctx.chat.id, event);
      }
    );
    await saveApprovalContinuation(telegramId, continuation);
    if (continuation !== null) await ctx.reply(continuation);
    return true;
  }

  if (!(await claimPendingApproval(pending.id))) {
    await ctx.reply("This approval was already processed.");
    return true;
  }

  if (decision === "always") {
    await grantAlwaysAllow(telegramId, pending.provider, pending.operation);
  }

  try {
    const pendingArguments = pending.arguments as Record<string, unknown>;
    const resumeRequest = typeof pendingArguments.__resume_request === "string"
      ? pendingArguments.__resume_request
      : undefined;
    const args: Record<string, unknown> = { ...pendingArguments, approved: true };
    const tool = typeof args.tool === "string" ? args.tool : pending.provider;
    const { tool: _t, __resume_request: _resume, ...rest } = args as Record<string, unknown> & { tool?: string; __resume_request?: string };
    let result: unknown;
    if (tool === "notion" || tool === "gmail" || tool === "nallputer") {
      const name = String(rest.name ?? pending.operation);
      const callArgs = (rest.arguments as Record<string, unknown>) ?? rest;
      result = await callV22Operation(tool, name, callArgs, true);
    } else if (tool === "github") {
      result = await callGitHubOperation(String(rest.name ?? pending.operation), (rest.arguments as Record<string, unknown>) ?? {}, true);
    } else if (tool === "file_io") {
      result = await fileIO(telegramId, rest as Parameters<typeof fileIO>[1]);
    } else if (tool === "memory") {
      result = await memoryTool(telegramId, rest as Parameters<typeof memoryTool>[1]);
    } else if (tool === "schedule") {
      result = await scheduleTool(telegramId, rest as Parameters<typeof scheduleTool>[1]);
    } else if (tool === "workflow") {
      result = await workflowTool(telegramId, rest as Parameters<typeof workflowTool>[1]);
    } else if (tool === "calendar") {
      result = await calendarTool(telegramId, rest as unknown as Parameters<typeof calendarTool>[1]);
    } else {
      throw new Error(`Cannot execute approved tool: ${tool}`);
    }
    await markPending(pending.id, "executed", { result: result as Record<string, unknown> });
    const label = decision === "always" ? "Always allowed and executed" : "Allowed and executed";
    await ctx.reply(`${label}: ${pending.summary}`);
    if (resumeRequest) {
      const continuation = await respond(
        [],
        [
          "Continue the user's previously paused request through the orchestra.",
          "The requested mutation was approved and has already been executed. Do not run it again.",
          `Original request: ${resumeRequest}`,
          `Executed operation: ${pending.summary}`,
          "Summarise the result and finish any remaining non-mutating work."
        ].join("\n\n"),
        telegramId,
        async (event) => {
          publishMobileActivity(telegramId, event);
          await notifyApprovalIfNeeded(ctx.chat.id, event);
        }
      );
      await saveApprovalContinuation(telegramId, continuation);
      if (continuation !== null) await ctx.reply(continuation);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await markPending(pending.id, "failed", { error: message });
    await ctx.reply(`Approved but failed: ${pending.summary}\n${message}`);
  }
  return true;
}


const histories = new Map<string, ChatCompletionMessageParam[]>();
const MAX_ACTIVE_CONVERSATIONS = 1_000;
const processedDocumentUpdates = new Map<string, number>();
const DOCUMENT_DEDUPE_TTL_MS = 24 * 60 * 60 * 1_000;
const processedVoiceUpdates = new Map<string, number>();
const VOICE_DEDUPE_TTL_MS = 24 * 60 * 60 * 1_000;

type PendingLabel = { documentId: string; telegramId: string; fileName?: string; expiresAt: number; pendingKey: string };

/** Maps bot confirmation message_id → document so reply-to labeling works. */
const pendingIngestionLabels = new Map<string, PendingLabel>();
/** Most recent pending document per chat:user — used when the user labels without tapping Reply. */
const latestPendingByUser = new Map<string, PendingLabel>();
const PENDING_LABEL_TTL_MS = 2 * 60 * 60 * 1_000;
function pruneVoiceUpdates(now = Date.now()): void {
  for (const [key, timestamp] of processedVoiceUpdates) {
    if (timestamp + VOICE_DEDUPE_TTL_MS <= now) processedVoiceUpdates.delete(key);
  }
}

function prunePendingLabels(now = Date.now()): void {
  for (const [key, entry] of pendingIngestionLabels) {
    if (entry.expiresAt <= now) pendingIngestionLabels.delete(key);
  }
  for (const [key, entry] of latestPendingByUser) {
    if (entry.expiresAt <= now) latestPendingByUser.delete(key);
  }
}

function userPendingKey(chatId: number, telegramId: string): string {
  return `${chatId}:${telegramId}`;
}

function conversationKey(chatId: number, userId: number): string {
  // A group chat has one private history per participant; it never shares
  // context with another participant or the user's private chat.
  return `${chatId}:${userId}`;
}

function getHistory(key: string): ChatCompletionMessageParam[] {
  const history = histories.get(key) ?? [];
  // Refresh insertion order so the map behaves as a small LRU cache.
  histories.delete(key);
  histories.set(key, history);
  return history;
}

function saveHistory(key: string, history: ChatCompletionMessageParam[]): void {
  histories.delete(key);
  histories.set(key, history.slice(-20));
  while (histories.size > MAX_ACTIVE_CONVERSATIONS) {
    const oldest = histories.keys().next().value;
    if (oldest === undefined) break;
    histories.delete(oldest);
  }
}
const conversationQueues = new Map<string, Promise<void>>();

async function serializeConversation<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = conversationQueues.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  const queued = previous.catch(() => undefined).then(() => current);
  conversationQueues.set(key, queued);

  await previous.catch(() => undefined);
  try {
    return await operation();
  } finally {
    release();
    if (conversationQueues.get(key) === queued) conversationQueues.delete(key);
  }
}

type MobileActivity = {
  headline: string;
  provider: string | null;
  isThinking: boolean;
  requiresTelegramApproval: boolean;
  updatedAt: number;
  expiresAt: number;
  steps?: Array<{ text: string; at: number }>;
  startedAt?: number;
  elapsedMs?: number;
};
const mobileActivities = new Map<string, MobileActivity>();

type ThinkingTrace = {
  startedAt: number;
  steps: Array<{ text: string; at: number }>;
};
const mobileThinkingTraces = new Map<string, ThinkingTrace>();

function beginThinkingTrace(telegramId: string): void {
  mobileThinkingTraces.set(telegramId, { startedAt: Date.now(), steps: [] });
}

function noteThinkingStep(telegramId: string, text: string): void {
  let trace = mobileThinkingTraces.get(telegramId);
  if (!trace) {
    trace = { startedAt: Date.now(), steps: [] };
    mobileThinkingTraces.set(telegramId, trace);
  }
  const last = trace.steps[trace.steps.length - 1];
  if (last && last.text === text) return;
  trace.steps.push({ text, at: Date.now() });
  if (trace.steps.length > 40) trace.steps.shift();
}

function takeThinkingTrace(telegramId: string): {
  durationMs: number;
  steps: Array<{ text: string; at: number }>;
} | null {
  const trace = mobileThinkingTraces.get(telegramId);
  mobileThinkingTraces.delete(telegramId);
  if (!trace) return null;
  return {
    durationMs: Math.max(0, Date.now() - trace.startedAt),
    steps: trace.steps
  };
}

function buildAssistantMetadata(answer: string, telegramId: string): {
  contentForMobile: string;
  metadata: Record<string, unknown>;
} {
  const { body, sources } = splitAnswerAndSources(answer);
  const thinking = takeThinkingTrace(telegramId);
  const metadata: Record<string, unknown> = {};
  if (sources.length) {
    metadata.sources = sources.map((s) => ({
      kind: s.kind,
      title: s.title,
      url: s.url ?? null,
      course: s.course ?? null,
      documentId: s.documentId ?? null
    }));
  }
  if (thinking && (thinking.steps.length > 0 || thinking.durationMs > 0)) {
    metadata.thinking = {
      durationMs: thinking.durationMs,
      steps: thinking.steps.map((step) => ({ text: step.text, at: step.at }))
    };
  }
  return { contentForMobile: body, metadata };
}

function publishMobileActivity(telegramId: string, event: ProgressEvent): void {
  if (event.type === "response_ready") {
    mobileActivities.delete(telegramId);
    return;
  }
  const display = displayProgress(event);
  if (!display) return;
  noteThinkingStep(telegramId, display.text);
  const approval = event.type === "tool_progress" && event.stage === "approval_required";
  const provider = event.type === "tool_start" || event.type === "tool_complete" || event.type === "tool_error"
    ? event.tool
    : event.type === "tool_progress" ? event.tool : null;
  const now = Date.now();
  const trace = mobileThinkingTraces.get(telegramId);
  mobileActivities.set(telegramId, {
    headline: approval ? "Approval needed in Telegram" : display.text,
    provider,
    isThinking: !approval && Boolean(display.animateThinking),
    requiresTelegramApproval: approval,
    updatedAt: now,
    expiresAt: now + (approval ? 60 * 60_000 : 5 * 60_000),
    steps: trace?.steps.slice(-12),
    startedAt: trace?.startedAt,
    elapsedMs: trace ? now - trace.startedAt : undefined
  });
}

function getMobileActivity(telegramId: string): Omit<MobileActivity, "expiresAt"> | null {
  const activity = mobileActivities.get(telegramId);
  if (!activity) return null;
  if (activity.expiresAt <= Date.now()) {
    mobileActivities.delete(telegramId);
    return null;
  }
  const { expiresAt: _expiresAt, ...publicActivity } = activity;
  return publicActivity;
}

const mobileSubmitInFlight = new Set<string>();

async function submitMobileMessage(
  session: MobileSession,
  input: { clientMessageId: string; text: string }
): Promise<{ state: "accepted" | "in_progress" | "complete" | "awaiting_approval" | "failed" }> {
  const conversationId = await getOrCreateConversation(session.telegramId, session.telegramChatId);
  const existing = await findConversationMessageSource(conversationId, "android", input.clientMessageId);
  if (existing) {
    if (mobileSubmitInFlight.has(`${session.telegramId}:${input.clientMessageId}`)) return { state: "in_progress" };
    if (existing.status === "pending") return { state: "in_progress" };
    return { state: existing.status as "awaiting_approval" | "complete" | "failed" };
  }

  const lockKey = conversationKey(Number(session.telegramChatId), Number(session.telegramId));
  const userRecord = await appendConversationMessage({
    conversationId,
    role: "user",
    content: input.text,
    sourceChannel: "android",
    sourceMessageId: input.clientMessageId,
    status: "pending"
  });
  mobileSubmitInFlight.add(`${session.telegramId}:${input.clientMessageId}`);
  void bot.api.sendMessage(Number(session.telegramChatId), `From NallyHermes Android\n\n${input.text}`)
    .catch((error) => console.warn("Could not echo Android message to Telegram:", error));

  const work = serializeConversation(lockKey, async () => {
    try {
      const persistedHistory = await loadConversationHistory(conversationId);
      const history = [...persistedHistory];
      beginThinkingTrace(session.telegramId);
      const answer = await respond(history, input.text, session.telegramId, async (event) => {
        publishMobileActivity(session.telegramId, event);
        await notifyApprovalIfNeeded(Number(session.telegramChatId), event);
      }, undefined, undefined, { channel: "telegram", conversationId });
      if (answer === null) {
        await setConversationMessageStatus(userRecord.id, "awaiting_approval");
        mobileSubmitInFlight.delete(`${session.telegramId}:${input.clientMessageId}`);
        return { state: "awaiting_approval" as const };
      }
      const packaged = buildAssistantMetadata(answer, session.telegramId);
      await appendConversationMessage({
        conversationId,
        role: "assistant",
        content: answer,
        sourceChannel: "agent",
        metadata: packaged.metadata
      });
      await setConversationMessageStatus(userRecord.id, "complete");
      void bot.api.sendMessage(Number(session.telegramChatId), `NallyHermes · Android reply\n\n${answer.slice(0, 3_800)}`)
        .catch((error) => console.warn("Could not echo Android reply to Telegram:", error));
      mobileSubmitInFlight.delete(`${session.telegramId}:${input.clientMessageId}`);
      return { state: "complete" as const };
    } catch (error) {
      console.error("Android agent request failed:", error);
      await setConversationMessageStatus(userRecord.id, "failed");
      mobileSubmitInFlight.delete(`${session.telegramId}:${input.clientMessageId}`);
      publishMobileActivity(session.telegramId, { type: "response_ready" });
      return { state: "failed" as const };
    }
  });
  // Run in the background: Android receives an acknowledgement immediately and polls the
  // shared transcript plus the current activity snapshot while the agent is working.
  void work.catch((error) => console.error("Android message worker failed:", error));
  return { state: "accepted" };
}

async function applyPendingLabel(
  pending: PendingLabel,
  labelText: string
): Promise<{ ok: true; title: string; course: string | null } | { ok: false; error: string }> {
  try {
    const meta = parseIngestionCaption(labelText, pending.fileName);
    const updated = await updateAcademicDocumentMetadata(pending.telegramId, pending.documentId, {
      title: meta.title,
      course: meta.course ?? null
    });
    pendingIngestionLabels.delete(pending.pendingKey);
    for (const [key, entry] of latestPendingByUser) {
      if (entry.documentId === pending.documentId) latestPendingByUser.delete(key);
    }
    if (!updated) return { ok: false, error: "I couldn't find that document to update. Please send the PDF again with a caption." };
    return { ok: true, title: updated.title, course: updated.course };
  } catch (error) {
    console.error("Ingestion metadata enrichment failed:", error);
    return { ok: false, error: error instanceof Error ? `I couldn't update those labels: ${error.message}` : "I couldn't update those labels." };
  }
}

const webhookPath = `/telegram/${config.WEBHOOK_SECRET}`;

const helpText = "# NallyHermes\nYour AI assistant.\n\nI can answer questions, search the web, fetch pages, manage your workspace and memories, and create reminders.\n\n## Commands\n/start — start the bot\n/help — show this help\n/mobile — pair the Android app securely\n/linknallyaccount — link Google or GitHub so the app signs in without a code\n/memorycheck — test memory storage, retrieval and deletion\n/rerankbench — benchmark NVIDIA reranker latency\n/timezone — view or set your timezone";


bot.on("callback_query:data", async (ctx) => {
  const data = ctx.callbackQuery.data ?? "";
  if (data.startsWith("unlink:")) {
    const outcome = await handleUnlinkCallback(String(ctx.from?.id ?? ""), data.slice("unlink:".length), oauthStore);
    await ctx.answerCallbackQuery({ text: outcome });
    try { await ctx.editMessageText(outcome); } catch { /* message unchanged or too old */ }
    return;
  }
  if (!data.startsWith("appr:")) return;
  const telegramId = String(ctx.from?.id ?? "");
  const parts = data.split(":");
  // appr:deny|allow|always:<pendingId>
  if (parts.length < 3) {
    await ctx.answerCallbackQuery({ text: "Invalid approval action." });
    return;
  }
  const decision = parts[1];
  if (decision !== "deny" && decision !== "allow" && decision !== "always") {
    await ctx.answerCallbackQuery({ text: "Invalid approval action." });
    return;
  }
  const pendingId = parts.slice(2).join(":");
  // Acknowledge before database/provider work. Telegram expires callback queries quickly.
  await ctx.answerCallbackQuery({ text: decision === "deny" ? "Denying…" : "Processing approval…" });
  const pending = await getPendingApproval(pendingId);
  if (!pending || pending.telegramId !== telegramId) {
    await ctx.editMessageText("Approval not found or not yours.");
    return;
  }
  if (pending.status !== "pending") {
    await ctx.editMessageText(`Already ${pending.status}.`);
    return;
  }
  if (isPendingExpired(pending)) {
    await markPending(pendingId, "failed", { error: "Approval expired." });
    await ctx.editMessageText("This approval expired (older than one hour). Ask me again if you still want the write.");
    return;
  }

  if (decision === "deny") {
    await markPending(pendingId, "denied");
    const resumeRequest = typeof pending.arguments.__resume_request === "string"
      ? pending.arguments.__resume_request
      : undefined;
    if (!resumeRequest) {
      await ctx.editMessageText(`Denied: ${pending.summary}`);
      return;
    }
    await ctx.editMessageText("Denied. Continuing your request…");
    const continuation = await respond(
      [],
      [
        "Continue the user's previously paused request through the orchestra.",
        "The requested mutation was denied. Do not retry or re-execute it.",
        `Original request: ${resumeRequest}`,
        `Denied operation: ${pending.summary}`,
        "Explain the limitation briefly and finish the request using only safe verified information."
      ].join("\n\n"),
      telegramId,
      async (event) => {
        publishMobileActivity(telegramId, event);
        await notifyApprovalIfNeeded(ctx.chat?.id, event);
      }
    );
    await saveApprovalContinuation(telegramId, continuation);
    if (continuation !== null) await ctx.reply(continuation);
    return;
  }

  if (!(await claimPendingApproval(pendingId))) {
    await ctx.editMessageText("This approval was already processed.");
    return;
  }

  if (decision === "always") {
    await grantAlwaysAllow(telegramId, pending.provider, pending.operation);
  }

  try {
    const pendingArguments = pending.arguments as Record<string, unknown>;
    const resumeRequest = typeof pendingArguments.__resume_request === "string"
      ? pendingArguments.__resume_request
      : undefined;
    const args: Record<string, unknown> = { ...pendingArguments, approved: true };
    const tool = typeof args.tool === "string" ? args.tool : pending.provider;
    const { tool: _t, __resume_request: _resume, ...rest } = args as Record<string, unknown> & { tool?: string; __resume_request?: string };
    let result: unknown;
    if (tool === "notion" || tool === "gmail" || tool === "nallputer") {
      const name = String(rest.name ?? pending.operation);
      const callArgs = (rest.arguments as Record<string, unknown>) ?? rest;
      result = await callV22Operation(tool, name, callArgs, true);
    } else if (tool === "github") {
      result = await callGitHubOperation(String(rest.name ?? pending.operation), (rest.arguments as Record<string, unknown>) ?? {}, true);
    } else if (tool === "file_io") {
      result = await fileIO(telegramId, rest as Parameters<typeof fileIO>[1]);
    } else if (tool === "memory") {
      result = await memoryTool(telegramId, rest as Parameters<typeof memoryTool>[1]);
    } else if (tool === "schedule") {
      result = await scheduleTool(telegramId, rest as Parameters<typeof scheduleTool>[1]);
    } else if (tool === "workflow") {
      result = await workflowTool(telegramId, rest as Parameters<typeof workflowTool>[1]);
    } else if (tool === "calendar") {
      result = await calendarTool(telegramId, rest as unknown as Parameters<typeof calendarTool>[1]);
    } else {
      throw new Error(`Cannot execute approved tool: ${tool}`);
    }
    await markPending(pendingId, "executed", { result: result as Record<string, unknown> });
    if (resumeRequest) {
      await ctx.editMessageText(`${decision === "always" ? "Always allow saved. " : "Allowed. "}Continuing your request…`);
      const continuation = await respond(
        [],
        [
          "Continue the user's previously paused request through the orchestra.",
          "The requested mutation has already been approved and executed successfully. Do not repeat or re-execute that mutation.",
          `Original request: ${resumeRequest}`,
          `Verified approved-operation result: ${JSON.stringify(result).slice(0, 6_000)}`,
          "Use the verified result to finish the request and give the user the concise final answer."
        ].join("\n\n"),
        telegramId,
        async (event) => {
          publishMobileActivity(telegramId, event);
          await notifyApprovalIfNeeded(ctx.chat?.id, event);
        }
      );
      await saveApprovalContinuation(telegramId, continuation);
      if (continuation !== null) await ctx.reply(continuation);
      return;
    }
    const preview = typeof result === "object" ? JSON.stringify(result).slice(0, 500) : String(result).slice(0, 500);
    await ctx.editMessageText(
      `${decision === "always" ? "Always allow saved." : "Allowed."} Ran ${pending.summary}\n\n${preview}`
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await markPending(pendingId, "failed", { error: message });
    await ctx.editMessageText(`Approved but failed: ${pending.summary}\n${message}`);
  }
});

bot.command("start", async (ctx) => {
  await replyFormatted({
    rich: (rich_message) =>
      "replyWithRichMessage" in ctx && typeof (ctx as { replyWithRichMessage?: Function }).replyWithRichMessage === "function"
        ? (ctx as { replyWithRichMessage: (m: unknown) => Promise<unknown> }).replyWithRichMessage(rich_message)
        : ctx.api.sendRichMessage(ctx.chat.id, rich_message),
    html: (text, options) => ctx.reply(text, options)
  }, "Hello! **NallyHermes** is ready. What can I help you with?");
});

bot.command("help", async (ctx) => {
  await replyFormatted({
    rich: (rich_message) =>
      "replyWithRichMessage" in ctx && typeof (ctx as { replyWithRichMessage?: Function }).replyWithRichMessage === "function"
        ? (ctx as { replyWithRichMessage: (m: unknown) => Promise<unknown> }).replyWithRichMessage(rich_message)
        : ctx.api.sendRichMessage(ctx.chat.id, rich_message),
    html: (text, options) => ctx.reply(text, options)
  }, helpText);
});

bot.command("mobile", async (ctx) => {
  if (!ctx.from) return;
  if (ctx.chat.type !== "private") {
    await ctx.reply("For privacy, request a mobile pairing code in a private chat with NallyHermes.");
    return;
  }
  const telegramId = String(ctx.from.id);
  await db.insert(users).values({
    telegramId,
    username: ctx.from.username ?? null,
    firstName: ctx.from.first_name ?? null,
    timezone: getDefaultTimezone()
  }).onConflictDoUpdate({
    target: users.telegramId,
    set: { username: ctx.from.username ?? null, firstName: ctx.from.first_name ?? null }
  });
  const pairing = await createMobilePairingCode(telegramId, String(ctx.chat.id));
  await ctx.reply(
    `NallyHermes Android pairing\n\nYour one-time code: ${pairing.code}\n\nEnter it in the app within 5 minutes. Keep it private; it links the app to this Telegram account. The code can only be used once.`
  );
});

bot.command("pairdesktop", async (ctx) => {
  if (!ctx.from) return;
  if (ctx.chat.type !== "private") {
    await ctx.reply("For privacy, request a DeskDear pairing code in a private chat with NallyHermes.");
    return;
  }
  const telegramId = String(ctx.from.id);
  await db.insert(users).values({
    telegramId,
    username: ctx.from.username ?? null,
    firstName: ctx.from.first_name ?? null,
    timezone: getDefaultTimezone()
  }).onConflictDoUpdate({
    target: users.telegramId,
    set: { username: ctx.from.username ?? null, firstName: ctx.from.first_name ?? null }
  });
  const pairing = await createDesktopPairingCode(telegramId, String(ctx.chat.id));
  await ctx.reply(
    `DeskDear pairing\n\nYour one-time code: ${pairing.code}\n\nEnter it in DeskDear within 5 minutes. Keep it private; it links this computer to your Nally account. The code can only be used once.`
  );
});

bot.command("linknallyaccount", async (ctx) => {
  if (!ctx.from) return;
  if (ctx.chat.type !== "private") {
    await ctx.reply("For privacy, link your account in a private chat with NallyHermes.");
    return;
  }
  const telegramId = String(ctx.from.id);
  await db.insert(users).values({
    telegramId,
    username: ctx.from.username ?? null,
    firstName: ctx.from.first_name ?? null,
    timezone: getDefaultTimezone()
  }).onConflictDoUpdate({
    target: users.telegramId,
    set: { username: ctx.from.username ?? null, firstName: ctx.from.first_name ?? null }
  });
  const view = await buildLinkAccountView(telegramId, String(ctx.chat.id), {
    env: readOAuthEnv(),
    createFlow: (input) => oauthStore.createFlow(input),
    listIdentitiesForTelegramId: (id) => oauthStore.listIdentitiesForTelegramId(id)
  });
  const keyboard = new InlineKeyboard();
  for (const button of view.buttons) {
    if ("url" in button) keyboard.url(button.text, button.url).row();
    else keyboard.text(button.text, button.data).row();
  }
  await ctx.reply(view.text, view.buttons.length ? { reply_markup: keyboard } : undefined);
});

bot.command("ingest", async (ctx) => {
  await ctx.reply("Send me a PDF as a document. Caption it with `Course: Tort | Title: Negligence lecture 3`, or send the file first and then send the same labels (reply optional).");
});

bot.command("timezone", async (ctx) => {
  if (!ctx.from) return;
  const telegramId = String(ctx.from.id);
  await db.insert(users).values({
    telegramId,
    username: ctx.from.username ?? null,
    firstName: ctx.from.first_name ?? null,
    timezone: getDefaultTimezone()
  }).onConflictDoUpdate({
    target: users.telegramId,
    set: { username: ctx.from.username ?? null, firstName: ctx.from.first_name ?? null }
  });

  const requested = String(ctx.match ?? "").trim();
  if (!requested) {
    const timezone = await getUserTimezone(telegramId);
    await ctx.reply("Your timezone is " + timezone + ". To change it, send /timezone Europe/London (use an IANA timezone).");
    return;
  }
  try {
    await setUserTimezone(telegramId, requested);
    await ctx.reply("Timezone updated to " + requested + ". Relative dates and reminders will use this timezone.");
  } catch (error) {
    await ctx.reply(error instanceof Error ? error.message : "Could not update timezone.");
  }
});

bot.command("memorycheck", async (ctx) => {
  if (!ctx.from) return;
  try {
    const result = await checkMemoryPipeline(String(ctx.from.id)) as {
      initialized: boolean; written: boolean; read: boolean;
      deleted: boolean; absent_after_delete: boolean; success: boolean;
    };
    const lines = [
      "# LightRAG pipeline check",
      `Workspace initialized: ${result.initialized ? "PASS" : "FAIL"}`,
      `Temporary memory written: ${result.written ? "PASS" : "FAIL"}`,
      `Temporary memory retrieved: ${result.read ? "PASS" : "FAIL"}`,
      `Temporary memory deleted: ${result.deleted ? "PASS" : "FAIL"}`,
      `Absent after deletion: ${result.absent_after_delete ? "PASS" : "FAIL"}`,
      "",
      result.success ? "**Pipeline verified.**" : "**Pipeline check incomplete.** Check Render logs."
    ];
    await replyFormatted({
    rich: (rich_message) =>
      "replyWithRichMessage" in ctx && typeof (ctx as { replyWithRichMessage?: Function }).replyWithRichMessage === "function"
        ? (ctx as { replyWithRichMessage: (m: unknown) => Promise<unknown> }).replyWithRichMessage(rich_message)
        : ctx.api.sendRichMessage(ctx.chat.id, rich_message),
    html: (text, options) => ctx.reply(text, options)
  }, lines.join("\n"));
  } catch (error) {
    console.error("LightRAG pipeline diagnostic failed:", error);
    await ctx.reply("Memory pipeline check failed. Check the Render logs for the LightRAG diagnostic error.");
  }
});

bot.command("rerankbench", async (ctx) => {
  await ctx.reply("Benchmarking rerankers…");
  try {
    const result = await benchmarkRerankers();
    const lines = ["NVIDIA reranker benchmark", "Passages: " + result.query_passages];
    for (const [model, endpoint] of Object.entries(result.endpoints)) lines.push(model + " endpoint: " + endpoint);
    for (const [model, metrics] of Object.entries(result.results)) {
      lines.push(model);
      if (metrics.ok) {
        lines.push(
          "Median: " + metrics.median_ms + " ms",
          "P95: " + metrics.p95_ms + " ms",
          "Returned: " + (metrics.returned ?? "unknown") + " rankings"
        );
        if (metrics.response_keys?.length) lines.push("Response fields: " + metrics.response_keys.join(", "));
        for (const item of (metrics.ranking_preview ?? []).slice(0, 6)) {
          const score = typeof item.score === "number" ? " [" + item.score + "]" : "";
          lines.push("#" + item.index + score + ": " + (item.passage ?? "Passage text unavailable"));
        }
      } else lines.push("FAILED: " + (metrics.error || "No successful response; inspect Render logs"));
    }
    await replyFormatted({
    rich: (rich_message) =>
      "replyWithRichMessage" in ctx && typeof (ctx as { replyWithRichMessage?: Function }).replyWithRichMessage === "function"
        ? (ctx as { replyWithRichMessage: (m: unknown) => Promise<unknown> }).replyWithRichMessage(rich_message)
        : ctx.api.sendRichMessage(ctx.chat.id, rich_message),
    html: (text, options) => ctx.reply(text, options)
  }, "## NVIDIA reranker benchmark\n\n" + lines.slice(1).join("\n"));
  } catch (error) {
    console.error("Reranker benchmark failed:", error);
    await ctx.reply("Benchmark failed. Check Render logs and NIM configuration.");
  }
});

bot.on("message:document", async (ctx) => {
  if (!ctx.from) return;
  const document = ctx.message.document;
  const updateKey = `${ctx.chat.id}:${ctx.message.message_id}`;
  const now = Date.now();
  for (const [key, seenAt] of processedDocumentUpdates) {
    if (now - seenAt > DOCUMENT_DEDUPE_TTL_MS) processedDocumentUpdates.delete(key);
  }
  if (processedDocumentUpdates.has(updateKey)) return;
  processedDocumentUpdates.set(updateKey, now);
  if (document.mime_type !== "application/pdf" && !document.file_name?.toLowerCase().endsWith(".pdf")) {
    await ctx.reply("I can ingest PDF documents for the academic library right now. Send a PDF as a document.");
    return;
  }
  try {
    const telegramId = String(ctx.from.id);
    await db.insert(users).values({ telegramId, username: ctx.from.username ?? null, firstName: ctx.from.first_name ?? null, timezone: getDefaultTimezone() }).onConflictDoUpdate({ target: users.telegramId, set: { username: ctx.from.username ?? null, firstName: ctx.from.first_name ?? null } });
    const file = await ctx.api.getFile(document.file_id);
    if (!file.file_path) throw new Error("Telegram did not return a downloadable file path.");
    const response = await fetch(`https://api.telegram.org/file/bot${config.TELEGRAM_BOT_TOKEN}/${file.file_path}`, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`Telegram file download failed with HTTP ${response.status}.`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > config.INGESTION_MAX_UPLOAD_BYTES) throw new Error(`That PDF is larger than the ${Math.round(config.INGESTION_MAX_UPLOAD_BYTES / 1_000_000)} MB ingestion limit.`);

    // Caption is optional at upload time. Metadata is parsed separately so a
    // follow-up message can still label the document after the file is stored.
    const meta = parseIngestionCaption(ctx.message.caption, document.file_name);
    const saved = await ingestAcademicDocument(telegramId, {
      title: meta.title,
      course: meta.course,
      sourceType: "telegram_pdf",
      fileName: document.file_name ?? "academic-document.pdf",
      mimeType: document.mime_type ?? "application/pdf",
      base64: bytes.toString("base64")
    });

    if (meta.fromCaption) {
      await ctx.reply(`Ingested “${meta.title}”. Status: ${saved.status}${meta.course ? ` · ${meta.course}` : ""}.${saved.error ? `\n\nDetail: ${saved.error}` : ""}`);
    } else {
      const guidance = await ctx.reply(
        `Ingested using the filename (“${meta.title}”). Status: ${saved.status}.${saved.error ? `\n\nDetail: ${saved.error}` : ""}\n\n${formatIngestionGuidance(document.file_name)}`
      );
      prunePendingLabels();
      const pending: PendingLabel = {
        documentId: saved.id,
        telegramId,
        fileName: document.file_name ?? undefined,
        expiresAt: Date.now() + PENDING_LABEL_TTL_MS,
        pendingKey: `${ctx.chat.id}:${guidance.message_id}`
      };
      pendingIngestionLabels.set(pending.pendingKey, pending);
      latestPendingByUser.set(userPendingKey(ctx.chat.id, telegramId), pending);
    }
  } catch (error) {
    console.error("Telegram academic ingestion failed:", error);
    await ctx.reply(error instanceof Error ? `I couldn't ingest that PDF: ${error.message}` : "I couldn't ingest that PDF.");
  }
});


bot.on(["message:voice", "message:audio"], async (ctx) => {
  if (!ctx.from) return;

  pruneVoiceUpdates();
  const voiceUpdateKey = `${ctx.chat.id}:${ctx.message.message_id}`;
  if (processedVoiceUpdates.has(voiceUpdateKey)) return;
  processedVoiceUpdates.set(voiceUpdateKey, Date.now());

  if (!isVoiceConfigured()) {
    await ctx.reply("Voice is not enabled on this bot yet. Send a text message, or ask Clinton to set VOICE_ENABLED with Deepgram and ElevenLabs keys.");
    return;
  }

  const telegramId = String(ctx.from.id);
  const historyKey = conversationKey(ctx.chat.id, ctx.from.id);
  const voice = ctx.message.voice ?? ctx.message.audio;
  if (!voice) return;

  const declaredDurationSec = ctx.message.voice?.duration ?? ctx.message.audio?.duration;
  if (declaredDurationSec !== undefined && declaredDurationSec > config.VOICE_MAX_DURATION_SEC) {
    await ctx.reply(`That voice note is longer than the ${config.VOICE_MAX_DURATION_SEC}-second limit. Try a shorter one.`);
    return;
  }

  if (voice.file_size && voice.file_size > config.VOICE_MAX_AUDIO_BYTES) {
    await ctx.reply("That voice note is too large for me to transcribe. Try a shorter one.");
    return;
  }

  await serializeConversation(historyKey, async () => {
    let statusId: number | undefined;
    try {
      const status = await ctx.reply("Listening…");
      statusId = status.message_id;
      await ctx.replyWithChatAction("typing");

      const file = await ctx.getFile();
      if (!file.file_path) {
        await ctx.api.editMessageText(ctx.chat.id, statusId, "I could not download that voice note.");
        return;
      }
      const fileUrl = `https://api.telegram.org/file/bot${config.TELEGRAM_BOT_TOKEN}/${file.file_path}`;
      const audioRes = await fetch(fileUrl, { signal: AbortSignal.timeout(30_000) });
      if (!audioRes.ok) {
        await ctx.api.editMessageText(ctx.chat.id, statusId, "I could not download that voice note from Telegram.");
        return;
      }
      const downloaded = await readResponseWithLimit(audioRes, config.VOICE_MAX_AUDIO_BYTES);
      const normalized = await normalizeTelegramAudio(downloaded, {
        maxInputBytes: config.VOICE_MAX_AUDIO_BYTES,
        maxOutputBytes: config.VOICE_MAX_AUDIO_BYTES * 2,
        timeoutMs: config.VOICE_AUDIO_PROCESS_TIMEOUT_MS
      });
      if (normalized.durationSec !== null && normalized.durationSec > config.VOICE_MAX_DURATION_SEC) {
        await ctx.api.editMessageText(ctx.chat.id, statusId, `That voice note is longer than the ${config.VOICE_MAX_DURATION_SEC}-second limit. Try a shorter one.`);
        return;
      }
      let transcriptText: string;
      try {
        const transcript = await speechToText(normalized.audio, normalized.mimeType);
        transcriptText = transcript.text;
      } catch (error) {
        console.error("STT failed:", error);
        await ctx.api.editMessageText(
          ctx.chat.id,
          statusId,
          "I could not hear that clearly. Please try again or send it as text."
        );
        return;
      }

      await ctx.api.editMessageText(ctx.chat.id, statusId, "Working…");

      const conversationId = await getOrCreateConversation(telegramId, String(ctx.chat.id));
      const persistedHistory = await loadConversationHistory(conversationId);
      const history = persistedHistory.length ? persistedHistory : getHistory(historyKey);

      const answer = await respond(history, transcriptText, telegramId, async (event) => {
        await notifyApprovalIfNeeded(ctx.chat?.id, event);
      }, undefined, undefined, {
        channel: "voice",
        responseStyle: "spoken",
        conversationId
      });
      if (answer === null) {
        await ctx.api.editMessageText(ctx.chat.id, statusId, "Approval needed. Use the buttons in Telegram to continue.");
        return;
      }

      await appendConversationExchange(conversationId, transcriptText, answer);
      history.push({ role: "user", content: transcriptText }, { role: "assistant", content: answer });
      saveHistory(historyKey, history);

              try {
        const { split, speech } = await prepareSpokenDelivery(answer);
        const heard = transcriptText.length > 120 ? transcriptText.slice(0, 117) + "…" : transcriptText;
        const textSupplement = split.text.trim();
        await ctx.api.editMessageText(
          ctx.chat.id,
          statusId,
          `Heard: “${heard}”`
        );
        await ctx.replyWithAudio(new InputFile(speech.audio, `nally-reply.${speech.extension}`), {
          caption: split.spoken.length > 900 ? split.spoken.slice(0, 897) + "…" : split.spoken
        });
        // Text channel only when the model (or fallback) produced unspeakable detail
        if (textSupplement) {
          await ctx.reply(textSupplement.slice(0, 3500));
        }
      } catch (error) {
        console.error("TTS failed:", error);
        await ctx.api.editMessageText(ctx.chat.id, statusId, answer.slice(0, 3500) || "Done, but speech playback failed.");
      }
    } catch (error) {
      console.error("Voice message handling failed:", error);
      if (statusId !== undefined) {
        try {
          await ctx.api.editMessageText(ctx.chat.id, statusId, "Something went wrong with that voice note. Try text for now.");
        } catch {
          /* ignore */
        }
      } else {
        await ctx.reply("Something went wrong with that voice note. Try text for now.");
      }
    }
  });
});

bot.on("message:text", async (ctx) => {
  if (!ctx.from) return;

  const telegramId = String(ctx.from.id);
  prunePendingLabels();

  // 1) Explicit reply-to the bot's confirmation message.
  const replyToId = ctx.message.reply_to_message?.message_id;
  if (replyToId !== undefined) {
    const pending = pendingIngestionLabels.get(`${ctx.chat.id}:${replyToId}`);
    if (pending && pending.telegramId === telegramId) {
      const result = await applyPendingLabel(pending, ctx.message.text);
      if (result.ok) {
        await ctx.reply(`Updated labels: “${result.title}”${result.course ? ` · ${result.course}` : ""}.`);
      } else {
        await ctx.reply(result.error);
      }
      return;
    }
  }

  // 2) Structured Course:/Title: message without reply — apply to latest pending PDF for this user.
  if (looksLikeStructuredLabel(ctx.message.text)) {
    const pending = latestPendingByUser.get(userPendingKey(ctx.chat.id, telegramId));
    if (pending && pending.telegramId === telegramId) {
      const result = await applyPendingLabel(pending, ctx.message.text);
      if (result.ok) {
        await ctx.reply(`Updated labels: “${result.title}”${result.course ? ` · ${result.course}` : ""}.`);
      } else {
        await ctx.reply(result.error);
      }
      return;
    }
  }

  // 3) Text fallback for pending tool approvals (yes / no / allow / deny / always).
  //    Buttons are preferred; this path covers cases where the inline keyboard did not appear.
  const textDecision = parseTextApprovalDecision(ctx.message.text);
  if (textDecision) {
    const handled = await handleTextApprovalDecision(ctx, telegramId, textDecision);
    if (handled) return;
  }

  const historyKey = conversationKey(ctx.chat.id, ctx.from.id);
  await serializeConversation(historyKey, async () => {
    await ctx.replyWithChatAction("typing");
    let progressMessageId: number | undefined;
    let thinkingTimer: ReturnType<typeof setInterval> | undefined;
    let closeProgress: (() => Promise<void>) | undefined;
    let persistedUserMessageId: string | undefined;
    try {
      const progressMessage = await ctx.reply("Thinking…");
      progressMessageId = progressMessage.message_id;
      let lastStatus = "Thinking…";
      let thinkingFrame = 0;
      let progressRevision = 0;
      let progressQueue: Promise<void> = Promise.resolve();
      let progressClosed = false;
      const thinkingFrames = ["Thinking…", "Thinking.", "Thinking..", "Thinking..."];
      const stopThinkingAnimation = () => {
        if (thinkingTimer) clearInterval(thinkingTimer);
        thinkingTimer = undefined;
      };
      const queueProgressEdit = (status: string, revision: number): Promise<void> => {
        progressQueue = progressQueue.then(async () => {
          if (progressClosed || revision !== progressRevision || status === lastStatus) return;
          try {
            await ctx.api.editMessageText(ctx.chat.id, progressMessageId!, status);
            lastStatus = status;
          } catch (error) {
            console.warn("Could not update agent progress message:", error);
          }
        });
        return progressQueue;
      };
      const showProgress = (status: string, animateThinking = false): Promise<void> => {
        stopThinkingAnimation();
        const revision = ++progressRevision;
        const update = queueProgressEdit(status, revision);
        if (animateThinking) {
          void update.then(() => {
            if (progressClosed || revision !== progressRevision) return;
            thinkingTimer = setInterval(() => {
              thinkingFrame = (thinkingFrame + 1) % thinkingFrames.length;
              void queueProgressEdit(thinkingFrames[thinkingFrame]!, revision);
            }, 3000);
          });
        }
        return update;
      };
      closeProgress = async () => {
        stopThinkingAnimation();
        progressClosed = true;
        progressRevision++;
        await progressQueue;
      };
      const onProgress = async (event: ProgressEvent): Promise<void> => {
        publishMobileActivity(telegramId, event);
        if (await notifyApprovalIfNeeded(ctx.chat?.id, event)) return;
        const display = displayProgress(event);
        if (display) await showProgress(display.text, display.animateThinking);
      };
      await showProgress("Thinking…", true);

      await db.insert(users).values({
        telegramId,
        username: ctx.from.username ?? null,
        firstName: ctx.from.first_name ?? null,
        timezone: getDefaultTimezone()
      }).onConflictDoUpdate({
        target: users.telegramId,
        set: { username: ctx.from.username ?? null, firstName: ctx.from.first_name ?? null }
      });

      const conversationId = await getOrCreateConversation(telegramId, String(ctx.chat.id));
      const sourceMessageId = `${ctx.chat.id}:${ctx.message.message_id}`;
      const existingMessage = await findConversationMessageSource(conversationId, "telegram", sourceMessageId);
      if (existingMessage) {
        await closeProgress();
        return;
      }
      const persistedHistory = await loadConversationHistory(conversationId);
      const history = persistedHistory.length ? persistedHistory : getHistory(historyKey);
      const userRecord = await appendConversationMessage({
        conversationId,
        role: "user",
        content: ctx.message.text,
        sourceChannel: "telegram",
        sourceMessageId,
        status: "pending"
      });
      persistedUserMessageId = userRecord.id;
      beginThinkingTrace(telegramId);
      const answer = await respond(history, ctx.message.text, telegramId, onProgress, undefined, undefined, { conversationId });
      if (answer === null) {
        await setConversationMessageStatus(userRecord.id, "awaiting_approval");
        await closeProgress();
        return;
      }
      await closeProgress();
      const packaged = buildAssistantMetadata(answer, telegramId);
      await appendConversationMessage({
        conversationId,
        role: "assistant",
        content: answer,
        sourceChannel: "agent",
        metadata: packaged.metadata
      });
      await setConversationMessageStatus(userRecord.id, "complete");
      history.push({ role: "user", content: ctx.message.text }, { role: "assistant", content: answer });
      saveHistory(historyKey, history);
      await editFormatted(
        {
          rich: (rich_message) =>
            // Bot API 10.1+: rich_message on editMessageText (text omitted)
            (ctx.api as { raw: { editMessageText: (p: Record<string, unknown>) => Promise<unknown> } }).raw.editMessageText({
              chat_id: ctx.chat.id,
              message_id: progressMessageId!,
              rich_message
            }),
          html: (text, options) => ctx.api.editMessageText(ctx.chat.id, progressMessageId!, text, options)
        },
        {
          rich: (rich_message) =>
            "replyWithRichMessage" in ctx && typeof (ctx as { replyWithRichMessage?: Function }).replyWithRichMessage === "function"
              ? (ctx as { replyWithRichMessage: (m: unknown) => Promise<unknown> }).replyWithRichMessage(rich_message)
              : ctx.api.sendRichMessage(ctx.chat.id, rich_message),
          html: (text, options) => ctx.reply(text, options)
        },
        answer
      );
    } catch (error) {
      publishMobileActivity(telegramId, { type: "response_ready" });
      if (persistedUserMessageId) {
        await setConversationMessageStatus(persistedUserMessageId, "failed").catch((statusError) => {
          console.error("Could not mark failed Telegram message:", statusError);
        });
      }
      if (closeProgress) await closeProgress();
      else if (thinkingTimer) clearInterval(thinkingTimer);
      console.error("Agent request failed:", error);
      const failure = "I ran into a problem processing that. Please try again shortly.";
      if (progressMessageId !== undefined) {
        try {
          await ctx.api.editMessageText(ctx.chat.id, progressMessageId, failure);
        } catch {
          await ctx.reply(failure);
        }
      } else {
        await ctx.reply(failure);
      }
    }
  });
});

bot.catch((error) => console.error("Telegram bot error:", error));

console.info("Starting NallyHermes webhook server...");
await ensureDatabase();
await oauthStore.ensureOAuthSchema();
const { loadCreepyCrawleyAgentManual } = await import("./agent/ccManual.js");
await loadCreepyCrawleyAgentManual();
await bot.init();
await bot.api.setMyCommands([
  { command: "start", description: "Start NallyHermes" },
  { command: "help", description: "See what NallyHermes can do" },
  { command: "mobile", description: "Pair the NallyHermes Android app" },
  { command: "linknallyaccount", description: "Link Google or GitHub to sign in to the app" },
  { command: "timezone", description: "View or change your timezone" },
  { command: "memorycheck", description: "Test memory storage, retrieval and deletion" },
  { command: "rerankbench", description: "Benchmark NVIDIA reranker latency" }
]);

const server = createServer((req, res) => {
  const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
  if (pathname.startsWith("/api/mobile/")) {
    void handleMobileApiRequest(req, res, {
      submitMessage: submitMobileMessage,
      getActivity: getMobileActivity
    });
    return;
  }
  if (pathname.startsWith("/api/desktop/")) {
    void handleDesktopApiRequest(req, res);
    return;
  }
  if (pathname.startsWith("/auth/")) {
    void handleAuthRequest(req, res, {
      store: oauthStore,
      notifyTelegram: async (telegramId, text, unlinkProvider) => {
        await bot.api.sendMessage(
          Number(telegramId),
          text,
          unlinkProvider
            ? { reply_markup: new InlineKeyboard().text("Not me: unlink", `unlink:${unlinkProvider}`) }
            : undefined
        );
      }
    });
    return;
  }
  if (pathname === "/manus-routes.json" && req.method === "GET") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify({ routes: [{ path: "/ingestion", title: "Nally Academic Companion" }] }));
    return;
  }
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("OK");
    return;
  }

  if (req.method !== "POST" || req.url !== webhookPath) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  if (req.headers["x-telegram-bot-api-secret-token"] !== config.WEBHOOK_SECRET) {
    res.writeHead(401);
    res.end("Unauthorized");
    return;
  }

  void (async () => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > 1_000_000) {
        res.writeHead(413);
        res.end("Payload too large");
        return;
      }
      chunks.push(buffer);
    }

    let update: Parameters<typeof bot.handleUpdate>[0];
    try {
      update = JSON.parse(Buffer.concat(chunks).toString("utf8")) as typeof update;
    } catch {
      res.writeHead(400);
      res.end("Invalid update");
      return;
    }

    // Acknowledge Telegram before running database or LightRAG work.
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("OK");
    void bot.handleUpdate(update).catch((error) => {
      console.error("Telegram update processing failed:", error);
    });
  })().catch((error) => {
    console.error("Telegram webhook request failed:", error);
    if (!res.headersSent) {
      res.writeHead(500);
      res.end("Webhook processing failed");
    }
  });
});

attachVoiceWebSocket(server);

await new Promise<void>((resolve, reject) => {
  server.once("error", reject);
  server.listen(config.PORT, "0.0.0.0", resolve);
});

const webhookUrl = `${config.WEBHOOK_URL.replace(/\/$/, "")}${webhookPath}`;
await bot.api.setWebhook(webhookUrl, {
  secret_token: config.WEBHOOK_SECRET,
  allowed_updates: ["message", "callback_query"]
});

console.info(`Telegram webhook listening on port ${config.PORT}`);
startScheduleWorker(async (telegramId, message) => {
  await bot.api.sendMessage(Number(telegramId), message);
});

startWorkflowWorker(
  async (workflow) => {
    const allowedTools = new Set(workflow.allowedTools);
    const policy = [
      "This is an automated recurring workflow run, not blanket approval for external mutations.",
      `Workflow name: ${workflow.name}`,
      `Approval policy: ${workflow.approvalPolicy}`,
      `Only use these allowed tools: ${workflow.allowedTools.join(", ") || "none"}.`,
      "Never perform a mutation automatically during a scheduled run. If a mutation is needed, report that explicit user confirmation is required and do not claim it happened.",
      "Produce a concise report of completed work, evidence, and any limitation.",
      workflow.instructions
    ].join("\n\n");
    return (await respond([], policy, workflow.telegramId, undefined, allowedTools, workflow.approvalPolicy as "read_only" | "confirm_mutations"))
      ?? "This workflow is waiting for interactive approval and was not executed automatically.";
  },
  async (telegramId, message) => {
    await bot.api.sendMessage(Number(telegramId), "Workflow report\n\n" + message);
  }
);
