# PARTBRIDGE AI – STAGE 10.1: TELEPHONY INTEGRATION READINESS AUDIT

**Audit Date:** 2026-12-15  
**Audited Workspace:** `C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited`  
**Original Workspace:** `C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai` (untouched)  

**Status Legend:**
- **PASS** – Implemented and verified.
- **PARTIAL** – Implemented in part, but incomplete for live PSTN operations.
- **NOT IMPLEMENTED** – Missing implementation.
- **NOT TESTED** – No live verification evidence.
- **NEEDS PROVIDER CONFIGURATION** – Requires external provider account, verified caller ID, KYC/regulatory approval, or deployment secrets.

---

## 1. Overall Readiness Assessment
- **Control Plane (Buyer Authorization, Supplier Consent, Phone Masking, Tenant Isolation, Advisory Call Storage):** **PASS** locally on Firebase Emulators + unit tests (`mock_demo` simulation).
- **Live PSTN Calling & Real-Time Audio AI Operations:** **NOT READY** (**PARTIAL** provider adapters + **NOT IMPLEMENTED** live WebSocket audio bridge + **NEEDS PROVIDER CONFIGURATION**).
- **Bottom Line:** A buyer *cannot* place a real AI-spoken phone call to an Indian supplier today even if Exotel/Twilio API keys are pasted into `.env`, because:
  1. There is **no live WebSocket (`wss://`) media bridge** in `agents/partbridge_agents/api.py` connecting telephony audio frames (`8kHz` / `16kHz` PCM) to STT → Gemini → TTS → outbound PCM packets.
  2. `CallManager` passes `webhook_url=None` and `stream_ws_url=None`, relies on **in-process RAM** for active call tasks/state/deduplication, and persists outcomes using the buyer's 1-hour Firebase ID token rather than a backend service credential.
  3. `ExotelProvider.cancel_call()` and `TwilioProvider.cancel_call()` are stubs for active/ringing PSTN calls, and `ExotelProvider.verify_webhook_signature()` expects `X-Exotel-Signature` HMAC-SHA256 whereas Exotel's standard `StatusCallback` relies on HTTPS + Exotel IP allowlisting / Basic Auth / query token unless a custom HMAC gateway sits in front.

---

## 2. Complete Call-Flow Verification Table

| # | Flow Step | Status | Evidence / Technical Gap |
|---|---|---|---|
| 1 | Buyer selects suppliers from catalogue | **PASS** | Verified in `src/pages/BuyerAgentPage.tsx` + `searchCatalogue`. |
| 2 | Buyer explicitly authorizes calls (`buyerConfirmation`, `recordingNoticeAcknowledged`) | **PASS** | Unchecked checkboxes in `src/components/BuyerCallPanel.tsx` + `authorizeBuyerCallBatch`. |
| 3 | Firebase verifies buyer identity, role, quota, consent & E.164 phone | **PASS** | Verified in `functions/calls/functions.js` (`calls/functions.test.js` + live emulator). |
| 4 | Backend obtains verified supplier contact details without exposing raw phone to frontend | **PASS** | `getAuthorizedCallDispatchTargets` gated by `x-partbridge-internal-key`. |
| 5 | Telephony provider initiates outbound PSTN call | **PARTIAL / NEEDS PROVIDER CONFIGURATION** | `MockDemoTelephonyProvider` verified (**PASS**). `ExotelProvider` & `TwilioProvider` fail closed without creds (**NOT TESTED** against live PSTN). `CallManager` passes `webhook_url=None` and `stream_ws_url=None`. |
| 6 | Supplier answers & live telephone audio reaches AI | **NOT IMPLEMENTED** | `@app.websocket` streaming route missing in `agents/partbridge_agents/api.py`. `MediaStreamSession` in `voice_agent.py` is a dataclass only. |
| 7 | Speech-to-text processes supplier speech (`en-IN` / `te-IN`) | **NOT IMPLEMENTED** | Browser `SpeechRecognition` cannot accept PSTN audio streams. Server-side telephony STT (e.g., Sarvam Saaras or Gemini Live / Google Cloud STT) is not wired. |
| 8 | Gemini generates contextual voice response & handles silence/interruptions | **PARTIAL** | Text/JSON turn logic (`SupplierCallingAgent.generate_next_turn` + 503 fallback) exists, but real-time VAD, barge-in (`clear` frames), and silence timeouts over audio streams are **NOT IMPLEMENTED**. |
| 9 | Text-to-speech generates spoken audio returning to supplier | **NOT IMPLEMENTED** | Browser `SpeechSynthesis` cannot stream into PSTN. Server-side `te-IN`/`en-IN` PCM 8kHz/16kHz TTS returning base64 frames (`320`-byte aligned chunks) is missing. |
| 10 | AI collects supplier availability, price, delivery & opt-out intent | **PARTIAL** | Verified via simulated turns + `extract_call_summary` (`PASS` in demo/unit tests); **NOT TESTED** over live noisy PSTN audio. |
| 11 | Call ends & webhooks update status securely | **PARTIAL** | `/v1/calls/webhooks/{provider}` checks signatures + deduplicates in memory (`PASS`), **but** does not persist terminal webhook updates back to Firestore `recordCallOutcome` and in-memory state is lost across restarts/workers. |
| 12 | Results stored tenant-isolated & strictly labeled `phone_call_unconfirmed` | **PASS** | Verified in `functions/calls/functions.js` & `stage10_live_calling_audit.py` (0 auto-issued quotes). |
| 13 | Buyer sees live call status cards, transcript (only if consented) & advisory summary | **PASS** (UI build + emulator data) | Verified in `BuyerCallPanel.tsx` + `listBuyerCallBatches`; browser visual click-through during a real PSTN call is **NOT TESTED**. |

