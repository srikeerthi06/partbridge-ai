# PARTBRIDGE AI — PROJECT RECOVERY AUDIT

**Audit Date:** 2026-12-16  
**Workspace:** `C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited`  
**Original Baseline Repo:** `C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai` (untouched; never modified)

---

## 1. Git, Disk & Recovery Backup State

- **Git Branch & HEAD:** `master` at commit `b9884ef` (*"Secure audited baseline before agent API development"*).
- **Uncommitted Changes Preserved:** `35` tracked files modified plus Stage 9–11 modules, tests, `firebase.isolated.json`, and documentation.
- **Safe Recovery Snapshot:** `131` source/config/test/doc files copied to `.local-recovery-backup/snapshot-2026-12-16/` (gitignored).
- **Disk & Local Model Runtime:**
  - `C:\` free space: `31.83 GB / 447.35 GB` (verified prior to recovery edits; final check included in completion report).
  - Local Ollama daemon active at `http://127.0.0.1:11434` with `gemma3:4b` (`3.35 GB`, `Q4_K_M`, `completion` + `vision`) and `qwen2.5:1.5b` (`986 MB`, `Q4_K_M`).

---

## 2. Recovery of `task-2342` & Root Causes Found During Verification

1. **Original `run_e2e_workflow.py` Absence:** Recursive inspection confirmed no `run_e2e_workflow.py` existed in the repository or accessible temporary directories when resuming from the previous account's quota exhaustion.
2. **Task `task-2342` Result & Upload Flow Recovery:**
   - Re-constructed `agents/tests/run_e2e_workflow.py` (`12` comprehensive end-to-end scenarios) and executed it inside isolated Firebase Emulators (`firebase.isolated.json`).
   - **`task-2342` exited with code 1** at Scenario 2 (`createBuyerEnquiryUploadSession` returned `400 INVALID_ARGUMENT: A valid idempotency key is required`) because `functions/security/idempotency.js:validateKey` enforces `key.length >= 16` (`enq-<8 chars>` was `12` chars).
   - Once idempotency keys were fixed (`>= 16` chars), the next run (`task-2370`) reached `finalizeBuyerEnquiry` and uncovered that `functions/security/imageValidation.js:hasValidImageContent` runs strict `sharp(bytes, {failOn: "error"}).rotate().toBuffer()` decoding — validating that malformed PNG payloads are genuinely rejected while a real 4x4 RGB PNG uploaded with multipart metadata (`ownerUid`, `enquiryId`, `firebaseStorageDownloadTokens`) passes `finalizeBuyerEnquiry` and `getBuyerEnquiryImageUrl` cleanly (`task-2391`).
3. **Real Application Defects Uncovered & Fixed by Live 12-Scenario E2E:**
   - **Defect 1 — Silent Session Persistence Loss in Ollama `/v1/chat` (`agents/partbridge_agents/api.py`):** The local Ollama chat branch bypassed `FirestoreSessionService.append_event(...)` and called `_call("appendConversationEvent", {"sessionId": ..., "eventId": ..., "author": ..., "text": ..., "timestamp": ...})`, which `functions/conversations/functions.js` rejected (`400`, unsupported keys) and `_call` swallowed. **Fixed** by constructing real ADK `Event` objects and persisting via `await runner.session_service.append_event(...)`, plus adding unit regression test `test_ollama_chat_persists_valid_adk_events_to_firestore_session_service` in `agents/tests/test_multilingual_speech.py`.
   - **Defect 2 — Missing Internal Function Handler on `_call_manager` (`agents/partbridge_agents/api.py`):** `_call_manager` passed `dispatch_fn=_call_with_internal_header` without `internal_fn=_call_internal_telephony_fn`, causing `CallManager._internal_fn` to fall back to `_call_with_internal_header` (which fails whenever no user Firebase JWT is set — breaking WebSocket stream recovery via `getInternalCallContext` and webhook `recordInternalCallUpdate`). **Fixed** by explicitly wiring `internal_fn=lambda name, payload: _call_internal_telephony_fn(name, payload)` in `api.py`, plus adding regression test `test_api_call_manager_internal_fn_works_without_user_jwt` in `agents/tests/test_telephony.py`.
   - **Defect 3 — Stale Unit Assertion (`functions/security/rateLimit.test.js:30`):** `RATE_LIMIT_POLICIES.conversation_send.maxRequests` had been updated to `120` in `functions/security/rateLimit.js:18` (4 ADK persistence events per turn × 30 turns/min), while `rateLimit.test.js:30` still asserted `30`. **Fixed** by updating `rateLimit.test.js` to assert `conversation_manage: 60` and `conversation_send: 120` cleanly.

