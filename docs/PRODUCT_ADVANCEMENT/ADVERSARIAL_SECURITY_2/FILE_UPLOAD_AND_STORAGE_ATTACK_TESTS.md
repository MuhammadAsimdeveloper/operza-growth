# File Upload & Storage Attack Tests

- **Fail-Closed Scanner Contract (`stage24-zero-trust-adversarial.test.mjs`):** `createClamAvScanner({ binaryPath: 'nonexistent-clam' }).scanBuffer(...)` returns `status !== 'clean'` (`'unavailable'`). In `apps/api/server.mjs`, `CLAMAV_REQUIRED=true` rejects/quarantines uploads with HTTP `503 MALWARE_SCANNER_UNAVAILABLE` when the scanner is unavailable.
- **Signature & Path Checks:** `validateFileSignature` and `upload-scanner.mjs` validate MIME magic bytes and sanitize filenames.
- **Limitation:** Live EICAR malware detection remains unverified on this Windows host (`clamdscan` binary absent; gated in CI Gate E/F).
