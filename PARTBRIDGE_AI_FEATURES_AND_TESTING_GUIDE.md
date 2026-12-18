# PARTBRIDGE AI — Complete Features & Beginner-Friendly Testing Guide

This guide explains every working feature of **PARTBRIDGE AI** (`C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited`) in simple language, shows where each file and page lives, and gives exact steps to start the local website and test each feature safely at **₹0 cost**.

---

## Before You Start: Exact PowerShell Commands to Run Everything Locally

Open **4 separate PowerShell windows** inside `C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited` (or run `.\scripts\start-local.ps1` if your `.env` and `agents/partbridge_agents/.env` are configured). For the **₹0 local Ollama setup**, use these 4 terminals:

### Terminal 1 — Firebase Emulators (Auth, Firestore, Functions, Storage)
```powershell
cd C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited
firebase emulators:start
```
- Emulator UI: `http://127.0.0.1:4000`
- Ports: Auth `9099`, Firestore `8080`, Functions `5001`, Storage `9199`

### Terminal 2 — Ollama Local LLM (`gemma3:4b` default, `qwen2.5:1.5b` fallback)
```powershell
ollama serve
```
- Runs on `http://127.0.0.1:11434`. Never downloads extra models automatically.

### Terminal 3 — FastAPI AI Agent Backend (CORS enabled for ports 5173 & 5174)
```powershell
cd C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited\agents
$env:FIREBASE_PROJECT_ID = "partbridge-ai"
$env:FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099"
$env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080"
$env:FIREBASE_FUNCTIONS_EMULATOR = "http://127.0.0.1:5001"
$env:FIREBASE_STORAGE_EMULATOR_HOST = "127.0.0.1:9199"
$env:PARTBRIDGE_LLM_PROVIDER = "ollama"
$env:GOOGLE_API_KEY = ""
$env:GOOGLE_GENAI_USE_VERTEXAI = "0"
$env:TELEPHONY_PROVIDER = "mock_demo"
$env:PUBLIC_API_BASE_URL = "http://127.0.0.1:8081"
$env:AGENT_ALLOWED_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174"
.\.venv\Scripts\python.exe -m uvicorn partbridge_agents.api:app --host 127.0.0.1 --port 8081
```
- Health check URL: `http://127.0.0.1:8081/health`

### Terminal 4 — Vite Frontend Website
```powershell
cd C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited
npm run dev
```
- Website URL: `http://localhost:5173` (or `http://localhost:5174` if `5173` is busy). Both ports automatically proxy `/v1/*` and `/health` to FastAPI `127.0.0.1:8081` via `vite.config.ts`.

---

## Feature-by-Feature Guide & Testing Steps

### 1. Public Landing, Registration & Login
- **What it does:** Lets buyers and suppliers create role-verified accounts and sign in via Firebase Authentication.
- **How it works:** `RegisterPage.tsx` calls `requestAccountRegistration` in `functions/index.js`, storing role (`buyer` or `supplier`), default language (`mr-IN`), and supplier Nagpur shop defaults. `AuthContext.tsx` verifies profile status on every reload, and `ProtectedRoute` in `src/App.tsx` blocks unauthorized role switching.
- **Files:** `src/pages/LandingPage.tsx`, `src/pages/LoginPage.tsx`, `src/pages/RegisterPage.tsx`, `src/context/AuthContext.tsx`, `functions/index.js`.
- **Routes:** `/`, `/login`, `/register`.
- **How to test:**
  1. Open `/register`, choose **Buyer** (and in another browser profile, **Supplier**), fill fields, and submit.
  2. Sign out and sign in at `/login`.
- **Expected result:** Buyers land on `/buyer`; suppliers land on `/supplier`; visiting `/supplier` as a buyer redirects to `/buyer`.
- **Known limitation:** Running against production Firebase is disabled; local testing requires Firebase Auth + Firestore emulators.

---

### 2. Buyer Overview Dashboard & Multilingual Preferences
- **What it does:** Shows live counts of buyer enquiries, suppliers contacted, issued quotations, orders, location controls, and quick access to the Buyer AI Agent and AI Calls section.
- **How it works:** Loads tenant-scoped summaries via `listMyEnquiries` and `listTenantRecords`, stores language choice (`mr-IN` Marathi default, `te-IN` Telugu, `en-IN` English, `hi-IN` Hindi) in `LanguageContext.tsx` synced with `updateMyLanguagePreference`.
- **Files:** `src/pages/BuyerDashboard.tsx`, `src/components/Sidebar.tsx`, `src/components/TopBar.tsx`, `src/context/LanguageContext.tsx`, `src/utils/languages.ts`.
- **Route:** `/buyer`.
- **How to test:**
  1. Log in as a buyer and open `/buyer`.
  2. Switch language in the top bar between `मराठी`, `తెలుగు`, `English`, and `हिन्दी`.
  3. Reload the page and sign back in.
