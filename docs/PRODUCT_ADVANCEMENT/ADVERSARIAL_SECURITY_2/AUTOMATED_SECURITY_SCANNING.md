# Automated Security Scanning

- **Available Tools Run:**
  - `npm audit --omit=dev --json`: **0** production vulnerabilities (`10` dev-only advisories).
  - `node scripts/validate-staging-infra.mjs`: **PASS** (15 Terraform files, 5 GitHub workflows, `docker-compose.staging.yml`, 49 `.env.staging.example` keys).
- **Unavailable External Scanners on Host:** `semgrep`, `gitleaks`, `trivy`, `zap.sh`/`zap-cli` are **MISSING** on this Windows host (not fabricated; CodeQL & `tfsec` are configured in `.github/workflows/`).
