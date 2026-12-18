# PARTBRIDGE AI — Stage 11 Security Readiness & Hardening Audit

**Audit Date:** 2026-12-16  
**Audited Workspace:** `C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited`  
**Scope:** End-to-end buyer/supplier marketplace, ADK/local-LLM Gateway, Storage image analysis, real-time WebSocket audio bridge, and telephony provider callbacks.

---

## 1. Executive Summary & Remediations Applied

All critical and high-severity implementation vulnerabilities discovered during the Stage 11 audit have been remediated in code and covered by unit/integration tests. Remaining operational prerequisites before live public launch (Cloud Armor / Redis distributed FastAPI rate limiting, enabling `PARTBRIDGE_ENFORCE_APP_CHECK=true` after live App Check token verification, Secret Manager provisioning, and legal/TRAI telephony compliance) are explicitly tracked below.

### Findings Fixed in This Session
1. **[HIGH — FIXED] Production `mock_demo` Webhook Spoofing Surface (`agents/partbridge_agents/api.py`):**
   - *Previous Risk:* `POST /v1/calls/webhooks/mock_demo` remained mounted with default fallback `"demo-webhook-secret"` even when `TELEPHONY_PROVIDER` was set to `"exotel"` or `"twilio"`.
   - *Fix:* `mock_demo` webhook route is now disabled (`404`) outside emulator environments unless `TELEPHONY_PROVIDER=mock_demo`, and `_demo_webhook_secret()` returns `""` when disabled. Additionally, `recordInternalCallUpdate` in `functions/calls/functions.js` verifies `idxData.mode === providerName` so a spoofed provider cannot update another provider's call.
2. **[HIGH — FIXED] Unauthenticated / Replayed WebSocket Media Stream Risk (`agents/partbridge_agents/telephony/stream_handler.py`, `call_security.py`):**
   - *Previous Risk:* No authenticated WebSocket endpoint existed; without per-call HMAC binding and single-connection exclusivity, concurrent streams could replay or hijack an active `call_id`.
   - *Fix:* Implemented `@app.websocket("/v1/calls/stream/{call_id}")` validating: (a) strict 32-hex `call_id`, (b) short-lived HMAC-SHA256 `token` + `exp` bound to `(call_id, batch_id, buyer_uid, supplier_uid, provider_name)`, (c) active opt-in & non-terminal call state recovered from Firestore, and (d) `_ACTIVE_STREAM_CALLS` exclusivity lock rejecting concurrent duplicate stream connections (`1008`).
3. **[HIGH — FIXED] Non-HTTPS Callback URL & Wildcard CORS Guards (`api.py`, `call_manager.py`, `twilio_provider.py`):**
   - *Fix:* `CORSMiddleware` strips `"*"` from `AGENT_ALLOWED_ORIGINS` (incompatible with `allow_credentials=True`). `CallManager._build_callback_urls` enforces `https://` for `PUBLIC_API_BASE_URL` outside emulator mode. `TwilioProvider` XML-escapes `stream_ws_url` via `quoteattr` and reconstructs canonical proxy HTTPS URLs for `X-Twilio-Signature`.
4. **[MEDIUM — FIXED] Consistent App Check Configuration (`functions/*.js`):**
   - *Fix:* Standardized `ENFORCE_APP_CHECK = process.env.PARTBRIDGE_ENFORCE_APP_CHECK === "true"` across `functions/index.js`, `functions/marketplace/functions.js`, `functions/conversations/functions.js`, and user-facing callables in `functions/calls/functions.js` (`INTERNAL_OPTIONS` remains `enforceAppCheck: false` and authenticated via constant-time `x-partbridge-internal-key`).

