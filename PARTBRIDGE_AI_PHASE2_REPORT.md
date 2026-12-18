# PARTBRIDGE AI — PHASE 2 REPORT: OMNIDIMENSION VOICE CALL AUTOMATION

**Project Directory:** `C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited`  
**Original Project (`partbridge-ai`):** Untouched (zero modifications).  
**Real Phone Calls Initiated During Development & Testing:** None (`₹0` budget preserved; simulated `mock_demo` mode + mocked HTTP/unit tests only).  
**Boundary Status:** Phase 2 completed and stopped cleanly at the Phase 2 boundary.

---

## 1. Existing OmniDimension Integration Verified Before Phase 2

1. **Web Voice Widget (Preserved Untouched):**
   - `index.html` already includes the single OmniDimension voice widget script inside `<body>` (`<script id="omnidimension-web-widget" async src="https://omnidim.io/web_widget.js?..."></script>`, verified loaded exactly once by automated tests).
   - **Important distinction verified:** The browser web widget handles on-page floating voice assistance only; it does **not** perform server-side outbound PSTN supplier calls or persist order-linked structured supplier call records.
2. **Existing Stage 10 Telephony Abstraction Reused:**
   - `agents/partbridge_agents/telephony/*` (`call_manager.py`, `call_security.py`, `voice_agent.py`, `provider.py`, `exotel_provider.py`, `twilio_provider.py`, `mock_provider.py`, `audio_bridge.py`) and `functions/calls/functions.js` already implemented consent management, internal backend key checks (`X-Partbridge-Internal-Key`), single-number real-test allowlist guards, webhook deduplication (`_security_webhook_events`), and recording-consent gating.
3. **Prior Partial Phase 2 Implementation Found and Preserved:**
   - Before resuming across continuation checkpoints, prior Phase 2 work had created/updated the OmniDimension REST + webhook adapter (`agents/partbridge_agents/telephony/omnidimension_provider.py`), exported it from `telephony/__init__.py`, wired `"omnidimension"` into `agents/partbridge_agents/api.py`, `call_manager.py`, `call_security.py`, `voice_agent.py`, `functions/calls/orderHelpers.js`, `functions/calls/functions.js`, `functions/security/idempotency.js`, `functions/security/rateLimit.js`, and frontend order components (`src/firebase/functions.ts`, `src/utils/orderWorkflow.ts`, `src/components/BuyerOrderDiscoverySection.tsx`, `src/pages/QuotationsPage.tsx`).
   - All existing Phase 1 and partial Phase 2 files were inspected, debugged, tested, and completed without discarding prior work or duplicating providers.

---

## 2. Files Changed & Created in Phase 2

### A. Previously Changed / Created Phase 2 Files (Inspected & Preserved)
1. `agents/partbridge_agents/telephony/omnidimension_provider.py` *(new)* — OmniDimension REST + webhook adapter (`https://omnidim.io/api/v1/calls/dispatch`, `GET /calls/logs/{call_log_id}`, `__post_call_actions.webhook`, 14-field `OMNIDIMENSION_EXTRACTION_SCHEMA`, `parse_omnidimension_extraction`, HMAC/Bearer/signed-URL webhook verification, fail-closed `cancel_call -> False`).
2. `agents/partbridge_agents/telephony/__init__.py` — Exported `OmniDimensionProvider`.
3. `agents/partbridge_agents/api.py` — Wired `"omnidimension"` into `_build_telephony_provider()`, `/v1/calls/config`, `/v1/calls/start`, and `/v1/calls/webhooks/{provider_name}`.
4. `agents/partbridge_agents/telephony/voice_agent.py` — Expanded `CallQuoteExtract` and demo supplier dialogue simulation to all 14 structured Phase 2 fields with `"unknown"` / `None` defaults for unmentioned terms.
5. `functions/security/idempotency.js` — Added `"order_call_authorize"` allowlisted idempotency action.
6. `functions/security/rateLimit.js` — Added `order_call_retry` policy (`15` requests / hour).

