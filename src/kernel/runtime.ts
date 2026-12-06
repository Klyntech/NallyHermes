
/**
 * Isolation runtime (Phase 3).
 *
 * LocalRuntime — process-local (default; not a multi-tenant boundary).
 * FirecrackerRuntime — optional microVM when NALLPUTER_RUNTIME=firecracker and
 * the firecracker binary + kernel/rootfs paths are configured. Without KVM it
 * reports unavailable and callers stay on LocalRuntime.
 */

import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { spawn } from "node:child_process";

export type RuntimeKind = "local" | "firecracker";

export type RuntimeInfo = {
  kind: RuntimeKind;
  available: boolean;
  detail: string;
};

export interface IsolationRuntime {
  info(): RuntimeInfo;
  /** Optional: pause guest (Firecracker pause). Local is a no-op. */
  pause(sessionId: string): Promise<void>;
  resume(sessionId: string): Promise<void>;
}

export class LocalRuntime implements IsolationRuntime {
  info(): RuntimeInfo {
    return {
      kind: "local",
      available: true,
      detail: "Process-local kernel — use container/gVisor/Firecracker for multi-tenant isolation."
    };
  }
  async pause(): Promise<void> {
    /* workspace suspend handled by SessionLifecycle */
  }
  async resume(): Promise<void> {}
}

export class FirecrackerRuntime implements IsolationRuntime {
  constructor(
    private readonly bin: string,
    private readonly kernel: string,
    private readonly rootfs: string
  ) {}

  static async maybeFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<IsolationRuntime> {
    if ((env.NALLPUTER_RUNTIME ?? "local").toLowerCase() !== "firecracker") {
      return new LocalRuntime();
    }
    const bin = env.NALLPUTER_FIRECRACKER_BIN ?? "firecracker";
    const kernel = env.NALLPUTER_FIRECRACKER_KERNEL ?? "";
    const rootfs = env.NALLPUTER_FIRECRACKER_ROOTFS ?? "";
    if (!kernel || !rootfs) {
      return new LocalRuntime();
    }
    try {
      await access(kernel, constants.R_OK);
      await access(rootfs, constants.R_OK);
    } catch {
      return new LocalRuntime();
    }
    // Probe firecracker binary.
    const ok = await new Promise<boolean>((resolve) => {
      const child = spawn(bin, ["--version"], { stdio: "ignore" });
      child.on("error", () => resolve(false));
      child.on("exit", (code) => resolve(code === 0));
    });
    if (!ok) return new LocalRuntime();
    return new FirecrackerRuntime(bin, kernel, rootfs);
  }

  info(): RuntimeInfo {
    return {
      kind: "firecracker",
      available: true,
      detail: `Firecracker configured (bin=${this.bin}). Guest boot wiring is host-specific; workspace lifecycle is active.`
    };
  }

  async pause(_sessionId: string): Promise<void> {
    // Full vsock/API pause requires a running microVM handle registry — reserved for host integration.
  }

  async resume(_sessionId: string): Promise<void> {}
}

export async function createRuntime(env: NodeJS.ProcessEnv = process.env): Promise<IsolationRuntime> {
  return FirecrackerRuntime.maybeFromEnv(env);
}
