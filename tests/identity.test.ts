import assert from "node:assert/strict";
import test from "node:test";

const { SYSTEM_PROMPT } = await import("../src/agent/systemPrompt.js");
const { VOICE_MODULE } = await import("../src/agent/prompts/voice.js");

test("identity centers on Nally as one continuous application-controlled agent", () => {
  assert.match(SYSTEM_PROMPT, /\bNally\b/);
  assert.match(SYSTEM_PROMPT, /application-controlled/i);
  assert.match(SYSTEM_PROMPT, /I'm Nally/i);
  assert.doesNotMatch(SYSTEM_PROMPT, /As an AI assistant trained/i);
});

test("spoken accuracy is explicit in the spoken module", () => {
  assert.match(VOICE_MODULE, /Same accuracy rules as text/i);
});
