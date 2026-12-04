/**
 * System prompt entrypoint.
 * Core is always loaded first and must stay byte-stable for provider prompt caching.
 * Task/voice modules are selected per turn and appended after the core.
 */
export { CORE_PROMPT as SYSTEM_PROMPT, CORE_PROMPT, buildSystemInstructionStack, selectPromptModules } from "./prompts/index.js";
export type { PromptChannel } from "./prompts/index.js";