5. **[HIGH — FIXED POST-AUDIT] Ollama Session History Persistence & Un-JWT Internal Call Recovery (`agents/partbridge_agents/api.py`):**
   - *Previous Risk:* Local Ollama `/v1/chat` turns sent unsupported payload fields to `appendConversationEvent` (silently dropping session history), and `_call_manager` omitted `internal_fn=_call_internal_telephony_fn` (forcing internal WebSocket call recovery `getInternalCallContext` and un-JWT webhooks through user-JWT validation).
   - *Fix:* Ollama `/v1/chat` now persists real ADK `Event` objects through `FirestoreSessionService.append_event(...)` (raising HTTP `503` on failure), and `_call_manager` explicitly binds `internal_fn=lambda name, payload: _call_internal_telephony_fn(name, payload)`. Both fixes are covered by dedicated regression tests (`test_ollama_chat_persists_valid_adk_events_to_firestore_session_service` and `test_api_call_manager_internal_fn_works_without_user_jwt`).

---

## 2. Detailed Security Control Matrix

| Domain | Enforcement Location | Verification Status | Remaining Production Notes |
|---|---|---|---|
| **Firebase Tenant Isolation** | `firestore.rules` (deny-all except own `users/{uid}`), `functions/security/tenant.js` (`tenants/{uid}/...`), `authorize.js` | **PASS** (14/14 Firestore rules + 9/9 Storage rules + Emulator/E2E suites) | Never loosen `firestore.rules` to allow direct client writes to marketplace/call collections. |
| **Supplier Inventory Confidentiality** | `functions/marketplace/functions.js` + `logic.js` (`buildListing`, `publicListingView`); private `tenants/{uid}/inventory`; `searchMyInventory` | **PASS** (103 Functions tests) | Public listings expose only coarse availability (`in_stock`/`limited`/`out_of_stock`), never `unitPrice`, exact `quantity`, or raw `phone`. |
| **Supplier Quotation & Pricing Confidentiality** | `safeRecord` strips `inventoryUnitPriceAtQuote`, `activeQuotes`, `buyerUid`, `supplierUid`; buyer/supplier separate tenant copies | **PASS** | `evaluateOrder` re-verifies supplier live price & stock at order placement and acceptance. |
| **Buyer Authorization Boundaries** | `requirePermission` (`rbac.js`), explicit `buyerConfirmation` + `recordingNoticeAcknowledged` (`calls/functions.js`), explicit `placeOrder` | **PASS** | LLM agents (both ADK & Ollama) have read/draft tools only and cannot submit RFQs, initiate calls, or confirm orders. |
| **Firebase ID-Token Verification** | `api.py:_verify_request_token` (`check_revoked=True` outside `FIREBASE_AUTH_EMULATOR_HOST`, fail-closed) + Firebase `onCall` auth | **PASS** | Ensure Cloud Run / agent runtime service account has Firebase Auth Admin token verification permissions. |
| **App Check Readiness** | `src/firebase/firebase.ts` (ReCaptcha Enterprise in prod build); `PARTBRIDGE_ENFORCE_APP_CHECK` toggle across `functions/*.js` | **PARTIAL / READY TO ENABLE** | Currently `false` by default; enable `PARTBRIDGE_ENFORCE_APP_CHECK=true` only after verifying live browser + agent App Check token flow. |
| **Distributed Rate Limiting** | Firestore transactional `consumeRateLimit` (`_security_rate_limits`, 20+ policies including `supplier_call: 5/hr`, per-supplier `3 calls/hr`); FastAPI `_consume_agent_rate_limit` (`20/min`, bounded 10k users) | **PARTIAL** | Firestore rate limits are distributed (**PASS**); FastAPI `/v1/chat`, `/v1/speech/*`, `/v1/analyze-image` limiter is process-local — place behind Cloud Armor / Redis before multi-worker scaling. |
| **WebSocket Authentication** | `stream_handler.py` (`verify_stream_token` HMAC-SHA256 + `exp` + call/provider/opt-in check + `_ACTIVE_STREAM_CALLS` exclusivity) | **PASS** (simulated WebSocket tests) | Require `wss://` TLS termination at load balancer and rotate `PARTBRIDGE_TELEPHONY_STREAM_SECRET`. |
| **Webhook Authentication** | `ExotelProvider` (`X-Exotel-Signature` HMAC-SHA256 or per-call signed `sig` query token); `TwilioProvider` (proxy-aware `X-Twilio-Signature` HMAC-SHA1) | **PASS** (unit tests; live Exotel/Twilio signing untested) | Optionally layer Exotel/Twilio source IP allowlisting at Cloud Armor/reverse proxy. |
| **Call Replay Protection** | `WebhookDeduplicator` (RAM) + Firestore `_security_webhook_events` transaction (`recordInternalCallUpdate`), monotonic status transitions, `withIdempotency` | **PASS** | Periodically prune old `_security_webhook_events` and `_security_idempotency` docs via scheduled TTL/cleanup. |
| **Session Ownership** | `conversations/functions.js` (`authorizeTenantCollection`), `api.py` checks `user_id == uid`, `app_name == "partbridge_ai"`, `state.role == role`; `call_id` -> `sessionId` bound in `_telephony_call_index` | **PASS** | Role change on an account blocks accessing sessions created under the previous role. |
| **Secret Management** | `.env` gitignored; `PARTBRIDGE_TELEPHONY_INTERNAL_KEY` & `PARTBRIDGE_TELEPHONY_STREAM_SECRET` fail closed outside emulator | **PASS** (code) | Store all production keys in Google Cloud Secret Manager; never commit `.env` or embed secrets in Vite `VITE_*`. |
| **CORS & HTTPS Requirements** | `CORSMiddleware` disallows `"*"`; `CallManager` rejects non-HTTPS `PUBLIC_API_BASE_URL` outside emulator; `_is_allowed_image_download_url` allowlists Google Storage HTTPS hosts | **PASS** | Set `AGENT_ALLOWED_ORIGINS` strictly to exact production `https://` frontend origin(s). |
| **Recording & Privacy Consent** | `aiCallConsent.optedIn` + separate `recordingConsent` (default `false`); `applyCallUpdateTx` forces `transcript=null` when `recordingConsent !== true`; verbal/DTMF opt-out sets `optedIn=false` immediately; zero audio logging | **PASS** | Confirm TRAI 1601/140 CLI + DPDP Act opening notice wording with legal counsel before live PSTN dialing. |
| **Audit Logging & Data Retention** | Tenant-scoped `tenants/{uid}/audit_logs` for access denials, calls, quotes, orders, sessions, language updates | **PASS** | Define retention/TTL policies for `audit_logs`, `calls`, and `conversations` prior to production launch. |

