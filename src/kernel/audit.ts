/** Append-only JSONL audit journal for tool calls and policy decisions. */

import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";

export type AuditEvent = {
  ts: string;
  type: "tool_call" | "tool_result" | "policy_deny" | "session" | "http";
  sessionId?: string;
  tool?: string;
  ok?: boolean;
  /** SHA-256 of JSON-serialized input (never raw secrets). */
  inputHash?: string;
  /** Truncated error or summary — no full command output. */
  detail?: string;
  durationMs?: number;
  meta?: Record<string, string | number | boolean | null>;
};

function hashPayload(value: unknown): string {
  const raw = typeof value === "string" ? value : JSON.stringify(value ?? null);
  return createHash("sha256").update(raw).digest("hex").slice(0, 16);
}

export class AuditJournal {
  private readonly path: string;
  private ready: Promise<void> | null = null;

  constructor(dataRoot: string) {
    this.path = join(dataRoot, "audit", "events.jsonl");
  }

  private async ensure(): Promise<void> {
    if (!this.ready) {
      this.ready = mkdir(join(this.path, ".."), { recursive: true, mode: 0o700 }).then(() => undefined);
    }
    await this.ready;
  }

  async record(event: Omit<AuditEvent, "ts"> & { ts?: string }): Promise<void> {
    const line: AuditEvent = {
      ts: event.ts ?? new Date().toISOString(),
      type: event.type
    };
    if (event.sessionId !== undefined) line.sessionId = event.sessionId;
    if (event.tool !== undefined) line.tool = event.tool;
    if (event.ok !== undefined) line.ok = event.ok;
    if (event.inputHash !== undefined) line.inputHash = event.inputHash;
    if (event.detail !== undefined) line.detail = String(event.detail).slice(0, 240);
    if (event.durationMs !== undefined) line.durationMs = event.durationMs;
    if (event.meta !== undefined) line.meta = event.meta;
    try {
      await this.ensure();
      await appendFile(this.path, `${JSON.stringify(line)}\n`, { encoding: "utf8", mode: 0o600 });
    } catch {
      // Never break a tool call because the journal could not write.
    }
  }

  static hashInput(input: unknown): string {
    return hashPayload(input);
  }
}
