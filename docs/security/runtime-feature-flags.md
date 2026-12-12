# Runtime feature flags

The Worker treats a feature flag as enabled only when its runtime binding is the exact, case-sensitive string `"true"`. Missing bindings, `"false"`, empty values, booleans, whitespace, and any unexpected string fail closed.

| Binding | Protected operations |
| --- | --- |
| `PAYMENTS_ENABLED` | `POST /billing/webhook`; `POST /portal/billing/checkout`; subscription toggle-renew/cancel; admin renewal sweep and refunds |
| `HOSTING_PROVISIONING_ENABLED` | `POST /portal/hosting`; `POST /portal/billing/checkout` (checkout also requires `PAYMENTS_ENABLED`) |
| `DNS_PROVISIONING_ENABLED` | `POST /portal/domains`; `POST /portal/domains/:id/verify`; DNS record `POST`, `PATCH`, and `DELETE` |
| `NODE_AGENT_ENABLED` | All `/agent/*` routes; node registration; agent credential rotation/removal; node service restart |

Domain deletion (`DELETE /portal/domains/:id`) and DNS propagation lookup (`GET /portal/dns/:domainId/propagate`) are not guarded by `DNS_PROVISIONING_ENABLED`: they do not provision DNS records. DNS/domain read endpoints also remain available while DNS provisioning is disabled.

Disabled operations return HTTP 503 with `code: "FEATURE_DISABLED"`, the flag name, and an explanatory error before authentication, database access, or external side effects.

## Staging upload rule

The Staging Worker upload/version validator requires exactly one plain-text binding for each of the four flags and requires every value to be exactly `"false"`. This is intentional: Staging uploads remain non-activating and feature-disabled.

## Production Version 32 warning

Production Worker Active Version 32 was observed without any of these four flag bindings. **Before activating code that enforces these flags on Production, set every flag needed by an operation to the exact string `"true"` and verify the bindings on the exact uploaded version.** Otherwise, the corresponding Hosting creation, checkout/payment, DNS provisioning, or Node Agent operations will return HTTP 503. Keep any feature not approved for operation at `"false"`. Do not assume missing bindings enable a feature: missing values fail closed.

This PR does not change Cloudflare variables, secrets, Worker versions, deployment configuration, or `wrangler.jsonc`.
