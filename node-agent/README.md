# NOVA Node Agent (isolated runtime worker)

This service is a separate Hosting Node process. It is not part of the Cloudflare Worker/Control Plane and is intentionally outside the legacy `nova-hosting/` tree.

## Safety status

- The worker is not installed or run on any Hosting Node by this change.
- Docker execution is disabled unless `NOVA_NODE_AGENT_ENABLE_DOCKER=true`.
- Provisioning fails closed until a trusted Supabase S3 sync adapter is supplied through the `StoragePreparer` interface.
- No command payload is executed as a shell command. Actions map to fixed Docker Engine API calls.
- No Docker TCP endpoint is used; the client uses a local Unix socket.
- Container networking is `none`, and no host port is published. A reviewed reverse-proxy/network integration is still required before websites can be served.
- Images are exact allowlist strings from the Control Plane contract. Their registry existence, provenance and digests have not been verified; pin reviewed digests before production.
- One worker process must own a data directory. The durable file ledger is fail-closed after an interrupted command; reconcile Docker labels/state before retrying a stuck command.

## Configuration

Required: `NOVA_CONTROL_PLANE_URL` (HTTPS), `NOVA_NODE_CODE`, `NOVA_NODE_ID`, `NOVA_NODE_TOKEN`, `NOVA_RUNTIME_ROOT`, `NOVA_NODE_AGENT_ENABLE_DOCKER=true`. Keep `NOVA_RUNTIME_ROOT` on a dedicated filesystem path and ensure the injected storage preparer writes only beneath it.

Optional: `NOVA_NODE_AGENT_DATA_DIR`, `NOVA_NODE_AGENT_POLL_MS`, `NOVA_NODE_AGENT_ENABLE_DOCKER`, `DOCKER_SOCKET`.

Do not put tokens or S3 credentials in source control or command payloads. Use a node-local secret manager/environment file with restrictive permissions. Access to the Docker socket is effectively host-root access; restrict it to this dedicated service account and evaluate Docker rootless mode.

## Current implementation boundaries

The adapter can manage allowlisted container lifecycle operations using Docker Engine HTTP API over a Unix socket. Provision requires an injected storage preparer to sync the tenant-scoped Supabase S3 prefix into a verified local directory. The repository does not yet implement that S3 sync adapter, MariaDB database provisioning, reverse proxy routing/TLS, health checks, or disk quota enforcement. Do not connect this worker to a live Hosting Node until those components and image digests are reviewed.

## Tests

Run `npm run test:node-agent`. Tests use an in-memory mock Docker adapter and temporary filesystem ledger; they do not access Docker, network services, Supabase, MariaDB or a Hosting Node.
