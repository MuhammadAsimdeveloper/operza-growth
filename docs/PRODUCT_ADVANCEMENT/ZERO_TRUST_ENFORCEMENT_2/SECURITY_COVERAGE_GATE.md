# Automated Security Coverage Gate (`scripts/security-coverage-gate.mjs`)

## 1. Purpose
Prevents regressions where a new route module is added without security classification or an inline cookie-session bypass (`if (!actor || !actor.apiKey) return true;`) is reintroduced.

## 2. Gate Checks & CI Integration
- Scans all `apps/api/routes/*.mjs` files and verifies each is explicitly classified in the gate inventory (`31/31`).
- Scans route modules for legacy cookie-session bypass patterns (`!actor.apiKey` returning `true` or `checkScope` bypassing non-API-key actors).
- Integrated into `.github/workflows/ci.yml` (Gate 1: `Zero-Trust Security Coverage Gate`).

## 3. Observed Output
```text
✅ Security Coverage Gate passed: 31/31 route modules classified, 0 unclassified, 0 cookie-session bypasses.
```
