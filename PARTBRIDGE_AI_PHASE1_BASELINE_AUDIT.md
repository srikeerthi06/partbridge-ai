# PARTBRIDGE AI — Phase 1 Baseline Audit Report

**Audit Date:** 2026-12-19  
**Audited Repository:** `C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited`  
**Original Repository:** `C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai` (Untouched)  
**Target Event:** Junction 2027 — Advantage Vidarbha 2027 (Problem 2: The Missing Spare Part)

---

## 1. Repository & Git Baseline Status

- **Current Git History (`git log -n 5 --oneline`):**
  - `5704de8 Complete PARTBRIDGE AI audited implementation`
  - `b9884ef Secure audited baseline before agent API development`
- **Working Tree State (`git status --short` / `git diff --stat`):**
  - **33 tracked files modified** (`3,026` insertions, `216` deletions across `agents/`, `functions/`, `src/`, `firestore.rules`, `index.html`).
  - **70+ untracked files/directories** at repository root and `public/` (`apply_*.py`, `fix_*.py`, `wire_*.py`, `pack_project.py`, `code_part_1..42.txt`, `clean_code.txt`, `project_clean.zip`, `project_parts/`, `.ui-ref-backup/`, `.omnidimension-fix-backup/`, `functions/src/rfqAutoCall.ts`, `public/partbridge-ref-ui.html`, `public/partbridge-ref-ui.html.html`, `src/components/three/Reference*.tsx`, `src/services/partbridgeBackend.ts`, `src/pages/BuyerVoiceCallingPage.tsx`, `src/components/VoiceQuotationsSection.tsx`, `src/utils/voiceContextValidator.ts`).
- **Secrets Audit:**
  - `git ls-files` confirmed **no `.env`, service-account JSON, `.pem`, or `.key` files are tracked in Git**.
  - Local ignored `.env` files exist in root, `agents/partbridge_agents/.env`, and `functions/.env`.

---

## 2. Files Inspected

- **Root & Configs:** `package.json`, `firebase.json`, `firestore.rules`, `storage.rules`, `.gitignore`, `.env.example`, `README.md`
- **Frontend (`src/` & `public/`):** `src/App.tsx`, `src/firebase/firebase.ts`, `src/context/AuthContext.tsx`, `src/pages/SupplierDashboard.tsx`, `src/components/three/ReferenceFactoryFrame.tsx`, `src/components/three/referenceBridge.ts`, `src/services/partbridgeBackend.ts`, `public/partbridge-ref-ui.html`
- **Cloud Functions (`functions/`):** `functions/package.json`, `functions/index.js`, `functions/calls/functions.js`, `functions/src/rfqAutoCall.ts`
- **Python Backend (`agents/`):** `agents/requirements.txt`, `agents/partbridge_agents/api.py`, `agents/partbridge_agents/config.py`, `agents/partbridge_agents/local_llm.py`, `agents/partbridge_agents/agent.py`, `agents/partbridge_agents/tools.py`, `agents/partbridge_agents/telephony/call_manager.py`, `agents/partbridge_agents/telephony/omnidimension_provider.py`, `agents/partbridge_agents/telephony/voice_agent.py`
- **Security & Test Suites:** `firestore.rules.test.cjs`, `firestore.rules.stage1.test.cjs`, `storage.rules.test.cjs`

---

## 3. Baseline Test Execution Results

