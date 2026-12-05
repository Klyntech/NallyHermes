import assert from "node:assert/strict";
import test from "node:test";

const {
  isWriteOperation,
  approvalOperation,
  approvalScope,
  summarizeWriteRequest,
  isPendingExpired,
  canGrantAlwaysAllow,
  buildResumeArguments,
  PENDING_APPROVAL_TTL_MS
} = await import("../src/agent/approvals.js");

test("detects file and memory writes", () => {
  assert.equal(isWriteOperation("file_io", { operation: "write" }), true);
  assert.equal(isWriteOperation("file_io", { operation: "read" }), false);
  assert.equal(isWriteOperation("memory", { operation: "remember" }), true);
  assert.equal(isWriteOperation("memory", { operation: "recall" }), false);
});

test("every bash call is a write", () => {
  assert.equal(isWriteOperation("bash", { command: "ls" }), true);
});

test("github list_operations is not a write", () => {
  assert.equal(isWriteOperation("github", { operation: "list_operations" }), false);
});

test("approval scope and operation helpers", () => {
  assert.equal(approvalScope("github", "create_issue"), "github:create_issue");
  assert.equal(approvalOperation("file_io", { operation: "delete" }), "delete");
});

test("summarize includes repo and path when present", () => {
  const s = summarizeWriteRequest("github", "create_issue", {
    arguments: { owner: "Klyntech", repo: "NallyHermes", title: "Bug" }
  });
  assert.match(s, /github\.create_issue/);
  assert.match(s, /NallyHermes|repo=/);
});

test("pending approvals expire after TTL", () => {
  const fresh = { status: "pending", createdAt: new Date().toISOString() };
  assert.equal(isPendingExpired(fresh), false);
  const old = { status: "pending", createdAt: new Date(Date.now() - PENDING_APPROVAL_TTL_MS - 1000).toISOString() };
  assert.equal(isPendingExpired(old), true);
  assert.equal(isPendingExpired({ status: "approved", createdAt: old.createdAt }), false);
});

test("bash is never eligible for Always Allow", () => {
  assert.equal(canGrantAlwaysAllow("bash"), false);
  assert.equal(canGrantAlwaysAllow("file_io"), true);
  assert.equal(canGrantAlwaysAllow("github"), true);
});

test("an approved bash call resumes as a NallPuter run_command", () => {
  const resume = buildResumeArguments("bash", { command: "ls -la", session_id: "s1" });
  assert.equal(resume.tool, "nallputer");
  assert.equal(resume.name, "run_command");
  const inner = resume.arguments as { command: string; session_id?: string };
  assert.equal(inner.command, "ls -la");
  assert.equal(inner.session_id, "s1");
});

test("an approved file_io write resumes on NallPuter, not the local disk", () => {
  const resume = buildResumeArguments("file_io", { operation: "write", path: "notes/a.txt", content: "hi" });
  assert.equal(resume.tool, "nallputer");
  assert.equal(resume.name, "write_file");
  const inner = resume.arguments as { path: string; content: string };
  assert.equal(inner.path, "notes/a.txt");
  assert.equal(inner.content, "hi");
});

test("other tools resume under their own name with their arguments intact", () => {
  const resume = buildResumeArguments("github", { operation: "call_operation", name: "create_issue", arguments: { title: "x" } });
  assert.equal(resume.tool, "github");
  assert.equal(resume.name, "create_issue");
  assert.deepEqual(resume.arguments, { title: "x" });
});