---

## 3. Exotel API Integration Assessment (`exotel_provider.py`)
**Overall Status:** **PARTIAL / NEEDS PROVIDER CONFIGURATION / NOT TESTED**

Audited against official Exotel API & AgentStream specifications:
1. **Outbound Call API (`initiate_call`):** **PARTIAL** — Posts form data to `https://{EXOTEL_SUBDOMAIN}/v1/Accounts/{sid}/Calls/connect.json` with HTTP Basic Auth `(api_key, api_token)`, `From=req.to_number`, `CallerId=EXOTEL_EXOPHONE`, `Url=http://my.exotel.com/{sid}/exom/{app_id}`, `CallType="trans"`, `CustomField="{batch_id}:{call_id}"`, `Record="true"|"false"`. Matches Exotel's `Calls/connect.json` pattern, **but** `CallManager` currently sends `webhook_url=None`, so `StatusCallback` and `StatusCallbackEvents[]` are never registered per call. Also `Record="true"` requires verifying Exotel account recording settings & privacy notice.
2. **Account SID, Exophone & Voicebot Applet Setup:** **NEEDS PROVIDER CONFIGURATION** — Requires active Exotel KYC-verified account, assigned Exophone (`EXOTEL_EXOPHONE`), and a configured App Bazaar Voicebot Applet (`EXOTEL_VOICEBOT_APP_ID`) pointing `wss://<api_host>/v1/calls/stream/{call_id}?sample-rate=8000` (or `16000`).
3. **AgentStream WebSocket Audio Constraints:** **NOT IMPLEMENTED** — Official AgentStream streams raw linear PCM (`raw/slin`, 16-bit mono little-endian, default `8kHz` or `16kHz` via `?sample-rate=16000`) base64-encoded inside JSON `{event: "connected"|"start"|"media"|"dtmf"|"stop"|"clear"}`. Bot outbound audio chunks must be `3.2 KB`–`100 KB` and a strict **multiple of `320` bytes**, with WebSocket handshake completing within `10s`. None of this framing or `clear` barge-in loop exists yet.
4. **Webhook Security (`verify_webhook_signature`):** **PARTIAL (RISK)** — `ExotelProvider.verify_webhook_signature` strictly requires `X-Exotel-Signature` HMAC-SHA256. However, Exotel's standard `StatusCallback` uses **HTTPS + Exotel IP allowlisting** (or signed query string / Basic Auth in callback URL) rather than `X-Exotel-Signature` on all accounts. Deployed as-is, live Exotel callbacks could fail with `401 Invalid webhook signature`. Recommendation: support **per-call HMAC URL token (`?sig=...&call_id=...`) + Exotel source IP / Cloud Armor allowlisting** alongside optional header HMAC.
5. **Active Call Cancellation (`cancel_call`):** **NOT IMPLEMENTED** — `cancel_call()` currently only returns `bool(provider_call_id)` without calling Exotel's REST termination API; only queued pre-dial tasks stop cleanly.
6. **Provider Timeouts & Retries:** **PARTIAL** — Synchronous `requests.post(..., timeout=15)` runs in `asyncio.to_thread`; no HTTP connection pooling or specific handling for Exotel `429` / `5xx` rate-limit responses vs fatal `400` KYC/DND rejections (`CallManager` retries up to 1 time even on `HTTPError` 4xx invalid-number/DND errors!).

