# NallPuter security posture (Phase 1)

This document tracks the production upgrade path toward Google Agent Compute Engine–class isolation.

## Threat model

Assume the agent (and any code it runs) is **untrusted**. A compromise of the guest process must not yield:

- Host credentials or cloud metadata
- Cross-session workspace data
- Long-lived API tokens belonging to Hermes / MCP

## Phase 1 (implemented)

| Control | Status |
|---------|--------|
| Non-root container user (uid 10001) | Yes (`Dockerfile`) |
| Read-only root filesystem (compose) | Yes (`deploy/docker-compose.prod.yml`) |
| Drop all capabilities + no-new-privileges | Yes |
| cgroup CPU / memory / pids limits | Yes (compose) |
| Shell disabled by default | Yes (`NALLPUTER_ALLOW_COMMANDS=false`) |
| Stripped command environment (no host secrets) | Yes |
| Static command deny patterns (metadata, docker.sock, pipe-to-shell) | Yes |
| Append-only audit journal (`/data/audit/events.jsonl`) | Yes |
| Workspace path jail + size bounds | Yes |
| Bearer token required for `/v1` | Yes |
| Health endpoint without secrets | Yes |

## Phase 2 (implemented)

| Control | Status |
|---------|--------|
| Egress gateway (`http_fetch`) | Yes — HTTPS only, allowlist, no redirects |
| Default-deny egress | Yes — off until `NALLPUTER_EGRESS_ENABLED=true` + allowlist |
| Credential vault + injection | Yes — `NALLPUTER_VAULT_*` never appears in tool args/results |
| Short-lived session identity | Yes — HMAC via `POST /v1/identity` |
| gVisor RuntimeClass manifest | Yes — `deploy/gvisor-runtimeclass.yaml` + `deploy/k8s-nallputer.yaml` |
| Metadata / localhost blocked | Yes — always denied in host allowlist |

## Not yet (later phases)

| Control | Target phase |
|---------|--------------|
| Firecracker / Kata microVM per session | Phase 3 |
| Snapshot / suspend / resume | Phase 3 |
| SPIFFE / short-lived session identity | Phase 2–3 |
| Human approval channel for irreversible actions | Phase 2 |

## Operator checklist

1. Set `NALLPUTER_TOKEN` to `openssl rand -hex 32` (never commit it).
2. Prefer `deploy/docker-compose.prod.yml` over bare `docker run`.
3. Keep `NALLPUTER_ALLOW_COMMANDS=false` unless the host is disposable.
4. Mount only `/data` as writable; treat audit JSONL as sensitive logs.
5. Place the API on a private network; do not publish `0.0.0.0:10000` on the public internet without an auth-aware reverse proxy.
6. Rotate the token by redeploying with a new value; existing clients must update.

## Local development

The TypeScript kernel on a developer laptop is **not** a hostile-host boundary. Use it for API and policy tests only. Production claims require the container profile at minimum, and microVM isolation for multi-tenant untrusted code.
