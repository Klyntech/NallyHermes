import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createNallPuterServer, tokensMatch, type HttpOptions } from "../src/http.js";
import { DevelopmentBrain } from "../src/kernel/brain.js";
import { NallPuter } from "../src/kernel/computer.js";
import { defaultPolicy } from "../src/kernel/policy.js";

async function withServer(options: HttpOptions, run: (base: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "nallputer-http-"));
  const computer = new NallPuter(root, new DevelopmentBrain(), defaultPolicy({}));
  await computer.initialize();
  const server = createNallPuterServer(computer, options);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await run(base);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    await rm(root, { recursive: true, force: true });
  }
}

function post(base: string, path: string, body: unknown, token?: string): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body)
  });
}

test("health is open and reveals no server paths", async () => {
  await withServer({ token: "secret-token" }, async (base) => {
    const response = await fetch(`${base}/health`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as Record<string, unknown>;
    assert.equal(body.status, "ok");
    assert.equal(body.auth, true);
    assert.equal(body.dataRoot, undefined);
  });
});

test("v1 routes require the bearer token", async () => {
  await withServer({ token: "secret-token" }, async (base) => {
    const call = { name: "file_io", input: { action: "list" } };
    assert.equal((await post(base, "/v1/tool", call)).status, 401);
    assert.equal((await post(base, "/v1/tool", call, "wrong")).status, 401);
    assert.equal((await post(base, "/v1/tool", call, "secret-token")).status, 200);
  });
});

test("without a configured token v1 is refused unless explicitly allowed", async () => {
  await withServer({}, async (base) => {
    assert.equal((await fetch(`${base}/v1/tools`)).status, 503);
  });
  await withServer({ allowNoAuth: true }, async (base) => {
    assert.equal((await fetch(`${base}/v1/tools`)).status, 200);
  });
});

test("an unknown but valid session id is created and keeps its files", async () => {
  await withServer({ token: "t" }, async (base) => {
    const write = await post(base, "/v1/tool", { name: "file_io", input: { action: "write", path: "a.txt", content: "hi" }, sessionId: "nickel-42" }, "t");
    assert.equal(write.status, 200);
    const written = (await write.json()) as { session: Record<string, unknown>; toolResults: { ok: boolean }[] };
    assert.equal(written.session.id, "nickel-42");
    assert.equal(written.session.workspace, undefined);
    assert.equal(written.toolResults[0]?.ok, true);

    const list = await post(base, "/v1/tool", { name: "file_io", input: { action: "list" }, sessionId: "nickel-42" }, "t");
    assert.ok(JSON.stringify(await list.json()).includes("a.txt"));
  });
});

test("unsafe session ids are rejected with 400, not read from disk", async () => {
  await withServer({ token: "t" }, async (base) => {
    const response = await post(base, "/v1/tool", { name: "file_io", input: { action: "list" }, sessionId: "../../etc/passwd" }, "t");
    assert.equal(response.status, 400);
  });
});

test("commands stay disabled by default and say why", async () => {
  await withServer({ token: "t" }, async (base) => {
    const response = await post(base, "/v1/tool", { name: "bash", input: { command: "echo hi" } }, "t");
    assert.equal(response.status, 200);
    const body = (await response.json()) as { toolResults: { ok: boolean; error?: string }[] };
    assert.equal(body.toolResults[0]?.ok, false);
    assert.match(body.toolResults[0]?.error ?? "", /not allowed/i);
  });
});

test("tool catalog reports which tools are enabled", async () => {
  await withServer({ token: "t" }, async (base) => {
    const response = await fetch(`${base}/v1/tools`, { headers: { authorization: "Bearer t" } });
    const body = (await response.json()) as { tools: { name: string; enabled: boolean }[] };
    const shell = body.tools.find((tool) => tool.name === "bash");
    assert.equal(shell?.enabled, false);
    assert.equal(body.tools.find((tool) => tool.name === "file_io")?.enabled, true);
  });
});

test("token comparison", () => {
  assert.equal(tokensMatch("abc", "abc"), true);
  assert.equal(tokensMatch("abc", "abd"), false);
  assert.equal(tokensMatch("", "abc"), false);
});
