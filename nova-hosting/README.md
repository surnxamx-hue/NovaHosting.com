# NOVA Hosting (PHP Control Plane Bundle)

Production-oriented PHP 8.2+ multi-node hosting control plane.

See root `README.md` for the Node.js control plane and React UI.

## Layout

- `app/` — services (billing, Cloudflare, file manager, node agent, scheduler, security)
- `public/` — front controller
- `database/schema.sql` — MySQL schema
- `infrastructure/` — nginx/apache, node-agent, deploy scripts
- `tests/` — PHPUnit + cutover gate

## Ops

See `OPERATIONS.md` and root deploy docs.
