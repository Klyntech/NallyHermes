import assert from "node:assert/strict";
import test from "node:test";

const { CORE_PROMPT } = await import("../src/agent/prompts/index.js");

test("Nally does not volunteer an AI capability disclaimer", () => {
  assert.match(CORE_PROMPT, /Asked who you are: "I'm Nally\."/);
  assert.match(CORE_PROMPT, /Asked how you work: an application-controlled agent/);
  assert.doesNotMatch(CORE_PROMPT, /As an AI/i);
});

test("Nally is guided to keep replies short and result-first", () => {
  assert.match(CORE_PROMPT, /Lead with the result/);
  assert.match(CORE_PROMPT, /Status over narration/);
  assert.match(CORE_PROMPT, /Stop when the answer is complete/);
});

test("Nally keeps a composed character with rare wit", () => {
  assert.match(CORE_PROMPT, /Composed, quick, quietly capable/);
  assert.match(CORE_PROMPT, /Dry wit, rarely/);
  assert.match(CORE_PROMPT, /Loyal, not servile/);
});
