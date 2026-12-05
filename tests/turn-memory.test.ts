import assert from "node:assert/strict";
import test from "node:test";

const { extractDurableUserAssertions, looksLikeSecret } = await import("../src/agent/turnMemory.js");

test("extracts explicit remember and name preferences", () => {
  const items = extractDurableUserAssertions("Remember that I prefer dark mode. My name is Ada.");
  assert.ok(items.length >= 1);
  assert.ok(items.some((i) => /dark mode/i.test(i.content) || i.kind === "preference" || i.kind === "fact"));
  assert.ok(items.some((i) => /Ada/i.test(i.content) || i.subject === "Ada"));
});

test("skips pure short questions", () => {
  assert.equal(extractDurableUserAssertions("What time is it?").length, 0);
});

test("skips empty", () => {
  assert.equal(extractDurableUserAssertions("").length, 0);
});

test("never auto-extracts credentials", () => {
  assert.equal(extractDurableUserAssertions("Remember that my API key is sk-abc123def456ghi789").length, 0);
  assert.equal(extractDurableUserAssertions("Remember my database url postgresql://user:pass@host.example/db").length, 0);
  assert.equal(extractDurableUserAssertions("Remember that my password is hunter2").length, 0);
  assert.equal(extractDurableUserAssertions("Remember this token npg_8yixsRq2hpGLabcd").length, 0);
});

test("secret detector leaves ordinary facts alone", () => {
  assert.equal(looksLikeSecret("Remember that I prefer dark mode."), false);
  assert.equal(looksLikeSecret("I live in Lagos and study law at ABSU."), false);
  assert.equal(looksLikeSecret("postgresql://user:pass@host.example/db"), true);
});