| Suite | Command | Result | Details |
|---|---|---|---|
| **TypeScript Check** | `npx tsc --noEmit` | **PASS (0 errors)** | Clean compilation across `src/`. |
| **Frontend Vite Build** | `npm run build` | **PASS** (`23.58s`) | `dist/` built cleanly; bundle chunk warning on `index-*.js` (`1,261.36 kB`). |
| **Frontend Unit Tests** | `node --experimental-strip-types --test src/utils/*.test.ts src/components/three/*.test.ts` | **PASS (46/46)** | Covers 3D helpers, part-code normalizer, distance, reverse geocoding, 4-language UI strings, voice context validator, order workflow, buyer calling modal. |
| **Cloud Functions Lint** | `npm --prefix functions run lint` | **FAIL (5 errors)** | `functions/calls/functions.js` lines `626` & `1028` (`max-len`, `quotes`). |
| **Cloud Functions Tests** | `npm --prefix functions test` | **PASS (118/118)** | Unit/mocked integration tests across marketplace, procurement, calls, conversations, security, validation, image upload validation. |
| **Python Backend Tests** | `agents\.venv\Scripts\python.exe -m pytest -q agents\tests` | **FAIL (80 passed, 2 failed)** | Failed: `test_omnidimension_buyer_session_and_voice_turn_inject_context_and_reject_suppliers` (`api.py` loads live `OMNIDIMENSION_*` env from `.env` and attempts DNS/HTTPS call to `omnidim.io`) and `test_exotel_and_twilio_requests_cancel_proxy_sig_and_webhook_persistence` (allowlist env collision from loaded `.env`). |
| **Firestore/Storage Rules Tests** | `npm run test:rules` / `test:storage` | **NOT EXECUTED** | Inspected `firestore.rules` vs `firestore.rules.test.cjs`: **static audit confirms regression** (see Section 5). |

---

## 4. Architecture & Feature Inventory (Current State)

1. **Dual Frontend Surface Conflict (`src/App.tsx`):**
   - `App.tsx` exports `<LegacyApp />` (complete React Router platform: Landing, Login, Register, Buyer Dashboard, Ask Buyer AI, Buyer Voice Calling `/buyer/calls`, Enquiries, Quotations, Orders, Supplier Dashboard, Supplier AI Agent, Inventory, Settings, Leaflet Maps, 4-language i18n) **AND** `export default function App()` which overrides the entire app with `<ReferenceFactoryFrame />` (`<iframe src="/partbridge-ref-ui.html">`).
   - Meanwhile, `public/partbridge-ref-ui.html` mixes real Firebase iframe bridge actions (`AUTH_LOGIN`, `AUTH_REGISTER`, `LOCATION_SAVED`, `RFQ_SUBMIT`, `SUPPLIER_RFQS`) with hardcoded sample/demo tabs (`Demo Buyer`, `Demo Supplier`, static `buyerQuotes`, static `supplierInventory`, static `supplierOrders`, static `toggleVoiceCall()` transcript, `"Checked 240+ Maharashtra suppliers..."`).
2. **Backend & Agents (`functions/` + `agents/`):**
   - Complete Cloud Functions marketplace (`requestAccountRegistration`, `upsertInventoryItem`, `searchCatalogue`, `submitEnquiry`, `requestQuotation`, `issueQuotation`, `placeOrder`, `decideOrder`, `authorizeBuyerCallBatch`, `recordCallOutcome`, `listBuyerVoiceQuotations`, `getBuyerCallingWorkspaceContext`, etc.).
   - Python FastAPI service (`agents/partbridge_agents/api.py`) with Firebase ID-token verification, ADK `buyer_agent` / `supplier_agent`, local Ollama (`gemma3:4b`, `qwen2.5:1.5b`) + Gemini support, OmniDimension REST adapter, and `MockDemoTelephonyProvider`.
   - `functions/src/rfqAutoCall.ts` is an untracked TypeScript file not compiled/exported by `functions/package.json` or `functions/index.js`.

---

## 5. Critical Bugs, Security Risks & Blockers Found

### A. Security & Firestore Rules Regressions
1. **Self-Registration & Privilege Escalation in `firestore.rules`:**
   - `firestore.rules` was weakened from `allow list, create, update, delete: if false;` on `users/{userId}` to `allow create, update: if request.auth != null && request.auth.uid == userId;`.
   - An authenticated user can create or update their own `users/{uid}` document to change `role` (`buyer` <-> `supplier`) or `status: "active"`. This breaks `firestore.rules.test.cjs` (`"User cannot create their own profile"`, `"User cannot change their own role"`, `"User cannot change their own account status"`).
   - Combined with `/rfqs/{rfqId}` reading `users/{uid}.role == 'supplier'`, any signed-in user could escalate themselves to `supplier` and read all buyer RFQs.
