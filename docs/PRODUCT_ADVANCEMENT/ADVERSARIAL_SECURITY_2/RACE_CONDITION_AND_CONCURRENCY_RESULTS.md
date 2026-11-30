# Race Condition & Concurrency Results

- **Concurrent Policy Revocation & Overview (`stage24-zero-trust-adversarial.test.mjs`):** Executed `POST /api/agency/v2/access-management/revoke` and `GET /api/agency/v2/access-management/overview` concurrently -> `revokedCount: 1`, consistent state.
- **Multi-Process Booking Concurrency (`@operza/api`):** Two independent API processes (ports `4301`, `4302`) enforce `409` on concurrent slot double-booking.
- **Concurrent OTP & Action Leases (`@operza/api` & `@operza/platform-core`):** 10 parallel OTP verification requests -> exactly 1 succeeds; action receipt claim tokens fence stale workers (`ACTION_LEASE_LOST`).