- **Expected result:** Selected language persists cleanly; clicking **Ask AI Agent** or **AI Calls / Test Call** navigates directly to `/buyer/agent` (or `/buyer/agent#ai-calls`).
- **Known limitation:** All UI chrome mixes English labels with localized AI agent placeholders/prompts.

---

### 3. Buyer Spare-Parts Enquiry, Secure Image Upload & AI Chatbot
- **What it does:** Lets buyers submit machine/part requirements with an optional part photo, analyze photo markings, search eligible suppliers, and chat with the Buyer AI Agent in Marathi, Telugu, English, or Hindi.
- **How it works:**
  - **Enquiry & Photo:** `BuyerAgentPage.tsx` creates an idempotent session via `createBuyerEnquiryUploadSession`, uploads JPEG/PNG/WEBP directly to Firebase Storage (`tenants/{uid}/enquiry_uploads/{enquiryId}/photo.*`), and calls `finalizeBuyerEnquiry` which verifies image bytes/dimensions with `sharp`.
  - **Chatbot:** `AgentChat.tsx` sends authenticated `/v1/chat`, `/v1/sessions`, and `/v1/speech/models` requests through Vite's same-origin proxy (with CORS also enabled on FastAPI for ports `5173` and `5174`). The FastAPI gateway verifies the Firebase ID token, selects `buyer_agent` (`agents/partbridge_agents/agent.py`) or `OllamaLocalLLMProvider` (`agents/partbridge_agents/local_llm.py`), executes `search_catalogue` / `list_my_quotations_and_orders`, and suggests pre-filling the requirement form **only after clicking "Pre-fill Requirement Form"** (never auto-submitting).
- **Files:** `src/pages/BuyerAgentPage.tsx`, `src/components/AgentChat.tsx`, `src/utils/agentApi.ts`, `agents/partbridge_agents/api.py`, `agents/partbridge_agents/agent.py`, `agents/partbridge_agents/local_llm.py`, `agents/partbridge_agents/tools.py`, `agents/partbridge_agents/sessions.py`.
- **Route:** `/buyer/agent`.
- **How to test:**
  1. Fill Machine Model (`HAAS-VF2`), Part Number (`6205-2RS`), Brand (`SKF`), Quantity (`5`), Description, and click **Submit Requirement**.
  2. Click **Search Catalogue** to view public matching suppliers (no private prices leaked before quotation).
  3. Scroll to **Buyer AI Agent** and send `"Hello"` (general chat) and then `"Need 6205-2RS for HAAS-VF2 qty 5"` (catalogue search + pre-fill bar).
- **Expected result:** Chat replies cleanly with **no CORS or Network Error**; persistent session history appears under **Sessions**; general chat does not create enquiries; clicking **Pre-fill Requirement Form** only fills form fields for review.
- **Known limitation:** `/v1/analyze-image` uses Gemini Vision (`GOOGLE_API_KEY`); when `GOOGLE_API_KEY=""` in offline `₹0` Ollama-only mode, image vision returns a clear configuration/unavailability message while the rest of Buyer Agent runs locally on Ollama `gemma3:4b`.

---

### 4. Voice Input & Part-Code Normalization (`R two five zero six` -> `R2506`)
- **What it does:** Supports microphone voice input (`Browser` Web Speech API or offline `Local AI` IndicConformer/Faster-Whisper + Piper/Kokoro TTS) with specialized industrial part-code parsing.
- **How it works:** Both `src/utils/partCodeNormalizer.ts` and `agents/partbridge_agents/speech/language_manager.py` (`normalize_spoken_part_codes`) convert spoken sequences into compact part/model codes:
  - `"R two five zero six"` -> `"R2506"`
  - `"SKF six two zero five"` -> `"SKF 6205"`
  - `"HAAS V F two"` -> `"HAAS VF2"`
  - `"O two five zero six"` -> `"O2506"` (keeps letter `O` distinct from `0`, and flags **Voice Part-Code Review** confirmation)
  - Separates quantities (`"quantity five"` -> `"quantity 5"`, `"5 pieces"` -> `"5 pieces"`) and keeps original `rawText` accessible via **"Use Raw Words"**.
