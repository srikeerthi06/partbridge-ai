# PARTBRIDGE AI — Manual Browser & Voice Testing Guide (Zero-Cost Local Stack)

**Cost Mode:** ₹0 Local Offline Stack (`PARTBRIDGE_LLM_PROVIDER=ollama`, `GOOGLE_API_KEY=""`, `TELEPHONY_PROVIDER=mock_demo`, Firebase Emulators)  
**Verified Automated API & Headless Speech Status:** Verified end-to-end (`12/12` E2E scenarios + `69` Python tests), including local ONNX TTS → ASR round-trips (`mr-IN`, `te-IN`, `en-IN`, `hi-IN`), Ollama (`gemma3:4b`) buyer/supplier agents, and authenticated `mock_demo` WebSocket audio streaming.  
**Live Browser Hardware Status:** **Requires Manual Browser Verification** (physical microphone, browser Web Audio recording, and speaker playback have not been exercised via an automated live browser in this session).

---

## 1. Exact PowerShell Startup Commands (4 Terminals)

Open 4 PowerShell terminals in `C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited`:

### Terminal 1 — Local Ollama Daemon (`gemma3:4b`)
```powershell
& "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe" serve
```
*(Verify in another shell: `Invoke-WebRequest http://127.0.0.1:11434/api/tags -UseBasicParsing` includes `gemma3:4b`.)*

### Terminal 2 — Firebase Local Emulators (Auth, Firestore, Functions, Storage)
```powershell
cd C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited
firebase emulators:start --project partbridge-ai --only auth,firestore,functions,storage
```
*(Default ports used by `src/firebase/firebase.ts` in Vite dev mode: Auth `9099`, Firestore `8080`, Functions `5001`, Storage `9199`.)*

### Terminal 3 — Python FastAPI Agent & Local Voice API (`127.0.0.1:8081`)
```powershell
cd C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited
$env:PYTHONPATH = "$PWD\agents"
$env:FIREBASE_PROJECT_ID = "partbridge-ai"
$env:FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099"
$env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080"
$env:FIREBASE_FUNCTIONS_EMULATOR = "http://127.0.0.1:5001"
$env:FIREBASE_STORAGE_EMULATOR_HOST = "127.0.0.1:9199"
$env:PARTBRIDGE_LLM_PROVIDER = "ollama"
$env:OLLAMA_BASE_URL = "http://127.0.0.1:11434"
$env:OLLAMA_MODEL = "gemma3:4b"
$env:GOOGLE_API_KEY = ""
$env:GOOGLE_GENAI_USE_VERTEXAI = "0"
$env:TELEPHONY_PROVIDER = "mock_demo"
$env:PARTBRIDGE_TELEPHONY_INTERNAL_KEY = "local-emulator-telephony-bridge-key"
$env:PARTBRIDGE_DEMO_WEBHOOK_SECRET = "demo-webhook-secret"
$env:PUBLIC_API_BASE_URL = "http://127.0.0.1:8081"
agents\.venv\Scripts\python.exe -m uvicorn partbridge_agents.api:app --app-dir agents --host 127.0.0.1 --port 8081
```

### Terminal 4 — React / Vite Dev Server (`http://127.0.0.1:5173`)
```powershell
cd C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited
npm run dev -- --host 127.0.0.1 --port 5173
```

---

## 2. Step-by-Step Browser Walkthrough

### A. Registration, Default Marathi (`mr-IN`) & Language Persistence
1. Open `http://127.0.0.1:5173/register` in Chrome or Edge.
2. Register a **Supplier** account (Supplier A) with valid E.164 phone (e.g., `+919876543210`).
3. Confirm the default language badge shows **मराठी (`mr-IN`)**.
4. Open **Settings** (`/supplier/settings` or `/settings`):
   - Opt in to **AI voice calls** (`Policy 2026-stage10-v1`), enter/verify phone `+919876543210`, set preferred AI call language to `mr-IN`, and click **Save Opt-In Consent**.
   - Switch UI language to `తెలుగు` (`te-IN`), refresh the page, and confirm the saved language persists; switch back to `मराठी` (`mr-IN`).
