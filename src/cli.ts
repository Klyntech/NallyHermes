import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { NallPuter } from "./kernel/computer.js";
import { DevelopmentBrain } from "./kernel/brain.js";
import { createNallPuterServer } from "./http.js";

const workspace = argument("--workspace") ?? process.env.NALLPUTER_WORKSPACE ?? "./.nallputer";
const dataRoot = resolve(workspace);
const computer = new NallPuter(dataRoot, new DevelopmentBrain());
await computer.initialize();

const httpMode =
  process.argv.includes("--http") ||
  Boolean(process.env.PORT) ||
  process.env.NALLPUTER_HTTP === "true";

if (httpMode) {
  const port = Number(process.env.PORT ?? argument("--port") ?? 10000);
  const token = process.env.NALLPUTER_TOKEN?.trim() || undefined;
  const allowNoAuth = process.env.NALLPUTER_ALLOW_NO_AUTH === "true";
  const server = createNallPuterServer(computer, {
    token,
    allowNoAuth,
    version: process.env.npm_package_version
  });

  server.listen(port, "0.0.0.0", () => {
    console.error(`NallPuter HTTP listening on 0.0.0.0:${port}`);
    console.error(`Data root: ${dataRoot}`);
    console.error("GET /health  GET /v1/tools  POST /v1/handle  POST /v1/tool  POST /v1/identity  POST /v1/snapshot|/suspend|/resume");
    if (!token && !allowNoAuth) {
      console.error(
        "WARNING: NALLPUTER_TOKEN is not set. /v1 routes will answer 503 until it is. " +
          "(NALLPUTER_ALLOW_NO_AUTH=true disables the check: local development only.)"
      );
    }
    if (!token && allowNoAuth) console.error("WARNING: running WITHOUT authentication.");
  });

  // Render sends SIGTERM on deploys: stop taking connections, finish in-flight work, then exit.
  const shutdown = (signal: string): void => {
    console.error(`${signal} received, shutting down.`);
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
} else {
  console.error(`NallPuter ready. Data root: ${dataRoot}`);
  console.error('Send JSON lines like {"message":"list my files"}; Ctrl-D to stop.');
  console.error("For Render/web deploy use --http or set PORT.");

  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of input) {
    if (!line.trim()) continue;
    try {
      const request = JSON.parse(line) as { sessionId?: string; message?: string };
      if (typeof request.message !== "string" || !request.message.trim()) {
        throw new Error("message is required");
      }
      const computerRequest = request.sessionId
        ? { sessionId: request.sessionId, message: request.message }
        : { message: request.message };
      const response = await computer.handle(computerRequest);
      process.stdout.write(`${JSON.stringify(response)}\n`);
    } catch (error) {
      process.stdout.write(
        `${JSON.stringify({ error: error instanceof Error ? error.message : String(error) })}\n`
      );
    }
  }
}

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
