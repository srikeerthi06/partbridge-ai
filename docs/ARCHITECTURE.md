# Architecture (Stage 1)

```
Browser (React) --callable--> Cloud Functions (Node, Admin SDK) --> Firestore
                                  ^ only privileged path to data
Stage 2: ADK agents (Python) --authenticated calls--> the same functions
```

Design decision: **Node Cloud Functions are the only code that touches private
data.** Python ADK agents (Stage 2) will call these functions as a thin client,
so there is one security implementation, not two.

## Identity
The caller's UID comes from Firebase Auth; role and status come from the
server-side `users/{uid}` profile. Tenant ID = UID. The client never sends a
supplier ID, buyer ID, tenant or role; requests containing unexpected fields
are rejected.

## Data model (all client access denied by Firestore rules)

| Path | Visibility | Contents |
|---|---|---|
| `users/{uid}` | owner may read own profile | role, status, company |
| `tenants/{supplier}/inventory/{item}` | supplier-private | price, exact stock, grade, lead time |
| `marketplace_listings/{listing}` | PUBLIC via `searchCatalogue` only | name, part no., brand, models, coarse availability, lead time, company name, location |
| `tenants/{buyer}/quotations/{quote}` | buyer-private | supplier name, status, confirmed price after issue |
| `tenants/{supplier}/quotations/{quote}` | supplier-private | requirement, buyer company name; **no other supplier's data** |
| `tenants/{buyer}/orders/{order}` / `tenants/{supplier}/orders/{order}` | each side private | mirrored order, status, payment status |
| `tenants/{uid}/audit_logs/*` | tenant-private | backend-written events |
| `_security_rate_limits`, idempotency records | server only | |

Quotation and order data cross tenants only through these mirrored records,
written by the backend for a counterparty it resolved and validated itself.

## Flows
1. Supplier `upsertInventoryItem` -> private item + (if listed) public listing.
2. Buyer `searchCatalogue` -> listings (`informationSource: "catalogue"`).
3. Buyer `listMyEnquiries` -> only the authenticated buyer's own enquiry records.
4. Buyer `requestQuotations` -> one isolated quote pair per supplier.
5. Supplier `respondToQuotation` (human/explicit agent instruction) -> status `issued`, price taken from
   LIVE inventory, valid max 7 days, `informationSource: "supplier_confirmed"`.
6. Buyer `placeOrder` (explicit confirmation) -> transaction re-checks quote,
   integrity of both quote copies, expiry, supplier active, price, stock.
   Result: `pending_supplier_acceptance`, `paymentStatus: not_started`.
7. Supplier `respondToOrder` -> `confirmed` (stock reduced) or
   `rejected_by_supplier`. Nothing is "confirmed" before this step.

Duplicate-order protection has independent layers: idempotency key,
deterministic order ID per quotation, quote status `ordered`, and Firestore
transaction retry on contention.


## Authenticated ADK gateway (added after Stage 2A)

```
React website --Firebase ID token--> Python ADK API
   |                                  | verify token
   |                                  | call getMyAccountProfile
   |                                  v
   +--callable marketplace API<-- ADK tools (Node Cloud Functions)
                                      |
                                      v
                                   Firestore
```

The Python service selects the Buyer or Supplier agent using the profile returned by the authenticated `getMyAccountProfile` callable. Agent tools forward the caller's Firebase ID token to Node callable functions. The Node security gateway derives UID, role and tenant from Firebase Auth and the server profile. Python does not directly read or write Firestore/Storage. Supplier-only inventory search always scopes to the authenticated supplier tenant.
