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
3. Buyer `requestQuotations` -> one isolated quote pair per supplier.
4. Supplier `respondToQuotation` (human) -> status `issued`, price taken from
   LIVE inventory, valid max 7 days, `informationSource: "supplier_confirmed"`.
5. Buyer `placeOrder` (explicit confirmation) -> transaction re-checks quote,
   integrity of both quote copies, expiry, supplier active, price, stock.
   Result: `pending_supplier_acceptance`, `paymentStatus: not_started`.
6. Supplier `respondToOrder` -> `confirmed` (stock reduced) or
   `rejected_by_supplier`. Nothing is "confirmed" before this step.

Duplicate-order protection has independent layers: idempotency key,
deterministic order ID per quotation, quote status `ordered`, and Firestore
transaction retry on contention.
