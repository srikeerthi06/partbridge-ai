# Buyer/Supplier Agents and Voice Integration

## Agent service (implemented)

The Python service exposes `POST /v1/chat`, `POST /v1/analyze-image` and `GET /health`. It verifies Firebase ID tokens, then calls `getMyAccountProfile` to obtain the server-owned role. The role is never accepted from the browser. Buyer and supplier agents have separate tool sets. Agent tools and image access go through Firebase callable functions; Python does not query Firestore or Storage directly. Node remains the only privileged marketplace data path.

Image analysis is buyer-only. The buyer must first submit an enquiry with a verified image. The Node callable `getBuyerEnquiryImageUrl` checks ownership and returns a five-minute signed URL for that exact image. The API validates the URL host, MIME type, file signature and 10 MB limit before sending the image bytes to Gemini. The result is advisory: it cannot establish exact compatibility, stock or supplier confirmation. The Cloud Functions runtime service account must be able to sign storage URLs (`iam.serviceAccounts.signBlob`); configure that permission using least privilege if the runtime cannot generate signed URLs.

Run locally (Python 3.12):

```powershell
py -3.12 -m venv agents\.venv
agents\.venv\Scripts\Activate.ps1
pip install -r agents/requirements.txt
Copy-Item agents\partbridge_agents\.env.example agents\partbridge_agents\.env
# Edit the .env and set GOOGLE_API_KEY.
$env:FIREBASE_FUNCTIONS_EMULATOR = "http://127.0.0.1:5001"
$env:FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099"
uvicorn partbridge_agents.api:app --app-dir agents --host 127.0.0.1 --port 8081
```

Start Firebase emulators and Vite in separate terminals. The authenticated browser must send its current Firebase ID token to the agent API. Do not expose the API publicly without HTTPS, rate limiting, origin restrictions, and infrastructure-level abuse protection. For production, deploy behind an HTTPS gateway and set `AGENT_ALLOWED_ORIGINS` to the exact production origin.

## Supported agent actions

- Buyer: catalogue search and own quote/order listing. RFQs are submitted only through the website’s explicit supplier-selection control, not by the LLM agent.
- Buyer image analysis: analyze the buyer's own submitted and verified enquiry photo through the separate `/v1/analyze-image` endpoint.
- Supplier: search own exact inventory/price/stock, list own quote/order records, explicitly requested quote issue/decline.
- The backend remains responsible for tenant ownership, RBAC, price/stock validation, idempotency, and audit events.
- The agent cannot place orders, accept orders, or initiate phone calls. Those actions require explicit UI confirmation and backend workflows.

## Browser voice and phone calls

The chat component now offers optional browser speech recognition for voice input and browser speech synthesis for reading the latest AI response. This is a device/browser capability, not a server-side voice service. Support, language accuracy and voice quality vary by browser and operating system. The app does not upload or persist microphone recordings; browser speech services may process audio according to the browser provider's own privacy terms. Text chat remains available as a fallback.

The current codebase does not contain a telephony provider integration. Real supplier phone calls cannot be marked operational without a provider account, verified caller ID, webhook URL, credentials, buyer consent handling, and country-specific compliance checks. No fake call button or simulated successful call is included. Browser speech playback/transcription is not equivalent to PSTN supplier calls.

Before enabling calls, implement a provider adapter (for example Twilio Voice) with server-side secrets, buyer consent recorded per enquiry, supplier contact disclosure controls, concurrency limits, signed webhook verification, call status callbacks, retention policy, and a kill switch. Never place provider credentials in React or commit them.
