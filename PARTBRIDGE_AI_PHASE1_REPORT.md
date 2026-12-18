# PARTBRIDGE AI — PHASE 1 REPORT: SUPPLIER DASHBOARD CLEANUP + ORDER WORKFLOW FOUNDATION

**Project Directory:** `C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited`
**Original Project (`partbridge-ai`):** Untouched (zero modifications).
**Real Phone Calls Initiated:** None.
**Phase 2 Started:** No (stopped at Phase 1 completion per instructions).

---

## 1. Root Cause Identified During Initial Inspection

1. **Why buyer-submitted requests/orders did not appear in Supplier Orders:**
   - Buyer part requirements submitted in `BuyerAgentPage.tsx` (`createBuyerEnquiryUploadSession` + `finalizeBuyerEnquiry`) previously wrote only to `tenants/{buyerUid}/enquiries/{enquiryId}`.
   - `QuotationsPage.tsx` (rendering both `/buyer/orders` and `/supplier/orders`) calls `listTenantRecords({ kind: 'orders' })`, which reads `tenants/{uid}/orders`.
   - Prior to Phase 1, documents in `tenants/{uid}/orders` were created only at the end of a manual quotation cycle (`placeOrder(quoteId)`), so buyer order/procurement requests never created linked supplier-assigned records, never ran discovery against matching suppliers, and lacked distinct procurement statuses (`request_submitted` -> `supplier_discovery_pending` -> `supplier_contacted` -> `supplier_responded` -> `quotation_received` -> `awaiting_approval` -> `confirmed` / `rejected` / `cancelled`).
2. **Existing OmniDimension integration (inspected only):**
   - Verified `<script id="omnidimension-web-widget" async src="https://omnidim.io/web_widget.js?secret_key=206c44c3cbd6baf248bb89dab516c972"></script>` remains intact and loaded once inside `index.html`.
   - Verified `agents/partbridge_agents/telephony/*` and `functions/calls/functions.js` contain the Stage 10 calling foundation (`mock_demo`, `exotel`, `twilio` adapters). Left untouched in Phase 1.

---

## 2. Files Inspected and Changed

### Inspected Only (Preserved)
- `index.html` — confirmed single OmniDimension web widget `<script id="omnidimension-web-widget">` inside `<body>`.
- `firestore.rules`, `firestore.rules.stage1.test.cjs` — verified client SDK access to tenant collections and `marketplace_listings` remains blocked (`allow read, write: if false`).
- `functions/calls/functions.js`, `functions/index.js`, `functions/security/gateway.js`, `functions/testing/fakeFirestore.js`, `functions/.eslintrc.js`.
- `src/pages/SettingsPage.tsx` — verified `#shop-location` (`Edit Shop Location`) remains intact under Settings.
- `src/pages/SupplierAgentPage.tsx`, `src/pages/EnquiriesPage.tsx`, `src/context/BuyerLocationContext.tsx`, `src/utils/distance.ts`, `src/types/index.ts`.