---

## 4. Twilio Integration Assessment (`twilio_provider.py`)
**Overall Status:** **PARTIAL / NOT TESTED / NEEDS PROVIDER CONFIGURATION**

1. **Outbound Voice (`initiate_call`):** **PARTIAL** — Uses Twilio `Accounts/{sid}/Calls.json` Basic Auth, TwiML `<Connect><Stream url=.../></Connect>`, `Record="true"|"false"`. However, `CallManager` passes `stream_ws_url=None` and `webhook_url=None`, causing fallback to static `<Say>Connecting...</Say>` without media streaming or callbacks. Also note `<Say>` in `twilio_provider.py` uses XML string interpolation — `req.stream_ws_url` must be strictly validated/XML-escaped if enabled.
2. **Webhook Verification (`verify_webhook_signature`):** **PASS (unit logic)** / **NOT TESTED (live)** — Uses official Twilio `X-Twilio-Signature` HMAC-SHA1 algorithm over URL + sorted `form_params`. However, behind a reverse proxy/Cloud Run, `str(request.url)` in FastAPI (`api.py:692`) can see `http://` instead of `https://` if `X-Forwarded-Proto` isn't respected, breaking Twilio signature validation unless external canonical URL reconstruction is used.
3. **Call Cancellation (`cancel_call`):** **NOT IMPLEMENTED** — Returns `bool(provider_call_id)` without calling `POST .../Calls/{Sid}.json` (`Status=completed`).
4. **Suitability for India:** Secondary fallback only; India calls cost ~$0.0496–$0.0699/min USD, Media Streams run outside India (`IE1`/`AU1`/`US1`) adding latency, and TRAI 140/1600/DND compliance is not natively bundled.

---

## 5. Live Audio Bridge Assessment
**Overall Status:** **NOT IMPLEMENTED**

- **Incoming audio frames:** Missing. Zero WebSocket endpoints in `agents/partbridge_agents/api.py`.
- **Format & Chunking (`320`-byte alignment):** Missing. No PCM resampling, `raw/slin` base64 decoding/encoding, or 100ms (`3.2 KB`) chunker exists.
- **Turn-taking & Barge-in (`clear` events):** Missing. No bidirectional send/receive coroutine pair to cancel queued outbound audio chunks when a supplier interrupts (`clear` event).
- **Silence & Timeout detection:** Missing. Only browser UI speech (`src/utils/voiceSupport.ts`) has a 20s timeout; PSTN stream silence detection (`8–10s` no-speech prompt / graceful hangup) and `60m` max session guard do not exist.
- **Safe Disconnect & Resource Cleanup:** Missing. No WebSocket disconnect handler calling `extract_call_summary` and persisting terminal results when a supplier hangs up mid-call.

---

## 6. Gemini Integration Assessment (`voice_agent.py`)
**Overall Status:** **PARTIAL**

- **Current implementation:** `SupplierCallingAgent` (`agents/partbridge_agents/telephony/voice_agent.py`) uses `google.genai.Client` (`gemini-2.5-flash`) synchronously inside `asyncio.to_thread` for text turn generation and post-call JSON extraction (`CallQuoteExtract` with `information_source="phone_call_unconfirmed"`), with automatic fallback to `_deterministic_turn()` if Gemini returns transient `503 ServerError`.
- **Gaps for Live Calls:**
  1. Instantiates a fresh `genai.Client(...)` on every turn instead of sharing a client or maintaining an async live session.
  2. No latency budget verification over real streaming audio (turn-based text REST `generate_content` after STT works cleanly with ~400–800ms LLM latency; alternatively, **Gemini Live API** WebSocket supports native `8kHz`/`16kHz` PCM + telephony VAD).
  3. Tool/prompt guardrails hold in text/mock tests (`PASS`), but prompt-injection resilience against adversarial spoken ASR transcripts (e.g., supplier speaking prompt-override phrases on a live call) has not been tested on live ASR streams (**NOT TESTED**).

