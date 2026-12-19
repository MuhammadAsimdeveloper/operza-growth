# Operza Security-First Remediation

**Status:** Approved for implementation on a separate branch.  
**Base:** `feat/operza-agency-launch-readiness` at `38c550188074d7576823409ea7c790ad412490ba`.  
**Non-goals:** No deployment, no direct changes to `main`, no external provider activation, and no real customer data.

## Problem

The current API-key path accepts caller-supplied scopes without a strict allowlist, uses wildcard semantics in scope checking, and creates API-key actors with an admin-shaped membership. The Developer Hub's management routes do not independently reject API-key actors. The current route guard only checks selected route families, leaving unclassified API routes outside the scope gate.

Webhook destinations are accepted with an `http` prefix check. Both Developer Hub test pings and workflow Zapier webhook steps can issue server-side requests to configured URLs without applying Operza's existing SSRF protection. Webhook list responses also include signing secrets.

The Developer Hub UI expects secrets to remain present on every webhook list item, which conflicts with one-time secret disclosure.

## Intended behaviour

1. API keys can be created only by an authenticated, active workspace owner or admin; API-key actors cannot create, list, revoke or manage API keys or webhooks.
2. API-key scopes are validated against a finite server-side allowlist. Empty, unknown, duplicate-invalid, wildcard and `all` scopes are rejected. Runtime checks require exact grants; no wildcard grants are honoured.
3. API-key requests are denied by default when the route has no explicit scope contract. Zapier routes remain delegated to their existing route-specific scope gate.
4. Outbound webhook calls require HTTPS, reject userinfo and private/reserved destinations, validate DNS results, connect to a validated address while preserving TLS hostname verification, and never follow redirects.
5. Workflow webhook actions and Developer Hub test pings use the same safe outbound transport.
6. Webhook list responses return a public projection without signing secrets. Newly generated secrets are disclosed only in the creation response; the UI displays a secret only when one is actually present.
7. Regression tests exercise production helpers and API behaviour rather than reimplementing the tested logic inside fixtures.

## Security and compatibility

- Existing API-key scope names are retained where the current route guard supports them; the UI is aligned to the supported read/write scope names.
- Routes without a deliberately defined API-key scope contract become unavailable to API keys until a contract is added. Cookie-session behaviour is unchanged.
- Existing webhook records keep their stored secrets; only response serialization changes.
- HTTPS is mandatory for webhook destinations. Redirects are treated as delivery failures and must be configured as a final HTTPS destination.
- No outbound network call occurs during unit tests. The transport exposes an injectable request function and DNS resolver for hermetic tests.

## Verification

Run focused Node test files, the complete API and platform-core suites, the frontend typecheck/build, the SEO checks and E2E suite. GitHub Actions is the authoritative hosted runner; a green pull request is not asserted until the checks have actually completed.