### Modified / Created in Phase 1
- **Frontend UI & Navigation**
  - `src/pages/SupplierDashboard.tsx` — removed `Supplier AI Agent` card and `Shop Location` (`Edit Shop Location`) card from Overview; confirmed `3D Workflow`, `AI Supplier Voice Calls`, and `Advisory Results` do not appear on Supplier Overview; updated `Recent orders` and `pendingOrders` to surface assigned procurement requests alongside quotation orders.
  - `src/components/Sidebar.tsx` — removed `Agent Conversations` (`/supplier/conversations`) from `supplierLinks`; kept `My AI Agent` (`/supplier/agent`) and `Settings` (`/settings`).
  - `src/App.tsx` — redirected legacy `/supplier/conversations` route cleanly to `/supplier/agent`.
  - `src/context/AuthContext.tsx` — added active supplier presence heartbeat (`updateMyPresence({ status: 'online' })` on session start + 90s interval, and best-effort `'offline'` on logout).
  - `src/utils/orderWorkflow.ts` *(new)* — status presentation (`getProcurementStatusMeta`), presence badge (`getPresenceBadgeMeta`), coarse availability formatting (`getAvailabilityLabel`), and confirmation check (`isOrderConfirmedPurchase`).
  - `src/components/BuyerOrderDiscoverySection.tsx` *(new)* — renders the `AI Supplier Discovery & Call Activity` panel inside each Buyer Order showing matching suppliers, product availability, location, Nagpur Haversine distance (`Location not available` when coordinates missing), online/offline presence, call-consent eligibility, discovery status, supplier selection for RFQ outreach, and explicit quotation approval trigger.
  - `src/pages/QuotationsPage.tsx` — added Buyer Procurement Order creation modal + Enquiry prefill support (`?new=1`), order status filter tabs, `BuyerLocationBar` on Buyer Orders, Buyer Quotation Approval confirmation modal (`approveOrderQuotation`), and Supplier Orders view displaying Buyer request ref (`buyerOrderRef`), part/model/description/qty/request date, product availability, supplier response status, quotation status + link, order status, `Confirm Availability`, `Issue Quotation`, `Decline Request`, and explicit final `Accept`/`Reject` order controls.
  - `src/pages/BuyerDashboard.tsx` & `src/pages/BuyerAgentPage.tsx` — added direct navigation shortcuts to `/buyer/orders?new=1` (`Orders & Discovery` / `Create Order & Discover Suppliers`).
  - `src/firebase/functions.ts` — added TypeScript types and `httpsCallable` wrappers for the 8 new Phase 1 backend functions.
- **Backend Cloud Functions & Security (`functions/`)**
  - `functions/marketplace/procurement.js` *(new)* — implemented server-side supplier discovery (`discoverSuppliersForRequirement`), supplier presence (`updateMyPresence`), idempotent buyer order creation (`createBuyerOrderRequest`), discovery refresh (`refreshOrderDiscovery`), explicit buyer supplier contact (`contactOrderSuppliers`), supplier availability response (`respondToSupplierOrderRequest`), direct supplier order quotation issuance (`submitQuotationForSupplierOrder`), explicit buyer quotation approval (`approveOrderQuotation`), and unconfirmed order cancellation (`cancelBuyerOrderRequest`).
  - `functions/marketplace/functions.js` — updated `safeRecord` to hide `supplierMatchMap` and `itemId` and recursively sanitize `discoverySuppliers`; synchronized `respondToQuotation` and `respondToOrder` with linked procurement orders (`parentBuyerOrderId` / `supplierOrderId` / `awaiting_approval` -> `confirmed` or `rejected`); exported all Phase 1 procurement callables.
  - `functions/marketplace/logic.js` — added `ORDER_WORKFLOW_STATUSES`, `PRESENCE_TTL_MS`, `haversineDistanceKm`, `deriveSupplierPresence`, and `deriveSupplierCallConsent`.
  - `functions/security/rbac.js`, `functions/security/rateLimit.js`, `functions/security/idempotency.js` — added `presence:update` permission for suppliers, rate-limit policies (`order_request_create`, `order_discovery_refresh`, `presence_update`), and idempotency allowlist actions (`order_request_create`, `order_approve`).
- **Automated Tests**
  - `functions/marketplace/procurement.test.js` *(new)* & `functions/package.json`.
  - `src/utils/orderWorkflow.test.ts` *(new)*.

---

## 3. Database / Schema & Security Changes

- **`users/{uid}` (supplier profiles):**
  - Optional server-managed `presenceStatus` (`"online"` | `"offline"`) and `lastSeenAtMs` updated only via authenticated supplier callable `updateMyPresence`.
  - `deriveSupplierPresence` marks suppliers `"online"` only within `PRESENCE_TTL_MS` (3 minutes); stale/offline records become `"offline"`, unrecorded suppliers become `"unknown"`. Presence is never mixed with `aiCallConsent.optedIn`.
