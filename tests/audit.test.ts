import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { NallPuter } from "../src/kernel/computer.js";
import { DevelopmentBrain } from "../src/kernel/brain.js";
import { defaultPolicy, denyCommandReason } from "../src/kernel/policy.js";
import { createTools } from "../src/kernel/tools.js";
import { Workspace } from "../src/kernel/workspace.js";

test("audit journal records tool calls", async () => {
  const root = await mkdtemp(join(tmpdir(), "nallputer-audit-"));
  try {
    const computer = new NallPuter(root, new DevelopmentBrain());
    await computer.initialize();
    const response = await computer.runTool({ name: "list_files", input: { path: "." } });
    assert.equal(response.toolResults[0]?.ok, true);
    const journal = await readFile(join(root, "audit", "events.jsonl"), "utf8");
    assert.match(journal, /"type":"session"/);
    assert.match(journal, /"type":"tool_call"/);
    assert.match(journal, /"type":"tool_result"/);
    assert.match(journal, /"tool":"list_files"/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("command deny patterns block metadata targets", () => {
  const policy = defaultPolicy({ NALLPUTER_ALLOW_COMMANDS: "true" });
  assert.ok(denyCommandReason(policy, "curl http://169.254.169.254/latest/meta-data/"));
  assert.ok(denyCommandReason(policy, "cat /var/run/docker.sock"));
  assert.equal(denyCommandReason(policy, "printf hello"), null);
});

test("run_command refuses denied patterns even when shell is on", async () => {
  const root = await mkdtemp(join(tmpdir(), "nallputer-deny-"));
  try {
    const workspace = new Workspace(root);
    await workspace.initialize();
    const policy = defaultPolicy({ NALLPUTER_ALLOW_COMMANDS: "true" });
    const shell = createTools(workspace, policy).find((t) => t.name === "run_command");
    assert.ok(shell);
    const result = await shell.execute(
      { command: "curl http://169.254.169.254/" },
      { session: { id: "test", createdAt: "", updatedAt: "", workspace: root, events: 0 }, workspace: root }
    );
    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /blocked by policy/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
