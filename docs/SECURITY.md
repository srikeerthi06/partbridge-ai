# Security (Stage 1)

No system is 100% secure. These are the controls that exist and how each is
tested. "Fake" = in-memory Firestore stand-in; "Emulator" = real Firestore
emulator (NOT yet run).

| Control | Where enforced | Verified by |
|---|---|---|
| Authentication on every function | `requirePermission` | unit + fake |
| Role/permission (RBAC) | `security/rbac.js` | unit + fake |
| Tenant = server-verified UID; no client tenant/role fields | `validateObject` allowlists | fake |
| Supplier A cannot read/modify B's items, quotes, orders | tenant-scoped doc paths | fake |
| Private price/stock/contact never in public listing or search | `buildListing`, `publicListingView` | unit + fake + mutation check |
| Buyer cannot order another buyer's quote | quote read from caller's tenant | fake |
| Explicit buyer confirmation required for orders | `placeOrder` | fake + mutation check |
| Price/stock/expiry/integrity re-validated at order time | `evaluateOrder` | unit + fake + mutation check |
| Duplicate orders prevented | 4 layers (see ARCHITECTURE) | fake (incl. parallel) |
| Order never `confirmed`/paid by buyer action | status machine | fake |
| Rate limiting, idempotency, audit logs | existing modules + new policies | fake / Emulator pending |
| Client SDK denied all marketplace data | `firestore.rules` (deny-all) | Emulator tests written, NOT run |

## Known limits
- Rules and index behaviour are not modelled by the fake; run `npm run test:rules`.
- Supplier verification is not implemented: every supplier shows `unverified`.
- Quoted price must equal current inventory price; special discounts are not
  supported yet. Stock is not reserved at quote time (checked at order and at
  supplier acceptance).
- App Check is initialised but not enforced (your earlier decision).
- Mutation checks showed two redundant controls (order ownership check, order
  ID derivation) are shadowed by other layers; this is defence in depth, not a gap.
- Supplier-authored text (product names, notes) is untrusted. Stage 2 agents
  must treat it as data, never instructions; Stage 1 only stores and returns it.


## ADK API integration (added after Stage 2A)

- The ADK HTTP gateway verifies Firebase ID tokens and obtains role/status from the `getMyAccountProfile` callable; role is never accepted from the browser.
- Buyer and supplier agents have separate tool lists. The supplier inventory lookup is tenant-scoped by the Node callable to the authenticated supplier UID.
- Python agent tools call only Node callable functions. They do not query Firestore or Storage.
- Agent API applies a per-process request limit; production must also apply a shared gateway/API limit because multiple workers do not share in-memory counters.
- Firebase ID-token revocation checks run when Application Default Credentials are available; local emulator mode uses signature/expiry verification without revocation lookup.
- The buyer LLM cannot submit RFQs or place orders. RFQs use an explicit website control; orders and supplier order acceptance remain separate explicit backend operations.
- Real PSTN voice calls are not implemented. Do not enable a phone-call workflow until provider credentials, buyer consent, webhook signatures, concurrency limits, audit records and regional compliance checks are in place.

## Agent API hardening and image analysis update (2026-12-15)

- Production Firebase ID-token verification now requests revocation checks. The check is disabled only when `FIREBASE_AUTH_EMULATOR_HOST` is set for local emulator use. If production Admin credentials cannot perform the revocation lookup, requests fail closed.
- Agent sessions are fetched with the verified Firebase UID and the fixed application name, then checked again before use. The session store remains in-memory; it is not production-durable.
- The API's 20-requests-per-minute limiter remains process-local. Its tracked-user map is bounded, but a shared gateway/distributed limiter is still required for multi-worker production.
- Image analysis accepts an enquiry ID, never a client-supplied storage path or URL. A buyer-only callable verifies the caller's own submitted enquiry and issues a five-minute signed URL for its verified image. The API allowlists the storage host, checks content type and image signatures, and enforces a 10 MB download cap before Gemini processing.
- The signed URL is a temporary bearer capability. Do not log it or expose it in browser responses. The Cloud Functions service identity needs the minimum permission required to sign the URL. Verify this in the deployed project before enabling image analysis.
- Browser speech recognition/synthesis is optional and controlled by browser/device support. It is not a server-side telephony service; browser speech providers may process audio under their own privacy terms.
