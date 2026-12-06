# NallPuter

**Nally Virtual Computer** — a secure-by-default runtime for AI agents.

Isolated session workspaces, OpenNally-compatible tools (`file_io`, `bash`), policy-gated egress (`http_fetch`), audit journal, session suspend/resume, and deploy profiles for Docker / gVisor / Firecracker (optional).

**Version 1.0.0** — application kernel complete. Multi-tenant hard isolation still depends on the host profile (container → gVisor → Firecracker).

## Quick start (local)

```bash
npm install
npm test
NALLPUTER_ALLOW_NO_AUTH=true npm run dev -- --workspace ./.nallputer --http
curl -s http://127.0.0.1:10000/health
```

## Production

```bash
export NALLPUTER_TOKEN="$(openssl rand -hex 32)"
docker compose -f deploy/docker-compose.prod.yml up -d --build
curl -s http://127.0.0.1:10000/health
```

Kubernetes + gVisor: `deploy/gvisor-runtimeclass.yaml`, `deploy/k8s-nallputer.yaml`.

## Agent tools

| Tool | Role |
|------|------|
| **file_io** | `read` / `write` / `create` / `edit` / `mkdir` / `delete` / `grep` / `list` (same shape as OpenNally) |
| **bash** | Single command; **off** by default |
| **http_fetch** | HTTPS via egress allowlist + optional vault credential |

Full HTTP reference: [docs/HTTP_API.md](docs/HTTP_API.md).

## Security layers

| Layer | What you get |
|-------|----------------|
| Policy | Shell off by default, write gate, command deny patterns |
| Egress | Default deny; vault secrets never enter the workspace |
| Audit | Append-only JSONL under `/data/audit` |
| Container | Non-root, read-only root (compose), dropped caps |
| gVisor | Optional RuntimeClass |
| Firecracker | Optional when `NALLPUTER_RUNTIME=firecracker` + kernel/rootfs |

Checklist: [deploy/nallputer-security.md](deploy/nallputer-security.md). Architecture: [docs/nallputer-architecture.md](docs/nallputer-architecture.md).

## Env (short)

```bash
NALLPUTER_TOKEN=...                 # required for /v1
NALLPUTER_ALLOW_COMMANDS=false
NALLPUTER_EGRESS_ENABLED=false
NALLPUTER_EGRESS_ALLOWLIST=api.github.com,*.googleapis.com
NALLPUTER_VAULT_GITHUB=...          # injected only by http_fetch
```

See `.env.example` for the full list.

## OpenNally / Hermes

Call NallPuter as the computer backend:

1. Map agent `file_io` / `bash` tool calls to `POST /v1/tool`.
2. Use a stable `sessionId` per chat (`nickel-<id>` or Telegram user id).
3. Keep MCP/OAuth tokens on the OpenNally host; only pass **vault slot names** into `http_fetch` when egress is enabled on NallPuter.
4. Optional: `POST /v1/suspend` between long idle gaps; `POST /v1/resume` on next message.

## Scripts

```bash
npm test          # build + unit tests
npm run build
npm run dev       # CLI or --http
npm start         # production node dist
```
