# PARTBRIDGE AI - Stage 1 (secure marketplace backend)

Industrial spare-parts discovery and procurement with buyer and supplier AI
agents. **This ZIP is Stage 1 of 4.** It contains your complete existing
project plus the secure marketplace backend that the AI agents (Stage 2) will
call. See `docs/STAGE_1_TEST_REPORT.md` for exactly what was and was not tested.

## What works in Stage 1

| Capability | Cloud Function | Who |
|---|---|---|
| Add/edit/archive inventory, publish public listing | `upsertInventoryItem` | supplier |
| Search public catalogue (part no., machine model, brand, keywords) | `searchCatalogue` | buyer |
| Request quotations from up to 10 suppliers (isolated per supplier) | `requestQuotations` | buyer |
| Issue or decline a quotation (human approval) | `respondToQuotation` | supplier |
| Place an order (explicit confirmation, idempotent, validated) | `placeOrder` | buyer |
| Accept or reject an order (stock reduced only on accept) | `respondToOrder` | supplier |
| List own quotations / orders | `listTenantRecords` | both |

Not in Stage 1 (see roadmap): ADK agents (Stage 2), voice (Stage 3), new UI
pages and final ZIP (Stage 4). The existing React pages still show demo data.

## Setup on Windows 11 (PowerShell)

Prerequisites: Node.js 24 (the functions `engines` field asks for 24), Java 17+
(for the Firebase emulators), Firebase CLI (`npm install -g firebase-tools`).

```powershell
cd C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai
npm install
npm --prefix functions install
Copy-Item .env.example .env        # then fill in your Firebase web config
```

Run everything locally with the emulators (free, no cloud writes):

```powershell
firebase emulators:start           # Auth 9099, Firestore 8080, Functions 5001, Storage 9199, UI 4000
npm run dev                        # second terminal: the website
```

## Tests

```powershell
npm --prefix functions run lint
npm run test:functions    # 81 tests, no emulator needed (uses an in-memory Firestore fake)
npm run build             # TypeScript + Vite build
npm run test:emulator     # REAL Firestore emulator: idempotency, rate limit, tenant, marketplace
npm run test:rules        # REAL emulator: Firestore security rules
```

`test:emulator` and `test:rules` were **not run** when this ZIP was produced
(the emulator could not be downloaded in the build sandbox). Please run them
and tell me about any failure before we start Stage 2.

## Deployment

Cloud Functions deployment requires the Firebase Blaze (pay-as-you-go) plan;
you are on Spark. Local emulator development remains free. When ready:
`firebase deploy --only functions,firestore:rules,firestore:indexes,storage`.

## Stage 2A - Google ADK setup

The Python ADK project lives in `agents/` (Python 3.12, `google-adk==2.13.0`).
It only loads and runs a minimal tool-less agent; Buyer/Supplier workflows come
later. Quick start:

```powershell
py -3.12 -m venv agents\.venv
agents\.venv\Scripts\Activate.ps1
pip install -r agents/requirements.txt
Copy-Item agents\partbridge_agents\.env.example agents\partbridge_agents\.env   # add your key
cd agents; python -m partbridge_agents.check_setup
```

Full guide: `docs/STAGE_2A_ADK_SETUP.md`.

## Documents

- `docs/ARCHITECTURE.md` - data model and flows
- `docs/SECURITY.md` - controls, what is enforced where, known limits
- `docs/STAGE_1_TEST_REPORT.md` - results, mutation checks, untested items
- `docs/STAGE_2A_ADK_SETUP.md` - ADK setup and security rules
- `docs/STAGE_2A_COMPLETION_REPORT.md` - Stage 2A results

## Roadmap

1. **Stage 1 (this ZIP)** secure backend. 2. Buyer + Supplier ADK agents.
3. Open-source voice (English + Marathi). 4. Frontend pages, deployment guide,
`PARTBRIDGE_AI_Final_Complete.zip`.

Files intentionally left out of this ZIP: `node_modules`, `dist`, `.env`,
`.venv`, debug logs, `*.bak` backups and the one-off `make-photo-optional.cjs`
patch script (the change it made is already in your code).
