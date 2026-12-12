# Runtime feature flags

The Worker treats a feature flag as enabled only when its runtime binding is the exact, case-sensitive string `"true"`. Missing bindings, `"false"`, empty values, booleans, and any unexpected string fail closed.

| Binding | Protected operations |
| --- | --- |
| `PAYMENTS_ENABLED` | Payment webhook, checkout, subscription mutations, renewal sweep, refunds |
| `DNS_PROVISIONING_ENABLED` | Hosting/domain provisioning and DNS record mutations; checkout also requires this flag |
| `NODE_AGENT_ENABLED` | All `/agent/*` routes, node registration, agent credential rotation/removal, node service restart |

Disabled operations return HTTP 503 with `code: "FEATURE_DISABLED"`, the flag name, and an explanatory error before authentication, database access, or external side effects. Read-only billing and DNS endpoints are not blocked by these guards.

## Staging upload rule

The existing Staging Worker upload/version validator requires exactly one plain-text binding for each of the three flags and requires each value to be exactly `"false"`. This is intentional: Staging uploads remain non-activating and feature-disabled.

## Production Version 32 warning

The Production Worker Active Version 32 was observed without these three flag bindings. Do **not** activate this code on Production while those bindings remain absent. With this code, absent flags mean all three feature families are disabled (HTTP 503), not implicitly enabled.

Before a separately approved Production activation, explicitly set each flag to the exact string `"true"` only for the feature that is approved to operate; keep all other features at `"false"`. Verify the bindings on the exact uploaded version before any activation. This PR does not change Cloudflare variables, secrets, Worker versions, or deployment configuration.
