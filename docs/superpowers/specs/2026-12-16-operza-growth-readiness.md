# Operza Growth Readiness Design

## Intent

Improve the existing Operza Growth monorepo toward a verifiable deployment-ready state while preserving the current architecture, the user's in-progress zero-trust work, and the existing brand. The supplied master brief is the authorization and source of requirements.

## Goals

- Establish a truthful audit baseline and keep pre-existing failures distinct from later changes.
- Repair confirmed security, API, persistence, and database-integrity defects with regression coverage.
- Verify actual product capabilities before making competitor or marketing claims.
- Improve technical SEO, user flows, documentation, and release checks only where audit evidence supports a change.
- Leave deployment, production systems, external account changes, paid services, AWS resources, and GitHub pushes untouched.

## Non-goals

- Replacing the React/Node/PostgreSQL monorepo or adding a competing application.
- Enabling live outbound messaging, payments, or third-party automation without verified credentials and consent.
- Making broad visual changes before the main product flows and current UI are reviewed.
- Treating uncommitted local changes as disposable.

## Approaches

1. **Broad one-pass rewrite:** rejected because the codebase has a large feature surface and the current working tree already contains interdependent, uncommitted security work.
2. **Audit-only report:** rejected because the request explicitly authorizes implementation and tests.
3. **Evidence-led stages:** selected. Preserve the current branch and all local edits, finish baseline checks, repair high-risk contract/security regressions in focused slices, then address UX, content, SEO, documentation, and readiness in their own verifiable slices. Keep unfinished or externally unverified work explicit.

## Constraints and implementation calls

- Work on the existing feature branch; do not create a competing branch while its working tree is dirty.
- Never reset, clean, stash, deploy, push, use AWS, or invoke paid services.
- Existing uncommitted source, data, tests, and ignored files are protected; changes touching them must be surgical and directly required by the task.
- Use current free/local tooling and preserve package versions unless a verified security fix is compatible.
- Treat test failures in user-provided uncommitted work as existing baseline failures until a focused change is proven.
- This first implementation slice prioritizes access-control correctness, policy persistence, task schema integrity, and the audit-table privilege regression. Broader UX/SEO work follows after release-blocking defects are stabilized.

## Verification

Run the focused regression tests first, then affected package tests, production build, type checking, SEO checks, lint/security checks where configured, and end-to-end checks when their local prerequisites are available. Do not call the product deployment-ready while critical tests fail or live integrations remain unverified.
