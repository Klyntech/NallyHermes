import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { SessionId, SessionRecord } from "./types.js";

/** Session ids become file names, so they are restricted to a safe alphabet (no path separators or dots). */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export class InvalidSessionIdError extends Error {
  constructor() {
    super("sessionId must be 1-64 characters: letters, digits, '_' or '-'.");
    this.name = "InvalidSessionIdError";
  }
}

export class SessionNotFoundError extends Error {
  constructor(id: string) {
    super(`Session not found: ${id}`);
    this.name = "SessionNotFoundError";
  }
}

export function isSafeSessionId(id: string): boolean {
  return SAFE_ID.test(id);
}

export class SessionStore {
  constructor(private readonly directory: string) {}

  /** Creates a session. A caller-chosen `id` must pass the safe-id check; otherwise a UUID is used. */
  async create(workspace: string, id?: SessionId): Promise<SessionRecord> {
    const sessionId = id ?? randomUUID();
    if (!isSafeSessionId(sessionId)) throw new InvalidSessionIdError();
    const now = new Date().toISOString();
    const session: SessionRecord = { id: sessionId, createdAt: now, updatedAt: now, workspace, events: 0 };
    await this.save(session);
    return session;
  }

  async load(id: SessionId): Promise<SessionRecord> {
    if (!isSafeSessionId(id)) throw new InvalidSessionIdError();
    let source: string;
    try {
      source = await readFile(join(this.directory, `${id}.json`), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new SessionNotFoundError(id);
      throw error;
    }
    return JSON.parse(source) as SessionRecord;
  }

  async recordEvent(session: SessionRecord): Promise<SessionRecord> {
    const updated = { ...session, updatedAt: new Date().toISOString(), events: session.events + 1 };
    await this.save(updated);
    return updated;
  }

  async savePublic(session: SessionRecord): Promise<void> {
    await this.save(session);
  }

  private async save(session: SessionRecord): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    await writeFile(join(this.directory, `${session.id}.json`), `${JSON.stringify(session, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  }
}