- **Files:** `src/utils/partCodeNormalizer.ts`, `src/components/AgentChat.tsx`, `src/utils/voiceSupport.ts`, `agents/partbridge_agents/speech/language_manager.py`, `agents/partbridge_agents/speech/local_asr.py`.
- **Route:** `/buyer/agent` and `/supplier/agent` (inside `AgentChat`).
- **How to test:**
  1. Click the microphone icon in `AgentChat`, speak `"Need R two five zero six quantity five"`, or switch language to Marathi/Telugu/Hindi.
  2. Review the **Voice Part-Code Review** banner showing raw words vs normalized code, or click **Use Raw Words** to revert.
- **Expected result:** `R2506` and quantity `5` are detected cleanly without auto-sending the message until you press Send.
- **Known limitation:** Offline local ONNX speech requires the optional `.venv-voice` runtime & local ONNX/Piper/Kokoro weights; if omitted, Browser Web Speech API works at `₹0` in Chrome/Edge.

---

### 5. Buyer GPS Location, Free Reverse Geocoding & Nagpur Supplier Distance/Map
- **What it does:** Lets buyers share browser GPS location (or pick a Nagpur area/coordinates manually), resolves a human-readable Place/Village, Mandal/Taluk, District, State, PIN Code, and Country via free OpenStreetMap Nominatim, calculates Haversine straight-line km distance to Nagpur suppliers, filters by `5 / 10 / 25 / 50 km`, and plots pins on an interactive Leaflet/OpenStreetMap map.
- **How it works:**
  - `BuyerLocationContext.tsx` keeps exact GPS coordinates strictly in browser memory for distance math, calls `reverseGeocodeCoordinates()` (`src/utils/reverseGeocode.ts`, throttled to `<= 1 req/sec` with `© OpenStreetMap contributors` attribution and without fabricating missing PIN/mandal fields), and lets the buyer edit and explicitly click **Confirm & Save Delivery Address** (`updateMyBuyerAddress` in `functions/index.js`).
  - `NagpurMap.tsx` renders buyer + supplier markers (with mobile-safe popup padding at `390x844`) and OpenStreetMap external Directions links. Suppliers without saved coordinates show **`Location not available`**.
- **Files:** `src/utils/reverseGeocode.ts`, `src/utils/distance.ts`, `src/context/BuyerLocationContext.tsx`, `src/components/BuyerLocationBar.tsx`, `src/components/NagpurMap.tsx`, `src/pages/SettingsPage.tsx` (supplier shop location), `functions/index.js`.
- **Routes:** `/buyer`, `/buyer/agent`, `/settings` (supplier shop coordinates).
- **How to test:**
  1. As a supplier, open `/settings` and save a Nagpur shop address + coordinates.
  2. As a buyer, click **Use My Current Location** (allow GPS) or use **Manual Coordinates**.
  3. Wait for Nominatim lookup, verify/edit Place/Mandal/District/State/PIN/Country, click **Confirm & Save Delivery Address**.
  4. On `/buyer/agent`, search for parts and test `Within 5 km / 10 km / 25 km / 50 km`, supplier map popups, and **Directions** link.
- **Expected result:** Nearest suppliers appear first (`approx. straight-line km`); suppliers without coordinates show `Location not available`; confirmed address pre-fills RFQ delivery location and shares with selected suppliers only on RFQ submission.
- **Known limitation:** Nominatim requires outbound internet access from the browser to `nominatim.openstreetmap.org` and OpenStreetMap tiles; straight-line Haversine distance is approximate, not turn-by-turn road distance.

---

### 6. Buyer Quotation Requests, Comparison & Order Confirmation
- **What it does:** Lets buyers select one or more matching suppliers, explicitly confirm an RFQ, compare supplier-issued quotations side by side (sorted by lowest total price, fastest delivery, or highest offered quantity), and confirm an order idempotently.
- **How it works:** `requestQuotations` creates isolated per-supplier quote docs (`tenants/{uid}/quotations/{quoteId}`); `respondToQuotation` validates supplier live stock/price and issues a quote valid up to 7 days; `placeOrder` re-verifies ownership, quote expiry, stock, and price total on the backend before creating a pending order.
- **Files:** `src/pages/BuyerAgentPage.tsx` (RFQ modal), `src/pages/EnquiriesPage.tsx`, `src/pages/QuotationsPage.tsx`, `functions/marketplace/functions.js`, `functions/marketplace/logic.js`.
- **Routes:** `/buyer/enquiries`, `/buyer/quotations`, `/buyer/orders`.
- **How to test:**
  1. In `/buyer/agent`, check 1+ suppliers -> **Review & Request Quotes** -> check confirmation -> submit.
  2. In Supplier account (`/supplier/quotations`), issue a real quote from live inventory.
  3. Back in Buyer account (`/buyer/quotations`), compare quotes, open a quote, check explicit confirmation, and click **Confirm Order**; check `/buyer/orders`.