2. **App Check & Rate Limiting:**
   - `PARTBRIDGE_ENFORCE_APP_CHECK` is disabled; ADK rate limiting (`_request_times`) and ADK fallback sessions are process-local.

### B. Functional & Code Quality Issues
1. **Mock/Hardcoded Data Exposed in Default UI (`public/partbridge-ref-ui.html`):**
   - Because `App.tsx` defaults to `<ReferenceFactoryFrame />` instead of connecting `<LegacyApp />`, end users land in the single-file HTML demo iframe rather than the real Cloud Functions inventory, catalogue search, formal quotations, orders, and `/buyer/calls` OmniDimension workspace—and `Demo Buyer`/`Demo Supplier` buttons + hardcoded mock rows remain active.
2. **Cloud Functions ESLint Failure:**
   - `functions/calls/functions.js` has 5 lint errors (`lines 626, 1028`), which blocks `firebase deploy --only functions` predeploy hook (`npm --prefix "$RESOURCE_DIR" run lint`).
3. **Python Test Isolation Failures (2 tests):**
   - `test_api_security.py` and `test_telephony.py` fail when local `agents/partbridge_agents/.env` contains `OMNIDIMENSION_API_KEY`, `OMNIDIMENSION_AGENT_ID`, and `TEST_CALL_ALLOWLIST_NUMBER` because `api.py` runs `load_dotenv()` on import.
4. **Repository Clutter & Unreferenced Files:**
   - 70+ untracked `.py` patch scripts, `code_part_*.txt`, `project_clean.zip`, `public/partbridge-ref-ui.html.html`, `.ui-ref-backup/`, `.omnidimension-fix-backup/`, and `functions/src/rfqAutoCall.ts` exist in the working tree.

### C. ₹0 Free-Tier Deployment Architecture Blockers
1. **Firebase Cloud Functions (`asia-south1`, Functions v2, `sharp`):**
   - Deploying Firebase Cloud Functions requires the **Firebase Blaze (Pay-as-you-go) plan**; it is NOT supported on the **₹0 Spark free plan**.
2. **Hosted AI Inference on Render Free Tier:**
   - Local Ollama (`http://127.0.0.1:11434`) is unreachable from Render cloud containers. Free hosted inference requires either an explicit free-tier external API key (e.g., Gemini AI Studio free tier via server-side `GOOGLE_API_KEY`) or deterministic/fallback handling when no hosted LLM key is provided, plus documenting Render free-tier cold starts.
3. **Missing Production Deployment Configs:**
   - No `vercel.json` (SPA routing rewrites), no Render `render.yaml` / start script docs, and `api.py` `AGENT_ALLOWED_ORIGINS` only defaults to localhost origins unless configured in production env vars.

---

## 6. Recommended Decisions Before Phase 2

1. **Primary UI Shell (`src/App.tsx`):** Confirm whether the production submission should restore `<LegacyApp />` (keeping the 3D factory background via `RefFactory3DBackground` + full Firebase-connected React Buyer/Supplier/Call/Order routes) rather than mounting the iframe `<ReferenceFactoryFrame />`, OR retain `<ReferenceFactoryFrame />` with all mock data replaced.
2. **₹0 Hosting Backend Strategy:** Since Firebase Spark (₹0) does **not** allow deploying Firebase Cloud Functions, confirm whether you want to:
   - **(Option A — ₹0 Hosted):** Keep Auth + Firestore + Storage on Firebase Spark, host the **Vercel** React frontend + **Render** Python FastAPI backend (exposing Firebase Admin-backed REST equivalents or calling existing logic cleanly within Render), OR
   - **(Option B — Firebase Blaze / Local Demo):** Keep Firebase Cloud Functions (`functions/`) deployed only if you upgrade Firebase to Blaze (or demonstrate full stack via local emulators for video + live Vercel/Render for compatible endpoints).
3. **Untracked Patch Scripts Cleanup:** Confirm whether temporary root patch scripts (`*.py`, `code_part_*.txt`, `project_clean.zip`, `public/partbridge-ref-ui.html.html`, backup folders) should be excluded or removed from Git staging before pushing.