---

## 7. Telugu (`te-IN`) & English (`en-IN`) STT/TTS Assessment
**Overall Status:** **NOT IMPLEMENTED (for Server/PSTN Audio)** *(Browser Web Speech API is **PASS** for web chat only)*

Browser `SpeechRecognition` / `SpeechSynthesis` **cannot** process telephony audio streams. Required server-side options for Indian PSTN (`8kHz`/`16kHz` mono PCM):

| Pipeline Option | Telephony `8kHz` Support | English (`en-IN`) & Telugu (`te-IN`) Quality | Estimated Speech Cost | Engineering Tradeoff |
|---|---|---|---|---|
| **Option A (Recommended for MVP): Exotel AgentStream + Sarvam AI (`Saaras` STT + `Bulbul` TTS) + `gemini-2.5-flash`** | Native `8kHz` tuning in `Saaras` | Purpose-built for `te-IN`, `en-IN`, and Telugu–English code-switching ("Tenglish"), hosted in India | **STT:** ₹0.49/min (`Saaras`)<br>**TTS:** ₹2.00 / 1,000 chars (`Bulbul`)<br>**LLM:** negligible text tokens (~₹0.05/min) | Deterministic structured JSON/state machine in `SupplierCallingAgent`; clean control over part numbers (`6205-2RS`, `₹4,500`) and opt-out rules. Requires Sarvam API key. |
| **Option B: Exotel AgentStream + Gemini Live API (`BidiGenerateContent`)** | Native `8kHz` & `16kHz` PCM + telephony VAD configs | Supports `te-IN` & `en-IN` with code-switching; pronunciation of regional industrial terms requires live testing | **Input:** ~$3/1M audio tokens (~$0.005/min)<br>**Output:** ~$12/1M audio tokens (~$0.018/min) | Lowest round-trip latency (~1 hop WebSocket-to-WebSocket) with built-in VAD/barge-in; requires carefully validating how Gemini Live triggers structured end-of-call extraction and strict policy adherence. |
| **Option C: Google Cloud STT V2 (`telephony`) + `gemini-2.5-flash` + Google Cloud TTS** | Dedicated `8kHz` `telephony` profile | Good `en-IN` & `te-IN` WaveNet/Neural2; slightly higher cost and weaker colloquial Tenglish vs Sarvam | **STT:** $0.016/min (~₹1.35/min)<br>**TTS:** ~$4–$16 / 1M chars | Already inside GCP/Firebase ecosystem if Google-only billing is preferred. |

---

## 8. Distributed Concurrency & Persistence Assessment (`call_manager.py`)
**Overall Status:** **PARTIAL (Single-process local works; NOT production-safe across restarts or >1 worker)**

