# NallPuter HTTP API

Base URL: your deploy host (Docker default `http://127.0.0.1:10000`).

All routes except `GET /health` need:

```http
Authorization: Bearer $NALLPUTER_TOKEN
```

If the server has no token it answers **503** on every `/v1` route (`NALLPUTER_ALLOW_NO_AUTH=true` is local-only).

## Routes

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/health` | Liveness + policy/runtime snapshot (no secrets) |
| GET | `/v1/tools` | Tool catalog `{tools:[{name,description,enabled}]}` |
| POST | `/v1/tool` | Run one tool `{name, input?, sessionId?}` |
| POST | `/v1/handle` | Message → development brain `{message, sessionId?}` |
| POST | `/v1/identity` | Short-lived session HMAC `{sessionId}` → `{token, exp}` |
| POST | `/v1/snapshot` | Persist workspace snapshot `{sessionId}` |
| POST | `/v1/suspend` | Snapshot + mark session suspended `{sessionId}` |
| POST | `/v1/resume` | Restore snapshot, mark active `{sessionId}` |

## Tools (OpenNally-compatible)

| Name | Input | Notes |
|------|--------|--------|
| `file_io` | `action`, `path`, optional `content`, `old_text`, `new_text`, `pattern`, `replace_all`, `max_chars`, `max_matches` | Actions: `read` \| `write` \| `create` \| `edit` \| `mkdir` \| `delete` \| `grep` \| `list` |
| `bash` | `command` | Off by default (`NALLPUTER_ALLOW_COMMANDS=true`). Stripped env + deny patterns. |
| `http_fetch` | `url`, optional `method`, `headers`, `body`, `credential` | Requires egress enable + allowlist. Vault slot injects Bearer outside the guest. |

### Examples

```bash
# list workspace
curl -s -X POST "$BASE/v1/tool" \
  -H "Authorization: Bearer $NALLPUTER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"file_io","input":{"action":"list","path":"."},"sessionId":"agent-1"}'

# write
curl -s -X POST "$BASE/v1/tool" \
  -H "Authorization: Bearer $NALLPUTER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"file_io","input":{"action":"write","path":"notes.txt","content":"hi"},"sessionId":"agent-1"}'

# egress (when configured)
curl -s -X POST "$BASE/v1/tool" \
  -H "Authorization: Bearer $NALLPUTER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"http_fetch","input":{"url":"https://api.github.com/user","credential":"GITHUB"},"sessionId":"agent-1"}'
```

## Sessions

- `sessionId`: 1–64 chars of letters, digits, `_`, `-`.
- Omit → new UUID session.
- Valid unknown id → create-on-first-use (stable client keys).
- Invalid id → **400**.
- Suspended sessions refuse tools until `/v1/resume`.

Public session fields: `id`, `createdAt`, `updatedAt`, `events`, optional `state`, `snapshotId`. **Workspace paths are never returned.**

## Responses

```json
{
  "session": { "id": "...", "createdAt": "...", "updatedAt": "...", "events": 3, "state": "active" },
  "message": "Tool file_io completed.",
  "toolResults": [ { "ok": true, "output": "..." } ]
}
```

Tool failure or policy deny still returns **HTTP 200** with `ok: false` and `error`.

HTTP errors: **400** bad request / session id, **401** bad token, **404** route, **409** session suspended, **410** destroyed, **408/413** body, **503** auth not configured / identity unavailable, **500** internal (details only in logs).

## Persistence

Data root (`NALLPUTER_WORKSPACE`, Docker `/data`):

```
/data/sessions/     session JSON
/data/workspaces/   per-session files
/data/audit/        events.jsonl
/data/snapshots/    suspend/snapshot copies
```

On Render, mount a persistent disk at `/data` or data is lost on redeploy.
