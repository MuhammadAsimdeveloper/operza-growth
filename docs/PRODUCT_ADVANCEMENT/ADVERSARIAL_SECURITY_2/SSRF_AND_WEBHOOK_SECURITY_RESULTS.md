# SSRF & Webhook Security Results

- **SSRF Defense (`ssrf-defense.mjs`, verified in `stage24-zero-trust-adversarial.test.mjs` & `@operza/workflow-engine`):**
  - `assertSafeTargetUrl('http://169.254.169.254/latest/meta-data/')` -> throws `HTTPS_REQUIRED`.
  - `assertSafeTargetUrl('https://127.0.0.1:4024/health')` -> throws (blocks loopback/private RFC 1918/link-local).
- **Webhook Security (`@operza/api` Zapier & Stripe tests):** Outbound Zapier hooks signed with HMAC-SHA256; Stripe webhook signature verification and duplicate event handling verified with deterministic adapters.