### B. Latest 13-File Checkpoint & Continuation Completion
7. `agents/partbridge_agents/telephony/call_security.py` — Added `omniDimensionReady` detection (`OMNIDIMENSION_API_KEY` / `OMNIDIM_API_KEY` + `OMNIDIMENSION_AGENT_ID` / `OMNIDIM_AGENT_ID`) in `inspect_live_provider_readiness` and added `CallingHoursError` + `assert_calling_hours_allowed` (`09:00–20:00 IST` for `real_test`; bypassed for `mock_demo` or `ALLOW_OUTSIDE_CALL_HOURS=true`).
8. `agents/partbridge_agents/telephony/call_manager.py` — Wired `OmniDimensionProvider` into `_resolve_batch_provider`, formatted 14-field extracts in `_format_extract`, ordered `assert_calling_hours_allowed` deterministically after target count / allowlist / provider readiness checks, and added automatic `OmniDimensionProvider.fetch_call_log` fallback in `handle_webhook_event_async` when a completed webhook lacks summary/extracted variables.
9. `functions/calls/orderHelpers.js` *(new)* — Transaction and validation helpers: `MAX_ORDER_CALL_ATTEMPTS = 3`, `RETRYABLE_CALL_STATUSES`, `ACTIVE_CALL_STATUSES`, `getIstHour`, `assertCallingHoursAllowed`, `deriveProcessingStatus`, `resolveSafeAgentRef`, `sanitizeExtendedExtractedData` (14 fields), and `syncOrderCallStateTx`.
10. `functions/calls/functions.js` — Added OmniDimension readiness (`omniDimensionReady`), atomic transaction call syncing (`syncOrderCallStateTx`) onto linked Buyer & Supplier orders, `processingStatus`/`errorStatus`/`initiatedAtMs`/`completedAtMs`/`agentRef` fields, and order-linked callables: `authorizeOrderSupplierCalls`, `retryOrderSupplierCall`, `listOrderCalls`.
11. `functions/calls/orderCalls.test.js` *(new)* & `functions/package.json` — Added 3 Cloud Functions integration tests covering order-linked call authorization, consent gating, provider mismatch checks, duplicate webhook dedup, out-of-order regression protection, 14-field sync without auto-confirmation/stock deduction, retry limit (`3` max), calling-hours checks, allowlist enforcement, and tenant isolation.
12. `src/firebase/functions.ts` — Expanded `CallExtractResult`, `CallRecordView`, and `OrderDiscoverySupplier` types and added `authorizeOrderSupplierCalls`, `retryOrderSupplierCall`, and `listOrderCalls` wrappers.
13. `src/utils/orderWorkflow.ts` — Added `MAX_ORDER_CALL_ATTEMPTS`, `getCallStatusMeta`, `isCallRetryable`, and `formatExtractedField` (`"Unknown"` normalization).
14. `src/components/BuyerOrderDiscoverySection.tsx` — Added opt-in supplier selection, language & safe call mode selector (`mock_demo` default vs readiness-gated `real_test`), explicit buyer authorization + disclosure checkboxes, per-supplier **AI Voice Call Record** details, consented transcript toggle, inline retry flow, and **Side-by-Side Supplier Comparison** table separating formal quotations from unconfirmed phone extracts.
15. `src/pages/QuotationsPage.tsx` — Connected `/v1/calls/config` readiness, batch dispatch (`/v1/calls/start`), bounded polling (`/v1/calls/batches/{batch_id}`), and added the supplier-scoped **AI Voice Call Activity & Recorded Response** section on Supplier Orders (strictly isolated to the logged-in supplier's own request/call).
16. `agents/tests/test_telephony.py`, `agents/tests/test_api_security.py`, and `src/utils/orderWorkflow.test.ts` — Added Phase 2 unit & API tests for `OmniDimensionProvider`, calling hours, webhook signatures, 14-field extraction/`unknown` defaults, `fetch_call_log` fallback, `/v1/calls/config`, call retry limits, and UI disclaimers.

*(Plus prior Phase 1 and pre-existing working-tree files preserved untouched in `git status --short`.)*

---

## 3. Capabilities Status Breakdown

| Capability | Status | Details & Safeguards |
| --- | --- | --- |
| **OmniDimension Web Widget** | Working (Preserved) | Single widget `<script>` in `index.html`; independent of backend outbound call engine. |
| **Backend Call Initiation (`/api/v1/calls/dispatch`)** | Implemented & Unit-Tested (Mocked HTTP) | `OmniDimensionProvider.initiate_call` dispatches via Bearer API key + `__post_call_actions.webhook`. **Live PSTN calls NOT verified** because production credentials (`OMNIDIMENSION_API_KEY`, `OMNIDIMENSION_AGENT_ID`), HTTPS `PUBLIC_API_BASE_URL`, and supplier test phone tests are not configured/triggered in ₹0 local mode. |
| **Order → Call Job Linkage & Idempotency** | Implemented & Verified in Tests | `authorizeOrderSupplierCalls` maps deterministic `callId` per `(orderId, supplierMatchId)` with `parentBuyerOrderId` and `supplierOrderId`, blocking duplicate active/completed call jobs and enforcing `1–5` opted-in suppliers (`1` max for `real_test`). |
| **Supplier Consent & Eligibility Filtering** | Implemented & Verified in Tests | Online presence (`presenceStatus`) is kept strictly separate from `aiCallConsent.optedIn` + valid backend E.164 phone; buyers can select only opted-in suppliers, and backend re-validates before queueing and before dialing. |
| **Call Status Lifecycle & Safe Retries** | Implemented & Verified in Tests | Tracks `queued`, `initiating`, `ringing`, `connected`, `completed`, `no_answer`, `busy`, `rejected`, `failed`, `cancelled`, `not_eligible`, `waiting_for_authorization`; `retryOrderSupplierCall` retries `failed`/`no_answer`/`busy`/`cancelled` up to `MAX_ORDER_CALL_ATTEMPTS = 3`. |
| **Webhooks & Transcript / Log Retrieval** | Implemented & Unit-Tested | `/v1/calls/webhooks/omnidimension` verifies HMAC header / Bearer / signed URL `sig`, ignores duplicate `event_id` via `_security_webhook_events`, prevents terminal status regression, and falls back to `GET /calls/logs/{call_log_id}` if a completed payload omits summary/extracted variables. |
| **14-Field Structured Conversation Extraction** | Implemented & Unit-Tested | Normalizes `requestedPartNumber`, `compatibleModels`, `availability`, `availableQuantity`, `partGrade`, `condition`, `unitPrice`, `taxInfo`, `deliveryCharges`, `totalEstimatedPrice`, `warranty`, `returnPolicy`, `deliveryEstimate`, `supplierDecision` + `optOutRequested`, defaulting unstated values to `"unknown"` or `null`. |
| **Buyer Orders & Supplier Orders Sync** | Implemented & Build/Unit-Tested | `syncOrderCallStateTx` atomically updates both `tenants/{buyerUid}/orders/{buyerOrderId}` (`discoverySuppliers[]`) and `tenants/{supplierUid}/orders/{supplierOrderId}` inside Firestore transactions (all reads before writes). |
| **Approval & Inventory Isolation** | Implemented & Verified in Tests | Phone responses stay tagged `"phone_call_unconfirmed"`; UI allows **Approve Quote** only after a formal supplier quotation is issued; inventory stock deducts only after explicit buyer approval + explicit supplier final confirmation. |
| **OmniDimension Live Hangup (`cancel_call`)** | Safe Fallback Only | Documented OmniDimension REST contract in Phase 2 does not expose a live mid-call hangup `DELETE` endpoint, so `OmniDimensionProvider.cancel_call` returns `False` while Firestore marks local job state `cancelled`. |

---

## 4. Security & Privacy Controls

- **Tenant Isolation:** `authorizeOrderSupplierCalls`, `retryOrderSupplierCall`, `listOrderCalls`, and `syncOrderCallStateTx` validate authenticated ownership (`buyerUid` / `supplierUid`) on every order and call record; cross-tenant callers (`buyB`, `supB`) receive `not-found` and write denied audit logs.
- **No Secret or Phone Exposure:** `OMNIDIMENSION_API_KEY`, `OMNIDIMENSION_WEBHOOK_SECRET`, `PARTBRIDGE_TELEPHONY_INTERNAL_KEY`, and raw `TEST_CALL_ALLOWLIST_NUMBER` remain backend-only; `/v1/calls/config` exposes only masked phone tail digits (`+91 ••••••XXXX`).
- **Transcript Privacy:** Transcripts are persisted and exposed (`callTranscriptAvailable: true`) **only** when the supplier has explicitly opted into `recordingConsent: true`.
- **Rate Limits & Abuse Prevention:** Enforces hourly per-supplier limit (`3` calls/hr), per-buyer `supplier_call` (`5`/hr) and `order_call_retry` (`15`/hr) limits, idempotency locks (`order_call_authorize`), `mock_demo` default mode, and `09:00–20:00 IST` calling hours for `real_test`.

---

## 5. Exact Automated Verification Results

All checks below were executed cleanly **after the final Phase 2 edits** with zero real phone calls initiated:

| Check | Command | Exact Result |
| --- | --- | --- |
| **Cloud Functions ESLint** | `npm --prefix functions run lint` | **Passed — 0 errors, 0 warnings** |
| **Cloud Functions Test Suite** | `npm --prefix functions test` (in-memory `fakeFirestore`) | **116 passed, 0 failed, 0 skipped** (includes 3 new integration tests in `functions/calls/orderCalls.test.js`) |
| **Frontend Utility & Source Checks** | `node --experimental-strip-types --test src/utils/*.test.ts src/components/three/*.test.ts` | **33 passed, 0 failed, 0 skipped** (includes 2 new Phase 2 test cases in `src/utils/orderWorkflow.test.ts`) |
| **TypeScript Typecheck** | `npx tsc --noEmit` | **Passed (exit code 0)** |
| **Production Bundle Build** | `npm run build` (`tsc -b && vite build`) | **Passed (`dist/` built in 7.69s)** |
| **Python Backend Test Suite** | `agents\.venv\Scripts\python.exe -m pytest -q agents\tests` | **76 passed, 0 failed** (1 existing Starlette `httpx` deprecation warning; includes 3 new Phase 2 OmniDimension/calling-hours tests) |
| **Built Bundle Leak Scan** | `Select-String -Path dist\assets\*.js -Pattern "9876543210|OMNIDIMENSION_API_KEY|OMNIDIM_API_KEY|PARTBRIDGE_TELEPHONY_INTERNAL_KEY|EXOTEL_API_TOKEN|TWILIO_AUTH_TOKEN|TEST_CALL_ALLOWLIST_NUMBER"` | Only `SettingsPage.tsx` E.164 input placeholder (`+919876543210`) appeared; **0 matches** for API keys, backend tokens, or configured allowlist phone numbers |

---

## 6. Remaining Manual Requirements & Environment Limits

1. **Live Browser & Live Firebase Emulator Verification (Not Run in This Sandbox):**
   - Firebase Emulators (`firebase emulators:start`) and interactive headless browser E2E against the updated Buyer Orders / Supplier Orders pages were not executed inside this Windows sandbox environment; Cloud Functions behavior was verified against `functions/testing/fakeFirestore.js`, and FastAPI/webhook/provider behavior was verified with `TestClient` + mocked HTTP requests.
2. **Real Outbound PSTN Calling Requirements (Intentionally Disabled Until Configured):**
   - To run an authorized single-number live `real_test` call outside mock mode during `09:00–20:00 IST`, the operator must configure in backend `.env`: `OMNIDIMENSION_API_KEY`, `OMNIDIMENSION_AGENT_ID`, `OMNIDIMENSION_WEBHOOK_SECRET`, `TEST_CALL_ALLOWLIST_NUMBER` (and supplier account matching that single allowlisted E.164 number with `optedIn: true`), `PARTBRIDGE_TELEPHONY_INTERNAL_KEY`, and an `https://` `PUBLIC_API_BASE_URL`.
   - OmniDimension `cancel_call` mid-call hangup remains a safe `False` no-op until OmniDimension publishes/verifies an explicit REST cancellation endpoint.
