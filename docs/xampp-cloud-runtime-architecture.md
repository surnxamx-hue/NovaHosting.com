# NOVA XAMPP Cloud Runtime Architecture

## Scope

This feature adds one isolated Apache + PHP runtime per NOVA website. The NOVA Control Plane remains responsible for users, plans, provisioning jobs, scheduling and runtime metadata. The Hosting Node is responsible for the actual container lifecycle.

## Storage policy (no R2)

- Website files, archives and backups use the existing Supabase S3-compatible adapter.
- D1/SQLite/PostgreSQL store metadata only; they do not store website file contents.
- MariaDB/MySQL on a Hosting Node stores customer website databases.
- Cloudflare R2 is not an allowed backend. Do not add an R2 binding, bucket, endpoint or credentials.

The runtime storage prefix is tenant and website scoped:
`tenants/{accountCode}/websites/{websiteId}/public_html/`.

## Runtime boundary

Each website receives its own container with:
- Apache and one supported PHP image (initial versions 8.2 and 8.3).
- A read/write mount populated from that website's Supabase S3 prefix via a node-side sync adapter.
- CPU, memory, disk and process limits.
- A dedicated network identity and no Docker socket or host filesystem exposure inside the container.
- A separate database credential limited to that website's database.

The container filesystem is ephemeral. Durable website files must be synchronized to/from Supabase S3-compatible storage by a trusted node-side adapter; runtime metadata must never imply that a remote object store is a POSIX volume.

## Provisioning lifecycle

1. Control Plane validates the website, plan limits and runtime resource request.
2. Scheduler chooses a node with fresh heartbeat and sufficient CPU, RAM, disk and runtime capacity.
3. Control Plane writes a runtime record and an idempotent command-outbox record.
4. A mutually authenticated Node Agent claims the command.
5. The Node Agent validates the payload and creates an isolated container from an allowlisted image.
6. The Node Agent mounts/synchronizes the tenant website directory, configures Apache and health checks the website.
7. Agent reports the final state; only then may the website be marked provisioned.
8. Failed provisioning is retried with bounded backoff or compensated; it must not be reported as completed.

## Safety

- Never execute customer-supplied shell commands on the host.
- Never accept arbitrary image names, mount paths, ports, capabilities or Docker arguments from a customer request.
- Container must run non-root, drop capabilities, use seccomp, read-only root filesystem where practical, no-new-privileges, resource limits and restricted egress.
- Agent commands are signed, timestamped, nonce-protected and idempotent.
- Runtime and database credentials are never returned in logs or events.
- Do not provision until a real Hosting Node has been independently verified as ready.

## Current implementation status

The schema and pure runtime validation contract are an initial foundation. They do not yet create or manage containers and are not evidence that any Hosting Node is ready. The Node Agent command endpoint, command dispatcher, S3-to-volume sync, MariaDB provisioning and customer/admin UI remain follow-up implementation work.
