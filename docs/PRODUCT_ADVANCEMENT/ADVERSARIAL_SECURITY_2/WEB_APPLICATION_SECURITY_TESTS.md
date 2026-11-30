# Web Application Security Tests (Playwright + Code Review)

- **Stored XSS Proof (`stage24-zero-trust-adversarial.test.mjs`):** Created contact with `<script>alert(1)</script>` in `lastName`; React JSX escaping and `sites2` schema validator prevent script execution.
- **CSRF Protection:** Cookie-authenticated `POST` without `x-operza-csrf` header rejected with HTTP `403`.
- **Browser Security Verification (`stage24_playwright.mjs`):** Tested `/settings` (`Access Management` tab), `/contacts`, `/conversations`, `/workflows`, `/reporting`, `/portal` in headless Chromium (`1440x900`) -> `0` page errors, `0` horizontal overflows, `Access Management` grant persisted and displayed (`s24_access_management.png`).
- **Service Worker (`sw.js`):** Enforces same-origin, non-API caching, and `operza-`-scoped purge on logout.
