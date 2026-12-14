# Delivery verification status

This report records checks actually performed in the packaging environment. It does not claim a successful production deployment or an end-to-end live Firebase/Gemini run.

## Completed static checks

- All JavaScript files under `functions/` passed `node --check`.
- All Python source files under `agents/` and `agents/tests/` passed Python syntax/AST compilation.
- Source review confirmed the ADK tools call the Node callable API and do not import Firestore or Storage clients.
- The ADK API derives role from the authenticated caller's `getMyAccountProfile` callable response.
- Supplier inventory listing and search use the authenticated supplier's tenant collection on the Node backend.
- No real API keys, Firebase service-account JSON files, or `.env` files are included in this delivery.

## Checks not completed here

- `npm run build` could not be completed because this packaging environment runs Node 22.16.0, while the resolved Firebase SDK packages require Node 24.12.0 or newer; dependency installation did not complete within the environment time limit.
- The Node unit tests, Firestore emulator tests, and Firestore rules tests were not run because project dependencies and emulator binaries were not available in this environment.
- Python ADK tests were not executed because the Python runtime/dependencies available in this packaging environment do not match the project's Python 3.12 pinned setup and ADK dependencies were not installed here.
- No live Gemini call, Firebase deployment, telephony call, or cross-account penetration test was performed.

## Required verification on the developer machine

Use Node 24.16+, Python 3.12, Java 17+, install dependencies using `README.md`, then run:

```powershell
npm ci
npm --prefix functions ci
npm --prefix functions run lint
npm run test:functions
npm run build
npm run test:emulator
npm run test:rules
```

Then install `agents/requirements.txt` in a Python 3.12 virtual environment and run `pytest agents/tests -q`. Configure Firebase emulator credentials and a Gemini API key before trying authenticated agent conversations.

## Known incomplete production items

- Several legacy dashboard, enquiry, quotation and order display pages still contain demo-state content; the secure backend workflows exist, but those pages are not all fully wired to live backend reads/actions.
- Supplier inventory management, buyer catalogue search/RFQ submission, and authenticated Buyer/Supplier agent chat have been connected to the backend in this delivery.
- Browser chat is implemented; real supplier PSTN calls and full speech/voice integration are not implemented. A telephony provider and consent/compliance implementation are still required.
- App Check is initialized in the web client but is not enforced by the backend yet. Apply production App Check enforcement only after testing the complete client and emulator flows.
