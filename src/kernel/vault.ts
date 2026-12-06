
/**
 * Credential vault — secrets never enter the session workspace or tool results.
 * Values come only from the host environment (or a future secrets backend).
 *
 * Naming: NALLPUTER_VAULT_<SLOT> where SLOT is upper snake, e.g. GITHUB -> NALLPUTER_VAULT_GITHUB
 */

export class CredentialVault {
  constructor(private readonly environment: NodeJS.ProcessEnv = process.env) {}

  /** Returns the secret for a slot, or null if missing. Slot is case-insensitive. */
  get(slot: string): string | null {
    const key = slot.trim().toUpperCase().replace(/[^A-Z0-9_]/g, "_");
    if (!key) return null;
    const value = this.environment[`NALLPUTER_VAULT_${key}`];
    if (value === undefined || value === "") return null;
    return value;
  }

  /** Slot names present (not values). */
  slots(): string[] {
    const prefix = "NALLPUTER_VAULT_";
    return Object.keys(this.environment)
      .filter((k) => k.startsWith(prefix) && (this.environment[k] ?? "").length > 0)
      .map((k) => k.slice(prefix.length))
      .sort();
  }
}