- **Expected result:** Order starts in `pending_supplier_acceptance` (no auto-payment or stock loss) until supplier accepts in `/supplier/orders`.

---

### 7. Buyer AI Calls & One-Number Real Test Call Panel (`Mock Call` vs `Real Test Call`)
- **What it does:** Lets buyers run **Mock AI Calls** (₹0 local simulation) or inspect/test the **One-Number Real Test Call** safeguard locked to a single allowlisted test number (`+91 ••••••5366`, masked everywhere in UI).
- **How to find it:**
  - Click **AI Calls / Test Call** in the left Sidebar (`src/components/Sidebar.tsx`), OR click the green **AI Calls / Test Call** button on `/buyer` (`BuyerDashboard.tsx`). Both jump directly to `/buyer/agent#ai-calls`.
  - In `/buyer/agent`, search for parts, check 1+ supplier listings, and click **Call All Selected (AI)** to open the authorization modal.
  - Note: **Refresh Calls** only reloads batch history and call statuses from Firebase/FastAPI — it **never dials any phone**.
- **Files:** `src/components/BuyerCallPanel.tsx`, `src/pages/BuyerAgentPage.tsx`, `src/components/Sidebar.tsx`, `src/pages/BuyerDashboard.tsx`, `functions/calls/functions.js`, `agents/partbridge_agents/telephony/*`.
- **Route:** `/buyer/agent#ai-calls` (consent toggle for suppliers is in `/settings`).
- **How to test (without placing real paid calls):**
  1. Navigate to `/buyer/agent#ai-calls`, read the inline guide cards (`Mock Call`, `Real Test Call`, `Refresh Calls`).
  2. Search catalogue, select a consented supplier, click **Call All Selected (AI)**, choose **Mock Call (Free Demo)**, check both authorization boxes, and submit.
  3. Switch toggle to **Real Test Call** and confirm: batch > 1 is blocked, only masked allowlist (`ending in 5366`) is shown, explicit **TEST CALL** checkbox is required, and launch stays disabled while live Exotel/Twilio credentials + public WSS endpoint are unconfigured.
- **Expected result:** Mock Call simulates ringing -> connected -> completed call summary & transcript (`informationSource: phone_call_unconfirmed`); Real Test Call refuses unpermitted numbers or missing provider credentials without dialling.

---

### 8. Supplier Inventory, Supplier AI Agent, Quotations & Orders
- **What it does:** Lets suppliers manage private stock/pricing (`INR`), publish safe catalogue listings (hiding private prices & stock quantities), chat with their tenant-isolated **Supplier AI Agent**, draft quotations from live stock, and accept/reject buyer orders.
- **Files:** `src/pages/SupplierDashboard.tsx`, `src/pages/SupplierAgentPage.tsx`, `src/pages/InventoryPage.tsx`, `src/pages/EnquiriesPage.tsx`, `src/pages/QuotationsPage.tsx`, `src/pages/SettingsPage.tsx`, `functions/marketplace/functions.js`, `agents/partbridge_agents/tools.py`.
- **Routes:** `/supplier`, `/supplier/agent`, `/supplier/inventory`, `/supplier/catalogue`, `/supplier/enquiries`, `/supplier/quotations`, `/supplier/orders`, `/supplier/conversations`, `/settings`.
- **How to test:**
  1. Log in as supplier, add an item in `/supplier/inventory` with stock + price and mark Listed.
  2. Ask Supplier AI Agent (`/supplier/agent`) `"माझा स्टॉक दाखवा"` or `"Check stock for 6205-2RS"`.
  3. Verify Supplier B cannot see Supplier A's stock, quotations, or orders.
- **Expected result:** Supplier Agent only sees that signed-in supplier's inventory and incoming quotes; Supplier B isolation holds across Firestore rules, Cloud Functions, and ADK sessions.