- **`tenants/{buyerUid}/orders/{buyerOrderId}` (`recordType: "procurement_request"`):**
  - Stores `orderId`, `buyerOrderRef` (`PO-XXXXXXXX`), `enquiryId`, part/model/brand/description/quantity/deliveryAddress, `status`, `discoveryStatus`, `matchedSupplierCount`, sanitized `discoverySuppliers[]`, server-only `supplierMatchMap` (stripped by `safeRecord`), `selectedQuoteId`, `selectedSupplierOrderId`, `buyerApproved`, `paymentStatus: "not_started"`, and bounded `statusHistory[]`.
- **`tenants/{supplierUid}/orders/{supplierOrderId}` (`recordType: "supplier_order_request"`):**
  - Created deterministically (`deterministicId(buyerOrderId, supplierUid)`) exclusively for matched active suppliers with active listed matching inventory.
  - Stores `supplierOrderRef` (`SO-XXXXXXXX`), `parentBuyerOrderId`, `buyerOrderRef`, permitted `buyerCompanyName` (never buyer email/phone), part/model/brand/description/quantity/deliveryAddress, coarse `availability`, `supplierResponseStatus`, `quotationId`, `quotationStatus`, `callStatus: "not_started"`, `status`, `paymentStatus: "not_started"`, `requestDateMs`, and `statusHistory[]`.
- **Quotation & Audit Trail Linkage:**
  - Linked quotations in `tenants/{buyerUid}/quotations/{quoteId}` and `tenants/{supplierUid}/quotations/{quoteId}` store `parentBuyerOrderId`, `buyerOrderRef`, `supplierOrderId`, and `supplierOrderRef`.
  - Every creation, contact, response, quotation issuance, buyer approval, supplier confirmation/rejection, cancellation, and cross-tenant denial writes immutable audit entries under `tenants/{uid}/audit_logs`.
- **Approval & Stock Safety:**
  - Submitting a request (`createBuyerOrderRequest`), contacting suppliers (`contactOrderSuppliers`), receiving a quote (`submitQuotationForSupplierOrder`), and buyer approval (`approveOrderQuotation` -> `awaiting_approval`) do NOT start payments and do NOT deduct inventory stock.
  - Inventory stock is deducted atomically inside a Firestore transaction ONLY after BOTH explicit buyer approval (`buyerConfirmation: true`) AND explicit supplier final confirmation (`respondToOrder({ decision: "accept", supplierConfirmation: true })`).

---

## 4. Tests Executed and Exact Results

All automated checks below were executed after all code edits:

| Check | Scope / Runner | Exact Result |
| --- | --- | --- |
| Cloud Functions Unit & Integration Suite | `npm --prefix functions test` (in-memory `fakeFirestore`) | **113 passed, 0 failed, 0 skipped** (includes 6 new Phase 1 tests in `functions/marketplace/procurement.test.js`) |
| Cloud Functions ESLint | `npm --prefix functions run lint` | **Passed — 0 errors, 0 warnings** |
| Frontend Unit Tests | `node --experimental-strip-types --test src/utils/*.test.ts src/components/three/*.test.ts` | **31 passed, 0 failed, 0 skipped** (includes 3 new Phase 1 UI/status/cleanup tests in `src/utils/orderWorkflow.test.ts`) |
| TypeScript & Production Build | `npx tsc --noEmit` and `npm run build` (`tsc -b && vite build`) | **Passed** (`dist/` built in 13.13s) |
| Python Agent Test Suite | `agents\.venv\Scripts\python.exe -m pytest -q agents\tests` | **73 passed, 0 failed** (1 existing Starlette deprecation warning) |
| Built Bundle Leak Check | PowerShell `Select-String` scan on `dist\assets\*.js` for test phone / private backend tokens | **0 matches** |

---

## 5. Incomplete / Environment-Limited Items (Honest Status)

- **Live Browser & Live Firebase Emulator Verification:** Not executed inside this Windows sandbox environment (`firebase emulators:start` / rules tests require host execution outside sandbox permissions, and browser E2E against the updated UI was not run in this session).
- **Phase 2 (OmniDimension Backend Outbound Calling & Post-Call Extraction):** Deliberately **not started**, per Phase 1 stop boundary. Schema placeholders (`callStatus`, `callConsentEligible`) are ready for Phase 2.
