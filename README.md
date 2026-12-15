# PARTBRIDGE AI — secure spare-parts marketplace + AI agent service

This repository combines the secure Firebase marketplace backend, React website, and authenticated Google ADK buyer/supplier agent API. It is a runnable development baseline, not a claim of production certification or 100% security. External credentials and a final local test run are still required.

## Included

- Firebase Auth, Firestore, Storage, callable Cloud Functions and tenant-scoped marketplace data.
- Buyer/supplier inventory, catalogue, RFQ, quotation and order workflows in the Node backend.
- Firebase ID-token verification and server-side role selection for separate ADK buyer/supplier agents.
- ADK tools call existing Node callable functions only; the Python service has no direct Firestore/Storage data access.
- Existing React + TypeScript + Vite interface and Firebase client integration.
- Supplier inventory management, buyer enquiry listing, buyer catalogue search, explicit RFQ submission, tenant-scoped quotation/order listing, supplier quotation responses, buyer-confirmed order requests, and supplier order acceptance/rejection are connected to Cloud Functions.
- Dashboard KPIs now load from authenticated Firebase records; local demo business state and simulated production routes have been removed.
- Public landing page contains workflow descriptions only; it no longer displays fabricated supplier listings, sample inventory metrics, simulated telemetry, or fake contact details.
- Supplier AI page now exposes the authenticated ADK chat only; local-only agent configuration controls have been removed.
- Sample notifications and the simulated agent/security playground have been removed from production navigation.
- Security architecture and agent/voice deployment notes in `docs/`.

## Prerequisites

- Node.js 24.12+ and npm.
- Python 3.12.
- Java 17+ for Firebase emulators.
- Firebase CLI.
- Google AI Studio API key (or configured Vertex AI credentials) for live Gemini responses.

## Install (Windows PowerShell)

```powershell
cd C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai
.\scripts\setup-windows.ps1
```

The setup script checks Node 24.12+, Python 3.12, Java and Firebase CLI; installs the locked npm dependencies; creates the Python virtual environment; and creates local `.env` files from safe examples. Fill the Firebase web configuration in `.env` and set `GOOGLE_API_KEY` in `agents/partbridge_agents/.env` (never paste or commit secrets).

## Run locally

Start all three local services in separate PowerShell windows:

```powershell
.\scripts\start-local.ps1
```

This starts the Firebase emulators, Vite website and authenticated ADK API in separate PowerShell windows. Keep those windows open while developing.

The ADK API verifies Firebase ID tokens and derives role from `getMyAccountProfile`; it does not trust a client-supplied role. Configure the frontend agent client with `VITE_AGENT_API_URL=http://127.0.0.1:8081` before using agent chat. Do not deploy the development server directly to the public internet.

## Verification

```powershell
npm --prefix functions run lint
npm run test:functions
npm run build
npm run test:emulator
npm run test:rules
```

The emulator tests require the Firebase emulator binaries and Java. The production Cloud Functions deployment requires Firebase Blaze billing.

## Important limitations

1. This delivery does not include a configured Gemini key, Firebase secrets, or production credentials.
2. Supplier inventory, buyer enquiries, buyer catalogue/RFQ, quotation responses, order requests, supplier order decisions and authenticated dashboard counts are connected to tenant-scoped Cloud Functions. Buyer-to-supplier automated agent orchestration is not implemented; buyers explicitly submit RFQs and suppliers respond through the quotation workflow. Conversation history is not persisted. See `docs/END_TO_END_AUDIT_REPORT.md`.
3. Real PSTN calls and full speech/voice integration are not enabled. A telephony provider, verified caller ID, signed webhooks, buyer consent workflow, and compliance review are required. See `docs/AGENTS_AND_VOICE.md`.
4. App Check is initialized in the web client but backend enforcement remains disabled pending end-to-end token forwarding for ADK callable requests. ADK API rate limiting is process-local, and ADK sessions are in-memory. Configure shared rate limiting and durable sessions before production. No software can guarantee 100% security. Review `docs/SECURITY.md`, run all tests, deploy with least-privilege IAM, and perform an independent security review before production.

## Documentation

- `docs/ARCHITECTURE.md` — marketplace data model and trust boundaries.
- `docs/SECURITY.md` — controls and known limitations.
- `docs/AGENTS_AND_VOICE.md` — agent API, local setup, and voice prerequisites.
- `docs/STAGE_1_TEST_REPORT.md` — original baseline test evidence.
- `docs/END_TO_END_AUDIT_REPORT.md` — this delivery's scope, changes, verification results, and blockers.
