
/**
 * Session lifecycle: snapshot / suspend / resume at the workspace layer.
 * Phase 3 microVM memory snapshots plug into IsolationRuntime; this module
 * always persists durable workspace + session metadata.
 */

import { mkdir, readFile, rm, writeFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { SessionRecord } from "./types.js";
import { SessionStore } from "./sessions.js";

export type SnapshotMeta = {
  id: string;
  sessionId: string;
  createdAt: string;
  workspaceBytes: number;
};

async function dirSize(root: string): Promise<number> {
  let total = 0;
  async function walk(p: string): Promise<void> {
    const entries = await readdir(p, { withFileTypes: true });
    for (const e of entries) {
      const full = join(p, e.name);
      if (e.isDirectory()) await walk(full);
      else total += (await stat(full)).size;
    }
  }
  try {
    await walk(root);
  } catch {
    /* empty */
  }
  return total;
}

/** Lightweight tar-free snapshot: recursive file copy into gzip json manifest + files map is heavy;
 *  Phase 3 uses a directory copy under snapshots/<id>/workspace. */
export class SessionLifecycle {
  constructor(
    private readonly dataRoot: string,
    private readonly sessions: SessionStore
  ) {}

  private snapshotsRoot(): string {
    return join(this.dataRoot, "snapshots");
  }

  async snapshot(session: SessionRecord): Promise<SnapshotMeta> {
    const id = randomUUID();
    const dest = join(this.snapshotsRoot(), id);
    await mkdir(join(dest, "workspace"), { recursive: true, mode: 0o700 });
    await copyDir(session.workspace, join(dest, "workspace"));
    const meta: SnapshotMeta = {
      id,
      sessionId: session.id,
      createdAt: new Date().toISOString(),
      workspaceBytes: await dirSize(session.workspace)
    };
    await writeFile(join(dest, "meta.json"), JSON.stringify(meta, null, 2), { mode: 0o600 });
    await writeFile(join(dest, "session.json"), JSON.stringify(session, null, 2), { mode: 0o600 });
    return meta;
  }

  async suspend(session: SessionRecord): Promise<{ session: SessionRecord; snapshot: SnapshotMeta }> {
    const snapshot = await this.snapshot(session);
    const updated: SessionRecord = {
      ...session,
      state: "suspended",
      snapshotId: snapshot.id,
      updatedAt: new Date().toISOString()
    };
    await this.sessions.savePublic(updated);
    return { session: updated, snapshot };
  }

  async resume(sessionId: string): Promise<SessionRecord> {
    const session = await this.sessions.load(sessionId);
    if (session.state !== "suspended" || !session.snapshotId) {
      // Idempotent: already active is fine.
      if (session.state !== "suspended") {
        return { ...session, state: "active" };
      }
      throw new Error("Session has no snapshot to resume from.");
    }
    const snapDir = join(this.snapshotsRoot(), session.snapshotId);
    const metaRaw = await readFile(join(snapDir, "meta.json"), "utf8");
    const meta = JSON.parse(metaRaw) as SnapshotMeta;
    await rm(session.workspace, { recursive: true, force: true });
    await mkdir(session.workspace, { recursive: true, mode: 0o700 });
    await copyDir(join(snapDir, "workspace"), session.workspace);
    const updated: SessionRecord = {
      ...session,
      state: "active",
      snapshotId: meta.id,
      updatedAt: new Date().toISOString()
    };
    await this.sessions.savePublic(updated);
    return updated;
  }
}

async function copyDir(src: string, dest: string): Promise<void> {
  await mkdir(dest, { recursive: true, mode: 0o700 });
  const entries = await readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const from = join(src, entry.name);
    const to = join(dest, entry.name);
    if (entry.isDirectory()) await copyDir(from, to);
    else {
      const { copyFile } = await import("node:fs/promises");
      await copyFile(from, to);
    }
  }
}
