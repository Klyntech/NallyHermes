# NallPuter HTTP API

All routes except `/health` need `Authorization: Bearer $NALLPUTER_TOKEN`. If the server has no token configured it answers **503** on every `/v1` route (set `NALLPUTER_ALLOW_NO_AUTH=true` only for local development).

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness: `{status, service, version, auth, uptimeSec}` (no secrets or paths) |
| GET | `/v1/tools` | Tool catalog: `{tools: [{name, description, enabled}]}` |
| POST | `/v1/tool` | Run one typed tool: `{name, input?, sessionId?}` |
| POST | `/v1/handle` | Send a message to the kernel: `{message, sessionId?}` |

Tools: `list_files`, `read_file`, `write_file`, `run_command`. `write_file` is on by default (`NALLPUTER_ALLOW_WRITES`); `run_command` is off by default (`NALLPUTER_ALLOW_COMMANDS=true`, or the older `NALLPUTER_ENABLE_SHELL=true`) and runs with a minimal environment and a timeout (`NALLPUTER_SHELL_TIMEOUT_MS`, 1-120 s).

## Sessions

`sessionId` is 1-64 characters of letters, digits, `_` or `-`. Omit it for a fresh session (a UUID is returned in `session.id`). A valid id that does not exist yet is created on first use, so clients can use their own stable key (Nickel uses `nickel-<chat id>`), and a redeploy that wipes the disk simply starts that session again. An invalid id answers 400.

## Responses

```json
{ "session": { "id": "...", "createdAt": "...", "updatedAt": "...", "events": 3 },
  "message": "Tool read_file completed.",
  "toolResults": [ { "ok": true, "output": "..." } ] }
```

A tool that fails or is disabled still returns HTTP 200 with `ok: false` and an `error` string (a failed command includes its stderr/stdout). HTTP errors: 400 bad request or session id, 401 bad token, 404 unknown route, 408/413 slow or oversized body, 503 token not configured, 500 internal (details are in the server log only).

## Persistence

Sessions and workspaces live under the data root (`/data` in the Docker image). On Render, attach a persistent disk at `/data`; without one, files are lost on every deploy or restart.
