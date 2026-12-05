import assert from "node:assert/strict";
import test from "node:test";

const { CORE_PROMPT, selectPromptModules, buildSystemInstructionStack } = await import("../src/agent/prompts/index.js");
const { VOICE_MODULE } = await import("../src/agent/prompts/voice.js");
const { CODING_MODULE } = await import("../src/agent/prompts/coding.js");
const { RESEARCH_MODULE } = await import("../src/agent/prompts/research.js");
const { CREATIVITY_MODULE } = await import("../src/agent/prompts/creativity.js");
const { STUDY_LEGAL_MODULE } = await import("../src/agent/prompts/studyLegal.js");
const { agentTools } = await import("../src/agent/definitions.js");

test("core names exactly the tool surface the runtime exposes", () => {
  const names = agentTools.map((tool) => (tool.type === "function" ? tool.function.name : ""));
  assert.ok(
    CORE_PROMPT.includes(`Your only tools: ${names.join(", ")}.`),
    `core tool list out of sync with definitions.ts: ${names.join(", ")}`
  );
});

test("core never names removed tools or unfilled placeholders", () => {
  assert.doesNotMatch(CORE_PROMPT, /\b(calendar|schedule|deskdear|workflow|activity|academic)\b/i);
  assert.doesNotMatch(CORE_PROMPT, /\{[A-Z_]+\}/);
});

test("core keeps the approval contract and the closing-style rule", () => {
  assert.match(CORE_PROMPT, /Allow \| Deny \| Always Allow/);
  assert.match(CORE_PROMPT, /End with a question only when you cannot proceed/);
});

test("core stays inside its size budget", () => {
  assert.ok(CORE_PROMPT.length < 9_000, `core grew to ${CORE_PROMPT.length} chars`);
});

test("module selection is empty for small talk on the default channel", () => {
  assert.deepEqual(selectPromptModules("hi", "telegram"), []);
});

test("voice module comes first on the voice channel", () => {
  assert.deepEqual(selectPromptModules("hi", "voice"), [VOICE_MODULE]);
  assert.equal(selectPromptModules("fix the bug in my repo", "voice")[0], VOICE_MODULE);
});

test("task modules load on matching requests", () => {
  assert.ok(selectPromptModules("fix this bug in my repo").includes(CODING_MODULE));
  assert.ok(selectPromptModules("what is the latest price of bitcoin").includes(RESEARCH_MODULE));
  assert.ok(selectPromptModules("write me a poem about rain").includes(CREATIVITY_MODULE));
  assert.ok(selectPromptModules("explain the tort of negligence for my exam").includes(STUDY_LEGAL_MODULE));
});

test("instruction stack keeps the core first and byte-identical", () => {
  const a = buildSystemInstructionStack("hi");
  const b = buildSystemInstructionStack("fix this bug in my repo");
  assert.equal(a[0], CORE_PROMPT);
  assert.equal(b[0], CORE_PROMPT);
  assert.equal(a[0], b[0]);
});

test("voice module defers to the runtime SPOKEN/TEXT layout and the Allow button", () => {
  assert.match(VOICE_MODULE, /===SPOKEN===/);
  assert.match(VOICE_MODULE, /===TEXT===/);
  assert.match(VOICE_MODULE, /never replaces the Allow button/);
});
