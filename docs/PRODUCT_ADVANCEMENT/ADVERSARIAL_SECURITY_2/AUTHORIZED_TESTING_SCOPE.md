# Authorized Testing Scope

- **Authorized Targets:** Local Operza API (`127.0.0.1:4024`, `127.0.0.1:4026`), local React SPA (`127.0.0.1:4186`), `IsolatedTestPostgres`, synthetic identities (`Owner A`, `Owner B`, `Sales 1/2`, `Read-Only`), and disposable JSON fixtures.
- **Prohibited & Avoided:** Zero external network scans, zero AWS account access, zero real customer data, zero live payment/messaging calls.