5. Open **Inventory** (`/supplier/inventory`):
   - Add an active listed part: e.g. `Deep Groove Ball Bearing 6205-2RS`, brand `SKF`, part number `6205-2RS`, compatible models `HAAS-VF2`, qty `20`, unit price `480` INR.
6. Register or sign in as a **Buyer** account (Buyer A) in an Incognito window (`http://127.0.0.1:5173/register`).

### B. Buyer Discovery, Photo Upload & Quotations
1. Open **Buyer AI Agent** (`/buyer/agent`):
   - Confirm `मराठी · mr-IN` is selected by default and both **Local AI** and **Browser** voice engine toggles appear.
   - Enter machine model `HAAS-VF2`, part number `6205-2RS`, brand `SKF`, quantity `6`, and optionally attach a valid `.png`/`.jpg`/`.webp` image to verify Firebase Storage upload + preview + removal/replacement. *(Note: `/v1/analyze-image` intentionally returns `503` in strict ₹0 `GOOGLE_API_KEY=""` mode.)*
   - Ask in Marathi: *"मला HAAS-VF2 मशीनसाठी SKF 6205-2RS बेअरिंग 6 नग हवे आहेत."*
   - Confirm matching supplier listings appear with **no private unitPrice or exact stock numbers leaked**.
2. Select Supplier A and **explicitly check confirmation** to submit a quotation request (`requestQuotations`).
3. Switch to Supplier A window → **Quotations** (`/quotations`):
   - Inspect the incoming request, enter offered qty `6`, unit price `480`, delivery charge `120`, valid-until date (within 7 days), check explicit supplier confirmation, and submit (`respondToQuotation`).
4. Switch back to Buyer A → **Quotations**:
   - Compare quotations (sort by lowest total price, fastest delivery, highest offered qty).
   - Open Supplier A's issued quote (total ₹3,000), confirm delivery address + checkbox, and place order (`placeOrder`).
5. Switch to Supplier A → **Orders** tab and explicitly accept the order (`respondToOrder`); confirm Buyer A sees status `confirmed` and Supplier A inventory stock decremented from `20` to `14`.

### C. Buyer-Authorized Simulated Calls, Consent & Cancellation
1. In Buyer A's **Buyer AI Agent** / Call Panel (`BuyerCallPanel`):
   - Select Supplier A's listing and click to prepare calls (`prepareBuyerCallBatch`).
   - Confirm the phone number is masked (`+91 ••••••3210` — never raw phone digits) and `Mock Demo` mode (`₹0/min`) is clearly indicated.
   - Check BOTH explicit authorization & disclosure checkboxes and start calls (`/v1/calls/start`).
   - Optionally start a second batch and test **Cancel Pending Calls** (`/v1/calls/batches/{batchId}/cancel`).
2. In Supplier A Settings, uncheck **Opt in** and save withdrawal; confirm Buyer A's call preparation now marks Supplier A ineligible.

### D. Physical Microphone, Barge-In & 4-Language Voice Checks
1. On `/buyer/agent` and `/supplier/agent`, select **Local AI**:
   - Click the **Microphone** button, grant browser mic permission (also test denying permission once and verify clean UI error).
   - Speak **Marathi** (`mr-IN`), **Telugu** (`te-IN`), **Hindi** (`hi-IN`), and **English** (`en-IN`) industrial phrases (including `HAAS-VF2`, `6205-2RS`, `7008C-2RZ-HQ1`).
   - Stop recording and verify the draft populates **without auto-sending**.
   - Send message, enable **Voice On** (or click speaker icon), verify natural WAV audio plays from `127.0.0.1:8081/v1/speech/tts`, and verify clicking **Stop** or clicking **Mic** immediately cancels active audio playback.
2. Confirm in **Browser DevTools → Network** that all `/v1/chat`, `/v1/speech/asr`, `/v1/speech/tts`, and `/v1/calls/*` requests stay on `127.0.0.1:8081` with zero external paid API calls.