---

## 3. Component Status Summary (Post-Recovery)

| Component | Key Modules | Status | Verification Scope |
|---|---|---|---|
| **Firebase Auth, RBAC, Registration & Language Prefs** | `functions/index.js`, `functions/security/rbac.js` | `VERIFIED COMPLETE` | `functions test`, `test:emulator`, E2E Scenario 1 |
| **Firestore & Storage Security Rules + Image Validation** | `firestore.rules`, `storage.rules`, `functions/security/imageValidation.js` | `VERIFIED COMPLETE` | `test:rules`, `test:storage`, E2E Scenario 2 |
| **Marketplace Search, RFQ, Quotes & Order Stock Safety** | `functions/marketplace/functions.js`, `logic.js`, `store.js` | `VERIFIED COMPLETE` | `functions test`, `test:emulator`, E2E Scenarios 5, 7, 8, 9 |
| **Persistent ADK Sessions & Cross-Tenant Isolation** | `agents/partbridge_agents/sessions.py`, `functions/conversations/functions.js`, `api.py` | `VERIFIED COMPLETE` | `pytest`, E2E Scenarios 4, 5, 6 |
| **Local Zero-Cost LLM (`Ollama gemma3:4b`) & 4-Lang Guard** | `agents/partbridge_agents/local_llm.py`, `speech/language_manager.py` | `VERIFIED COMPLETE` | `pytest`, `voiceSupport.test.ts`, E2E Scenarios 4, 5 |
| **Local Zero-Cost Speech Worker (IndicConformer / Whisper / Piper / Kokoro)** | `agents/partbridge_agents/speech/`, `api.py` (`/v1/speech/*`) | `VERIFIED COMPLETE` (API/WAV); Browser Mic Manual | `pytest`, E2E Scenario 3 (`mr-IN`, `te-IN`, `en-IN`, `hi-IN` TTS→ASR) |
| **Call Authorization, Consent, Opt-Out, Cancel & Mock WebSocket Stream** | `functions/calls/functions.js`, `telephony/` (`call_manager.py`, `stream_handler.py`) | `VERIFIED COMPLETE` (Mock Demo & Simulated WS) | `pytest`, E2E Scenarios 10, 11, 12 |
| **Exotel & Twilio HTTP/WebSocket Adapters** | `telephony/exotel_provider.py`, `twilio_provider.py`, `stream_handler.py` | `PARTIALLY IMPLEMENTED` (Unit-tested; live PSTN unverified) | Signature/XML/cancel/stream tests pass with mocked HTTP & WS clients |
| **Gemini Vision `/v1/analyze-image` in Offline ₹0 Mode** | `agents/partbridge_agents/api.py:287-406` | `PARTIALLY IMPLEMENTED` (Offline fail-closed `503`) | Paid Gemini Vision prohibited on ₹0 budget; local Ollama `gemma3:4b` vision endpoint not wired into `/v1/analyze-image` |
| **Live PSTN Phone Calls & Physical Mic Browser Walkthrough** | PSTN Carriers, Chrome/Edge Web Audio | `BLOCKED` (₹0 Budget & Headless CLI) | Documented in `docs/MANUAL_BROWSER_VOICE_TEST_GUIDE.md` |
