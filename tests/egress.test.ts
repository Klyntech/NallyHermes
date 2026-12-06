
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { hostAllowed, defaultEgressPolicy, EgressGateway } from "../src/kernel/egress.js";
import { CredentialVault } from "../src/kernel/vault.js";
import { IdentityIssuer } from "../src/kernel/identity.js";
import { NallPuter } from "../src/kernel/computer.js";
import { DevelopmentBrain } from "../src/kernel/brain.js";
import { defaultPolicy } from "../src/kernel/policy.js";

test("host allowlist matches exact and wildcard, blocks metadata", () => {
  const list = ["api.github.com", "*.googleapis.com"];
  assert.equal(hostAllowed("api.github.com", list), true);
  assert.equal(hostAllowed("gmail.googleapis.com", list), true);
  assert.equal(hostAllowed("googleapis.com", list), true);
  assert.equal(hostAllowed("evil.com", list), false);
  assert.equal(hostAllowed("169.254.169.254", list), false);
  assert.equal(hostAllowed("localhost", list), false);
});

test("egress gateway denies when disabled or host not allowed", async () => {
  const gw = new EgressGateway(defaultEgressPolicy({ NALLPUTER_EGRESS_ENABLED: "true", NALLPUTER_EGRESS_ALLOWLIST: "api.github.com" }));
  const denied = await gw.fetch({ url: "https://example.com/" });
  assert.equal(denied.ok, false);
  assert.match(denied.error ?? "", /allowlist/);

  const off = new EgressGateway(defaultEgressPolicy({}));
  const offResult = await off.fetch({ url: "https://api.github.com/" });
  assert.equal(offResult.ok, false);
  assert.match(offResult.error ?? "", /disabled/);
});

test("vault injects credential without exposing it in slot list values", () => {
  const vault = new CredentialVault({ NALLPUTER_VAULT_GITHUB: "secret-token-value" });
  assert.equal(vault.get("github"), "secret-token-value");
  assert.deepEqual(vault.slots(), ["GITHUB"]);
});

test("session identity issues and verifies HMAC tokens", () => {
  const issuer = new IdentityIssuer("test-secret", 60);
  const id = issuer.issue("sess1");
  assert.equal(issuer.verify(id.token, "sess1"), true);
  assert.equal(issuer.verify(id.token, "other"), false);
  assert.equal(issuer.verify("tampered." + id.token), false);
});

test("http_fetch tool is policy-gated and uses egress", async () => {
  const root = await mkdtemp(join(tmpdir(), "nallputer-egress-tool-"));
  try {
    const computer = new NallPuter(
      root,
      new DevelopmentBrain(),
      defaultPolicy({ NALLPUTER_EGRESS_ENABLED: "false" })
    );
    await computer.initialize();
    const denied = await computer.runTool({ name: "http_fetch", input: { url: "https://api.github.com/" } });
    assert.equal(denied.toolResults[0]?.ok, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