Specific flaws verified in `agents/partbridge_agents/telephony/call_manager.py` & `api.py`:
1. **In-Memory Runtime Maps:** `_batches`, `_calls`, `_provider_sid_to_call_id`, `_launched_keys`, `_batch_tasks`, `_cancelled_batches`, and `WebhookDeduplicator` exist strictly in Python process memory.
2. **Webhook Worker Split-Brain:** If Worker 1 initiates a call and a cloud load balancer routes `POST /v1/calls/webhooks/{provider}` to Worker 2 (or after a container scale/restart), Worker 2's `handle_webhook_event` finds `tc is None` (`matched: False`) and **never persists the provider status to Firestore**!
3. **Semaphore Scope:** `asyncio.Semaphore(max_concurrent_calls)` bounds concurrency inside one process, not globally across horizontal replicas or across concurrent batches from the same buyer.
4. **Short-Lived Buyer Token in Background Tasks:** `CallManager.start_batch` captures `caller_token` (user's Firebase ID token, 1-hour expiry). If the process restarts, or an asynchronous webhook arrives without a buyer token, `recordCallOutcome` cannot authenticate as the buyer.
5. **Missing Webhook-to-Firestore Bridge:** `receive_telephony_webhook` in `api.py:660-702` updates only in-memory `CallManager` state instead of calling a trusted backend-to-Functions updater (`recordWebhookCallUpdate` verified by `x-partbridge-internal-key` + `providerCallId`/`callId` index without needing the buyer's JWT).
6. **Required Production Architecture:** Move active queue & concurrency locks into **Cloud Tasks / Redis** (or Firestore distributed lease transactions) and make every webhook update **directly persist to Firestore** idempotently using `provider_event_id` deduplication docs (`_security_idempotency` / webhook dedup collection).

---

## 9. Security Audit Findings
All local emulator & unit security boundaries verified (**PASS**), with **4 production hardening items** identified for live deployment:

| Control | Current Status | Details / Findings |
|---|---|---|
| Mandatory Buyer Auth & Checkboxes | **PASS** | `authorizeBuyerCallBatch` enforces `calls:approve`, buyer role, `buyerConfirmation === true`, `recordingNoticeAcknowledged === true`. |
| Mandatory Supplier Opt-In & Withdrawal | **PASS** | `users/{uid}.aiCallConsent.optedIn === true` required; withdrawal or verbal opt-out blocks future calls immediately. |
| Raw Phone Protection (`maskPhone`) | **PASS** | Raw numbers never returned to buyer UI, `searchCatalogue`, `prepareBuyerCallBatch`, `authorizeBuyerCallBatch`, or `listBuyerCallBatches`. |
| Internal Dispatch Secret (`x-partbridge-internal-key`) | **PASS** (logic) / **NEEDS PROVIDER CONFIGURATION** (deploy) | Rejects browser calls (`403 PERMISSION_DENIED`). In production, both Cloud Functions & FastAPI must enforce a strong random Secret Manager value (**no default fallback**, already fail-closed when `FUNCTIONS_EMULATOR !== "true"`). |
| Webhook Replay & Signature Verification | **PARTIAL** | Replay guard (`WebhookDeduplicator`) is in-memory only; Exotel `X-Exotel-Signature` expectation needs live verification against Exotel IP allowlisting / URL HMAC token; Twilio `request.url` behind TLS proxy needs `X-Forwarded-Proto`/`PUBLIC_API_BASE_URL`. |
| Separate Recording / Transcript Consent | **PASS** | `recordingConsent` defaults `false`; `recordCallOutcome` forces `transcript: null` and `ExotelProvider` sets `Record: "false"` when not consented. |
| Call-Collected Data Isolation | **PASS** | Strictly tagged `informationSource: "phone_call_unconfirmed"`; verified 0 auto-created quotes/orders. |
| Abuse Rate Limits | **PARTIAL** | Firestore limits (`5 batches/hr` per buyer, `3 calls/hr` per supplier) are distributed (**PASS**), whereas FastAPI `_consume_agent_rate_limit` is process-local (**NEEDS PROVIDER CONFIGURATION** -> Redis/Cloud Armor). |

---

## 10. India Telecom Compliance Questions Requiring Verification
**Status:** **NEEDS PROVIDER CONFIGURATION & LEGAL REVIEW** *(Do not make unsupported legal conclusions)*

Confirmed TRAI / DoT regulatory landscape:
- Outbound AI/software calls to Indian mobile/landline numbers are treated as **A2P automated communications** under **TRAI TCCCPR (2018)**, requiring entity KYC, DLT registration, and operator A2P/CLI declaration.
- Standard 10-digit mobile numbers are **prohibited** for enterprise outbound campaigns; **140 series** applies to promotional outreach (strict NCPR/DND scrub + digital consent), while **1600** (BFSI/Gov) and **1601** (enterprise non-BFSI transactional/service calls) govern consented service/transactional outreach.
- Under India's **DPDP Act**, automated voice processing and any call recording/transcription require clear upfront notice, consent, and auditability.

**Open questions that MUST be confirmed with Exotel/Plivo & legal counsel before buying a number or enabling live dialing:**
1. Will PARTBRIDGE buyer-initiated supplier availability checks on opted-in suppliers qualify for **1601 (transactional/service CLI)** or require **140-series** under Exotel/TRAI operator rules?
2. Does Exotel perform **automatic DND/NCPR scrubbing** per call even for opted-in suppliers, and what consent artifact format does TRAI DLT require?
3. What specific **business KYC documents** (GST, COI, PAN, authorized signatory letter, A2P bot declaration) are required for Exophone & Voicebot Applet activation?
4. What exact **opening AI disclosure + recording opt-out wording** satisfies TRAI & DPDP requirements in both `en-IN` and `te-IN`?
5. Are calling hours restricted (e.g., 09:00–21:00 IST) regardless of opt-in?

---

## 11. Missing Implementation Components (To Make Real Calling Work)
1. **Exotel / Twilio Live WebSocket Media Server (`wss://.../v1/calls/stream/{call_id}`)** in `agents/partbridge_agents/api.py` (or dedicated streaming service):
   - Auth via WSS Basic Auth / signed short-lived stream token + Exotel IP allowlist.
   - Receive `start`, `media` (`raw/slin` PCM base64), `dtmf`, `clear`, `stop` JSON events; send `320`-byte-aligned base64 PCM chunks (`3.2–100 KB`) and `clear` frames on barge-in.
2. **Real-Time Speech Pipeline Adapter** (Sarvam AI `Saaras` + `Bulbul` + Gemini text OR Gemini Live API BiDi WebSocket) handling `en-IN`, `te-IN`, noise/VAD, silence timeout, and hangup cleanup.
3. **Provider-Specific `StatusCallback` Persistence & Active Hangup:**
   - Pass real `StatusCallback` URL (with per-call HMAC query token + `PUBLIC_API_BASE_URL`) and `stream_ws_url` from `CallManager` into `CallInitiationRequest`.
   - Implement active REST hangup in `ExotelProvider.cancel_call()` and `TwilioProvider.cancel_call()`.
   - Persist webhook callbacks directly to Firestore via internal backend endpoint (`recordWebhookCallOutcome`) independent of caller's expired JWT or worker memory, with Firestore-backed webhook `event_id` deduplication.
4. **Distributed Queue / State Store:** Replace process-local `_batches`/`_calls` & `asyncio.Semaphore` with Redis or Firestore-backed lease/Cloud Tasks queue + classify provider errors (retry transient `5xx`/`429` once; never retry `4xx` DND/invalid number).

---

## 12. Current Automated Test Results (Non-Destructive Run Today)
All existing non-destructive checks executed cleanly against current code without clearing Firestore/Storage/Auth emulators:
- **Python Suite** (`pytest` in `agents/`): **54 passed, 0 failed** (**PASS**)
- **Cloud Functions Suite** (`npm run test:functions`): **100 passed, 0 failed** (**PASS**)
- **Voice UI Suite** (`node --test src/utils/voiceSupport.test.ts`): **8 passed, 0 failed** (**PASS**)
- **Cloud Functions ESLint** (`npm --prefix functions run lint`): **0 errors, 0 warnings** (**PASS**)
- **TypeScript + Vite Production Build** (`npm run build`): **compiled cleanly** (**PASS**)
- **Live Stage 10 Non-Destructive Emulator Audit** (`stage10_live_calling_audit.py` in `mock_demo` mode): **8/8 passed** (**PASS**)
- **Destructive Suites** (`test:rules`, `test:storage`, `test:emulator`): **NOT TESTED** in this audit to preserve active emulator data (`testEnv.clearFirestore()`).
- **Live PSTN Calling & Audio Streaming:** **NOT TESTED**.

---

## 13. Exact Files Requiring Changes (In Future Implementation Stage 10.2)
- `agents/partbridge_agents/api.py` — Add `@app.websocket("/v1/calls/stream/{call_id}")`, fix webhook canonical URL / proxy scheme handling, persist webhook outcomes to Firestore.
- `agents/partbridge_agents/telephony/exotel_provider.py` — Implement REST call hangup in `cancel_call()`, signed `StatusCallback` query token + IP check compatibility alongside HMAC, `StatusCallbackEvents[]` params, strict 4xx vs 5xx error mapping.
- `agents/partbridge_agents/telephony/twilio_provider.py` — Implement Twilio REST call termination in `cancel_call()` and strict `<Stream url>` XML escaping.
- `agents/partbridge_agents/telephony/voice_agent.py` — Implement streaming bridge connecting PCM WebSocket frames (`MediaStreamSession`) to Sarvam AI (`Saaras`/`Bulbul`) + Gemini (or Gemini Live API) with VAD, silence timeout, barge-in, and post-call `CallQuoteExtract` persistence.
- `agents/partbridge_agents/telephony/call_manager.py` & `call_events.py` — Populate `webhook_url` & `stream_ws_url` from `PUBLIC_API_BASE_URL`, migrate active call state/dedup/concurrency locks from RAM to Firestore/Redis.
- `functions/calls/functions.js` — Add internal-secret-authenticated `recordWebhookCallOutcome` (updating `calls` by `(batchId, callId)` + `_security_webhook_events` dedup collection without needing expired buyer JWT) and lookup for active call status sync.
- `agents/tests/test_telephony.py`, `agents/tests/test_api_security.py`, `functions/calls/functions.test.js` — Add mocked WebSocket frame (`320`-byte PCM), Exotel callback/token, active REST cancel, and multi-worker persistence regression tests.

---

## 14. Recommended Implementation Sequence (When Approved)
1. **Provider & Legal Onboarding (User Action):** Complete Exotel business KYC, verify TRAI number series (`1601` vs `140`) & DLT setup, obtain Exophone + Voicebot Applet App ID + test allowlisted mobile number.
2. **Distributed State & Webhook Bridge (Code):** Update `functions/calls/functions.js` (`recordWebhookCallOutcome` + Firestore event dedup), `call_manager.py` (`PUBLIC_API_BASE_URL` callbacks/streams), and `exotel_provider.py` (REST hangup + verified webhook auth).
3. **Real-Time Audio Streaming Bridge (Code):** Build `@app.websocket("/v1/calls/stream/{call_id}")` in `api.py` + `voice_agent.py` integrated with chosen Indic audio engine (**Sarvam `Saaras` + `Bulbul` + Gemini** or **Gemini Live API**).
4. **Automated Stream & Webhook Simulation Tests:** Test simulated Exotel `start` / `media` / `clear` / `stop` WebSocket frames and `StatusCallback` replays locally with zero paid PSTN minutes.
5. **Explicitly Approved Single Controlled Test Call:** With `recordingConsent` explicitly set on one verified team test number (`en-IN` and `te-IN`), obtain explicit buyer confirmation + user charge approval, place 1 controlled test call, and verify audio quality, barge-in, extraction, and opt-out.

---

## 15. Estimated Additional Services & Costs (Publicly Listed Reference Rates)
*(All external accounts/tariffs require verification on signup; zero purchases made.)*

| Service | Purpose | Indicative Public Pricing | Official Reference |
|---|---|---|---|
| **Exotel (India PSTN + AgentStream)** | Verified Exophone, India carrier delivery, bidirectional WebSocket stream | Starter plan ~₹9,999/mo (mid-tiers ~₹10,499–₹19,999/mo) + **~₹0.80–₹1.00/min** outbound voice | [exotel.com](https://exotel.com) |
| **Plivo (Alternative Pay-As-You-Go)** | India PSTN + included WebSocket streaming | **₹0.38/min** domestic outbound voice (30s pulse), pay-as-you-go | [plivo.com](https://www.plivo.com) |
| **Sarvam AI (`Saaras` STT + `Bulbul` TTS)** | Low-latency 8kHz Indic speech recognition & voice (`te-IN` + `en-IN` code-switching) | **STT:** **₹0.49/min** · **TTS:** **₹2.00 / 1,000 characters** | [sarvam.ai](https://www.sarvam.ai) |
| **Gemini Live API (Alternative All-in-One)** | Direct PCM speech-to-speech (`8kHz`/`16kHz`) + VAD | **Audio In:** ~$3.00 / 1M tokens (~$0.005/min) · **Audio Out:** ~$12.00 / 1M tokens (~$0.018/min) | [ai.google.dev](https://ai.google.dev) |
| **Google Cloud STT V2 / TTS (Alternative)** | `telephony` 8kHz STT + Neural/WaveNet `te-IN`/`en-IN` TTS | **STT V2:** $0.016/min (~₹1.35/min) · **TTS:** ~$4–$16 / 1M chars | [cloud.google.com/speech-to-text](https://cloud.google.com/speech-to-text) |
| **Firebase Blaze / Cloud Run / Redis** | Secret Manager, production HTTPS WSS hosting, distributed call locks | Usage-based (Cloud Run + Memorystore/Redis or Firestore) | [firebase.google.com/pricing](https://firebase.google.com/pricing) |

---

*Audit complete. No provider accounts purchased, no live calls initiated, no emulator data cleared, and Stage 11 not started.*
