# PARTBRIDGE AI source patch report

This report describes changes made against the uploaded `PARTBRIDGE_AI_LATEST_SOURCE.zip` baseline. It is not a production security certification.

## Changes made

### Authentication and workspace identity
- Login now signs in with Firebase Authentication and relies on `AuthContext` as the single frontend profile loader. The duplicate profile read in `LoginPage` was removed.
- Dashboard layout, navbar, top bar, settings, buyer dashboard, supplier dashboard and inventory identity display use the verified `AuthContext` profile instead of demo `AppContext.user`.
- Removed demo login/register/logout/role-switch methods from `AppContext` and removed the buyer/supplier role switcher from the authenticated sidebar.
- Removed the non-functional Security Logs sidebar entry. `/security` remains unavailable because the project has no administrator role or real admin security console.
- Registration UI now matches the current backend policy: registration creates an active account. Supplier profiles still remain unverified in catalogue metadata; there is no supplier-verification/admin approval workflow.

### Live marketplace records
- Added `listMyEnquiries`, a buyer-only callable that reads only `tenants/{authenticatedUid}/enquiries`, validates the limit and applies the existing record-list rate limit.
- Added a typed frontend wrapper and a test covering buyer tenant isolation, supplier denial, anonymous denial and invalid limits.
- Buyer dashboard counts now load buyer enquiries, issued quotations, supplier RFQ counterparts and orders from Cloud Functions.
- Supplier dashboard counts and recent inventory/RFQ/order panels now load supplier-tenant inventory, quotations and orders from Cloud Functions.
- Buyer Enquiries and Supplier Incoming RFQs now display tenant-scoped backend records. Supplier directory preview and conversation/activity history remain explicitly marked demo/not persisted.
- Quotations and Orders UI now uses `listTenantRecords`, `respondToQuotation`, `placeOrder` and `respondToOrder`. Supplier offers use backend inventory price/stock; buyer order placement requires explicit confirmation; supplier acceptance/rejection is a separate action.
- Inventory editing now exposes the actual lead-time and supported currency fields, preserves those values during edits/stock updates, and excludes archived inventory from the active list.

### Setup and dependency consistency
- Added Windows setup and local-start scripts.
- Pinned Python direct dependencies to the versions in the supplied lock snapshot and fixed the test's exact-pin expectation.
- Updated README and architecture/delivery notes to distinguish live backend operations from remaining demo-only areas.

## Existing security controls preserved
- Firestore rules still allow a user to read only their own `users/{uid}` profile and deny direct client access to marketplace data.
- Backend identity continues to derive from Firebase Auth UID and server-side profile role/status.
- Tenant ID remains UID (single-user tenant model).
- Supplier inventory and commercial records remain accessed through tenant-scoped Cloud Functions.
- Supplier public catalogue listing still excludes exact price and stock.
- Buyer must explicitly confirm order placement; supplier must separately accept an order.

## Remaining limitations / required external setup
- Gemini requires the user's own Google AI Studio key or Vertex AI configuration in the local agent `.env`. Do not send the key in chat or commit it.
- Firebase web app configuration must be filled in local `.env`; Firebase emulators are used by the supplied local script.
- Production Cloud Functions deployment requires Firebase Blaze billing and configured IAM.
- App Check is initialized in the web app but backend enforcement is still disabled. It must be implemented end-to-end (including the ADK-to-callable path) before enforcement is switched on.
- Supplier verification and administrator approval are not implemented. Current registration policy remains immediate activation; supplier catalogue records are labelled unverified.
- Image upload and server-side validation exist, but Gemini image recognition/analysis is not implemented.
- ADK chat is authenticated and role-scoped. Automatic buyer-agent-to-supplier-agent orchestration is not implemented; buyers search catalogue and explicitly submit RFQs, while suppliers respond to their own RFQs.
- Voice transcription/speech playback and PSTN phone calls are not implemented. A telephony provider, caller ID, consent, signed webhooks, audit workflow and country-specific compliance are required.
- Agent sessions use in-memory ADK session storage and are lost when the API process restarts. The Python API rate limit is per process; production needs shared gateway rate limiting.
- Supplier directory preview, agent playground security scenarios, supplier persona settings, sample notifications and some conversation/activity history remain local demo features.

## Verification performed in this packaging environment
- ZIP archive integrity: passed.
- `node --check` over Functions JavaScript: passed.
- TypeScript/TSX syntax transpilation over 40 source files: passed with zero syntax diagnostics. This is not a full TypeScript type check.
- Python AST parsing over 7 Python source/test files: passed.
- Direct Python runtime requirements: all 7 entries are exact pins.
- Full `npm ci` could not complete in this environment. The available runtime is Node 22.16.0, while the project's resolved Firebase SDK packages require Node 24.12.0 or newer. The attempted install timed out, leaving incomplete dependencies.
- Full frontend build and Functions test suite therefore could not be verified here. An attempted Functions test run was blocked by the incomplete install (`firebase-functions/v2/https` unavailable).
- Python ADK tests could not be completed here because this environment uses Python 3.13 and does not have `google-adk` installed; the project pins Python 3.12 and `google-adk==2.13.0`.
- Firebase emulator/rules tests, live Gemini calls, production deploy and cross-account penetration tests were not performed here.

## Required local verification

On Windows with Node 24.16+, Python 3.12, Java 17+ and Firebase CLI installed:

```powershell
.\scripts\setup-windows.ps1
npm --prefix functions run lint
npm run test:functions
npm run build
npm run test:emulator
npm run test:rules
.\agents\.venv\Scripts\python.exe -m pytest agents\tests -q
.\scripts\start-local.ps1
```

Configure local `.env` files first. Test at least two buyer accounts and two supplier accounts, and verify that neither supplier can access the other's private records.
