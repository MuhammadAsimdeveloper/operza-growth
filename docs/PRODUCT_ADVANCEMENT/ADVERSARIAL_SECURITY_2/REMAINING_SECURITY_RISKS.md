# Remaining Security Risks

1. **Secondary v1 Routers:** While `contacts.mjs`, `agency2.mjs`, and v2 routers enforce `route-authz.mjs`, remaining legacy v1 routers (`opportunities.mjs`, `tasks.mjs`) should also adopt `evaluateDataAccess` row-level ownership filtering before pilot.
2. **External Scanners:** `semgrep`, `gitleaks`, `trivy`, and OWASP ZAP were not installed locally; CI CodeQL/tfsec + an independent third-party penetration test remain required before production launch.
3. **Live Cloud & Provider Dependencies:** Redis multi-node rate limiting, ClamAV EICAR scanning, and live Stripe/Twilio/Resend/OAuth webhooks remain unverified against live cloud services.
