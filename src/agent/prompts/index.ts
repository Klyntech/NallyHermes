
import { CORE_PROMPT } from "./core.js";
import { VOICE_MODULE } from "./voice.js";
import { CODING_MODULE } from "./coding.js";
import { RESEARCH_MODULE } from "./research.js";
import { CREATIVITY_MODULE } from "./creativity.js";
import { STUDY_LEGAL_MODULE } from "./studyLegal.js";

export { CORE_PROMPT };

export type PromptChannel = "telegram" | "voice" | "mobile" | string;

/** Task modules appended after core. Order is stable for cache-friendly prefixes. */
export function selectPromptModules(userMessage: string, channel: PromptChannel = "telegram"): string[] {
  const text = userMessage ?? "";
  const modules: string[] = [];

  // Voice first when spoken channel — keeps a stable core||voice prefix for those turns
  if (channel === "voice") {
    modules.push(VOICE_MODULE);
  }

  const coding =
    /\b(code|coding|repo|repository|branch|commit|pr\b|pull request|typescript|javascript|python|bug|stack trace|refactor|function|class|compile|typeerror|github\.com)\b/i.test(text);
  const research =
    /\b(research|latest|current|price|how much|when did|who won|statistics?|source|verify|look up|find out|news)\b/i.test(text);
  const creativity =
    /\b(poem|poetry|story|fiction|lyrics?|song|script|screenplay|brainstorm|tagline|name ideas?|worldbuild|creative writing)\b/i.test(text);
  const studyLegal =
    /\b(statute|case law|jurisdiction|legal|law student|exam|essay|coursework|citation|tort|contract law|constitutional)\b/i.test(text);

  if (coding) modules.push(CODING_MODULE);
  if (research) modules.push(RESEARCH_MODULE);
  if (creativity) modules.push(CREATIVITY_MODULE);
  if (studyLegal) modules.push(STUDY_LEGAL_MODULE);

  return modules;
}

/**
 * Build the system instruction stack:
 * 1) CORE_PROMPT (always first, byte-identical across turns → provider prompt cache)
 * 2) selected modules (stable order)
 */
export function buildSystemInstructionStack(
  userMessage: string,
  channel: PromptChannel = "telegram"
): string[] {
  return [CORE_PROMPT, ...selectPromptModules(userMessage, channel)];
}
