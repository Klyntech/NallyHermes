
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createNallPuterServer } from "../src/http.js";
import { DevelopmentBrain } from "../src/kernel/brain.js";
import { NallPuter } from "../src/kernel/computer.js";
import { defaultPolicy } from "../src/kernel/policy.js";

async function withServer(run: (base: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "nallputer-life-http-"));
  const computer = new NallPuter(root, new DevelopmentBrain(), defaultPolicy({}));
  await computer.initialize();
  const server = createNallPuterServer(computer, { token: "t" });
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

function post(base: string, path: string, body: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer t" },
    body: JSON.stringify(body)
  });
}

test("HTTP suspend and resume", async () => {
  await withServer(async (base) => {
    const write = await post(base, "/v1/tool", {
      name: "file_io",
      sessionId: "life-1",
      input: { action: "write", path: "x.txt", content: "saved" }
    });
    assert.equal(write.status, 200);

    const sus = await post(base, "/v1/suspend", { sessionId: "life-1" });
    assert.equal(sus.status, 200);
    const susBody = (await sus.json()) as { session: { state?: string } };
    assert.equal(susBody.session.state, "suspended");

    const blocked = await post(base, "/v1/tool", {
      name: "file_io",
      sessionId: "life-1",
      input: { action: "read", path: "x.txt" }
    });
    assert.equal(blocked.status, 409);

    const res = await post(base, "/v1/resume", { sessionId: "life-1" });
    assert.equal(res.status, 200);

    const read = await post(base, "/v1/tool", {
      name: "file_io",
      sessionId: "life-1",
      input: { action: "read", path: "x.txt" }
    });
    assert.equal(read.status, 200);
    const body = (await read.json()) as { toolResults: { output?: string }[] };
    assert.equal(body.toolResults[0]?.output, "saved");
  });
});