---

## 3. Remaining Open Risks / Pre-Deployment Blockers

1. **Medium — Process-Local FastAPI Rate Limiter & Stream Lock:** `_consume_agent_rate_limit` and `_ACTIVE_STREAM_CALLS` are process-local in Python memory; multi-worker production deployments must back them with Cloud Armor + Redis / sticky routing (or distributed Firestore leases for streams).
2. **Medium — App Check Enforcement Disabled by Default:** `PARTBRIDGE_ENFORCE_APP_CHECK` is `"false"` until end-to-end production App Check verification is completed.
3. **High (Operational/Compliance) — Live Telephony Credentials & Telecom KYC:** No Exotel/Twilio production secrets, Exophone, TRAI DLT registration, or live PSTN webhook IP allowlist are provisioned yet.
4. **Low — `requestAccountRegistration` Phone Format:** Registration stores user-supplied phone (`<= 30` chars) and defers strict E.164 normalization to `updateSupplierCallConsent`; safe, since unverified numbers cannot receive AI calls.
5. **Low (Budget Scope) — Offline `/v1/analyze-image` Behavior:** In zero-cost `GOOGLE_API_KEY=""` mode, Gemini Vision fails closed cleanly (`503`) rather than making metered cloud requests; wiring local Ollama vision into `/v1/analyze-image` remains optional future work.
