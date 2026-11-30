# Known Limitations and Remaining Risks

1. **Live External Provider Network Calls**: In `@operza/platform-core`, `Live Provider Sandbox Network Gate` is skipped unless `LIVE_PROVIDER_TESTS=true` and live sandbox keys (`STRIPE_TEST_KEY`, `TWILIO_TEST_KEY`) are configured. Offline contract suites for Stripe, Twilio, Resend, SendGrid, and Meta WhatsApp all pass.
2. **Legacy Mocked Unit Test Fixtures**: Six unit test files in `apps/api/test/` (`contacts-api.test.mjs`, `opportunities-api.test.mjs`, `funnels-api.test.mjs`, `pipelines-api.test.mjs`, `scheduling-api.test.mjs`, `workflows-api.test.mjs`) run with `pgPool: null` (in-memory fallback) and were updated to provide `role: 'owner'` on mock `actor.user` objects so they reflect real authenticated sessions rather than relying on the removed cookie-session bypass.
3. **Host Tooling Boundaries**: Local Windows host lacks Docker/Terraform/Redis/ClamAV runtime daemons (covered by GitHub Actions CI workflows configured in Stage 23).
