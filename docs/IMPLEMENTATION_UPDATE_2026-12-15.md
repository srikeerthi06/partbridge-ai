# PARTBRIDGE AI implementation update — 2026-12-15

This update describes the changes made after the uploaded audited project snapshot. It is not a production certification.

## Changes made

- Agent API: production Firebase ID-token verification now requests revocation checks by default. Revocation checks are disabled only when `FIREBASE_AUTH_EMULATOR_HOST` is configured. If production Admin credentials cannot perform the revocation lookup, authentication fails closed.
- Agent API: role validation occurs before consuming the request quota. The process-local limiter has a 10,000-user tracking bound and still enforces 20 requests per user per minute. A shared gateway limit is still required for multi-worker production.
- Agent API: conversation sessions are retrieved with both the authenticated UID and application name, then checked again before the runner is invoked.
- Agent API: added `POST /v1/analyze-image`. It accepts only an enquiry ID, requires a buyer token, retrieves a short-lived URL through a tenant-checked Node callable, validates the URL host, MIME type, file signature and 10 MB maximum, then asks Gemini to describe likely part category, visible markings, features, search terms, confidence and verification needs.
- Cloud Functions: added `getBuyerEnquiryImageUrl`, which checks buyer role, tenant ownership, submitted status and verified image metadata before creating a five-minute read URL. It does not accept a client-supplied storage path.
- Buyer intake: added optional spare-part number and required quantity. Both are validated and stored with the enquiry. The RFQ uses the requested quantity rather than always requesting quantity one.
- Buyer UI: added a Gemini image-analysis action after successful submission of a photo-backed enquiry.
- Agent chat: added optional browser speech recognition input and browser speech synthesis output. Text chat remains available.
- Documentation: recorded setup requirements and remaining limitations.

## Verification performed for this update

- `pytest -q agents/tests/test_api_security.py`: **13 passed**. These tests use stubs for Firebase and Gemini SDK boundaries; they verify API authorization, buyer-only image-analysis routing, session isolation, rate limiting and token-context cleanup. They do not contact live Firebase, Storage or Gemini.
- `python -m py_compile agents/partbridge_agents/*.py agents/tests/*.py`: passed.
- `node --check functions/index.js`: passed.
- `node --check functions/marketplace/functions.js`: passed.
- TypeScript/TSX transpile syntax check with the globally installed TypeScript compiler: 31 source files, zero syntax diagnostics. This is not a full TypeScript type check or Vite build.

## Environment limitations

- The packaging environment has Node 22.16.0; this project requires Node 24.12.0 or newer. `npm ci` was attempted but timed out, and the dependency installation did not complete. Therefore the Vite build, full TypeScript type check, Functions tests, lint, and Firebase emulator tests were not run against this update.
- The environment has Python 3.13.5 and does not have the pinned `google-adk`, `firebase-admin` or Google Auth SDKs installed. The new API tests stub these external SDKs. The full ADK suite and live Gemini calls were not run.
- No live Firebase project, signed Storage URL, Firebase service-account signing permission, Gemini key/Vertex configuration, supplier accounts, or telephony account were available here.

## Remaining work / blockers

- Buyer Agent to Supplier Agent autonomous orchestration is not implemented. Buyers can submit explicit RFQs; suppliers can use their authenticated Supplier Agent and marketplace workflow to respond.
- Conversation sessions are still in-memory and are lost when the API process restarts. A durable ADK session store is required for production.
- Agent API rate limiting is process-local. Add a shared gateway/distributed limiter before scaling beyond one worker.
- Browser speech input/output depends on browser support and browser speech providers. It is not a guaranteed humanlike voice service.
- Real supplier PSTN calls, consent and recording controls, signed telephony webhooks, concurrency handling and compliance review remain unimplemented.
- App Check is initialized in the web client but backend enforcement remains disabled. Do not enable enforcement until the browser-to-Functions and ADK-to-Functions token flows have been tested end to end.
- Supplier verification/approval workflow and multi-user company tenancy remain outside this update.
- Production deployment and independent penetration testing remain outstanding.

## Required live verification

Use Node 24.12+, Python 3.12, Java 17+ and the Firebase CLI. Install dependencies using `README.md`, then run the full commands in the README. Configure `GOOGLE_API_KEY` or Vertex AI on the Agent API server only. Verify that the deployed Cloud Functions service identity can create signed Storage URLs using least-privilege `iam.serviceAccounts.signBlob` permission. Test image access with two different buyer accounts and ensure each buyer cannot request another buyer's enquiry image.
