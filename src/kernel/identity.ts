
/**
 * Short-lived session workload identity (HMAC).
 * Issued by the control plane; never a long-lived user OAuth token.
 */

import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";

export type SessionIdentity = {
  sessionId: string;
  exp: number;
  token: string;
};

export class IdentityIssuer {
  constructor(
    private readonly secret: string,
    private readonly ttlSec: number = 3600
  ) {}

  static fromEnv(environment: NodeJS.ProcessEnv = process.env): IdentityIssuer | null {
    const secret = (environment.NALLPUTER_IDENTITY_SECRET || environment.NALLPUTER_TOKEN || "").trim();
    if (!secret) return null;
    const ttl = Number(environment.NALLPUTER_IDENTITY_TTL_SEC ?? 3600);
    const ttlSec = Number.isFinite(ttl) ? Math.min(Math.max(Math.trunc(ttl), 60), 86_400) : 3600;
    return new IdentityIssuer(secret, ttlSec);
  }

  issue(sessionId: string, now = Date.now()): SessionIdentity {
    const exp = Math.floor(now / 1000) + this.ttlSec;
    const nonce = randomBytes(8).toString("hex");
    const payload = `${sessionId}.${exp}.${nonce}`;
    const sig = createHmac("sha256", this.secret).update(payload).digest("hex");
    return { sessionId, exp, token: `${payload}.${sig}` };
  }

  verify(token: string, expectedSessionId?: string, now = Date.now()): boolean {
    const parts = token.split(".");
    if (parts.length !== 4) return false;
    const [sessionId, expStr, nonce, sig] = parts;
    if (!sessionId || !expStr || !nonce || !sig) return false;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || exp * 1000 < now) return false;
    if (expectedSessionId && sessionId !== expectedSessionId) return false;
    const payload = `${sessionId}.${exp}.${nonce}`;
    const expected = createHmac("sha256", this.secret).update(payload).digest("hex");
    try {
      return timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
    } catch {
      return false;
    }
  }
}
