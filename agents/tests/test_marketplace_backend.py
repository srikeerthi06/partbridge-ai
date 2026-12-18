"""Offline unit & FastAPI HTTP tests for the Firebase-Admin Python marketplace backend."""
from __future__ import annotations

import copy
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

AGENTS_DIR = Path(__file__).resolve().parents[1]
if str(AGENTS_DIR) not in sys.path:
    sys.path.insert(0, str(AGENTS_DIR))


class _FakeSnapshot:
    def __init__(self, doc_id: str, ref: _FakeDocRef, data: dict | None) -> None:
        self.id = doc_id
        self.reference = ref
        self._data = copy.deepcopy(data) if data is not None else None

    @property
    def exists(self) -> bool:
        return self._data is not None

    def to_dict(self) -> dict | None:
        return copy.deepcopy(self._data) if self._data is not None else None


class _FakeQuery:
    def __init__(self, store: dict[str, dict], prefix: str, filters: list | None = None, limit_n: int | None = None) -> None:
        self._store = store
        self._prefix = prefix
        self._filters = filters or []
        self._limit_n = limit_n

    def where(self, field: str | None = None, op: str | None = None, value=None, *, filter=None):
        if filter is not None:
            field = filter.field_path
            op = filter.op_string
            value = filter.value
        return _FakeQuery(self._store, self._prefix, [*self._filters, (field, op, value)], self._limit_n)

    def limit(self, n: int):
        return _FakeQuery(self._store, self._prefix, self._filters, n)

    def stream(self):
        out = []
        prefix_slash = self._prefix + "/"
        depth = self._prefix.count("/") + 1
        for path, doc in list(self._store.items()):
            if not path.startswith(prefix_slash) or path.count("/") != depth:
                continue
            matched = True
            for field, op, value in self._filters:
                val = doc.get(field)
                if op == "==":
                    matched = val == value
                elif op == "array_contains":
                    matched = isinstance(val, list) and value in val
                elif op == "array_contains_any":
                    matched = isinstance(val, list) and any(v in val for v in (value or []))
                else:
                    matched = False
                if not matched:
                    break
            if matched:
                doc_id = path.rsplit("/", 1)[-1]
                out.append(_FakeSnapshot(doc_id, _FakeDocRef(self._store, path), doc))
                if self._limit_n is not None and len(out) >= self._limit_n:
                    break
        return out


class _FakeCollection:
    def __init__(self, store: dict[str, dict], path: str) -> None:
        self._store = store
        self._path = path

    def document(self, doc_id: str) -> _FakeDocRef:
        return _FakeDocRef(self._store, f"{self._path}/{doc_id}")

    def where(self, *args, **kwargs):
        return _FakeQuery(self._store, self._path).where(*args, **kwargs)

    def limit(self, n: int):
        return _FakeQuery(self._store, self._path).limit(n)

    def stream(self):
        return _FakeQuery(self._store, self._path).stream()


class _FakeDocRef:
    def __init__(self, store: dict[str, dict], path: str) -> None:
        self._store = store
        self._path = path
        self.id = path.rsplit("/", 1)[-1]

    def collection(self, name: str) -> _FakeCollection:
        return _FakeCollection(self._store, f"{self._path}/{name}")

    def get(self, transaction=None) -> _FakeSnapshot:
        return _FakeSnapshot(self.id, self, self._store.get(self._path))

    def set(self, data: dict, merge: bool = False) -> None:
        clean = _materialize(data)
        if merge and self._path in self._store:
            merged = dict(self._store[self._path])
            merged.update(clean)
            self._store[self._path] = merged
        else:
            self._store[self._path] = clean

    def create(self, data: dict) -> None:
        if self._path in self._store:
            raise ValueError(f"Already exists: {self._path}")
        self._store[self._path] = _materialize(data)

    def update(self, patch: dict) -> None:
        if self._path not in self._store:
            raise KeyError(f"Missing doc: {self._path}")
        cur = dict(self._store[self._path])
        cur.update(_materialize(patch))
        self._store[self._path] = cur

    def delete(self) -> None:
        self._store.pop(self._path, None)


class _FakeBatch:
    def __init__(self) -> None:
        self._ops: list = []

    def delete(self, ref: _FakeDocRef) -> None:
        self._ops.append(ref.delete)

    def commit(self) -> None:
        for fn in self._ops:
            fn()


class _FakeTx:
    def get(self, ref: _FakeDocRef) -> _FakeSnapshot:
        return ref.get()

    def set(self, ref: _FakeDocRef, data: dict, merge: bool = False) -> None:
        ref.set(data, merge=merge)

    def create(self, ref: _FakeDocRef, data: dict) -> None:
        ref.create(data)

    def update(self, ref: _FakeDocRef, patch: dict) -> None:
        ref.update(patch)

    def delete(self, ref: _FakeDocRef) -> None:
        ref.delete()


class _FakeFirestoreDB:
    def __init__(self) -> None:
        self.store: dict[str, dict] = {}

    def collection(self, name: str) -> _FakeCollection:
        return _FakeCollection(self.store, name)

    def transaction(self) -> _FakeTx:
        return _FakeTx()

    def batch(self) -> _FakeBatch:
        return _FakeBatch()


def _materialize(obj):
    if obj is _SENTINEL:
        return int(time.time() * 1000)
    if isinstance(obj, dict):
        return {k: _materialize(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_materialize(v) for v in obj]
    return copy.deepcopy(obj)


_SENTINEL = object()


@pytest.fixture
def fake_db(monkeypatch):
    from partbridge_agents.marketplace import core

    db = _FakeFirestoreDB()
    monkeypatch.setattr(core, "get_db", lambda: db)
    monkeypatch.setattr(core, "server_timestamp", lambda: _SENTINEL)
    monkeypatch.setattr(core, "transactional", lambda fn: fn)
    return db


def test_python_marketplace_full_buyer_supplier_flow_and_isolation(fake_db):
    from partbridge_agents.marketplace import MarketplaceError, execute_rpc

    # 1. Register buyer + two suppliers
    assert execute_rpc(
        "requestAccountRegistration",
        {
            "role": "buyer",
            "name": "Asha Buyer",
            "companyName": "Vidarbha CNC Works",
            "phone": "+919800001111",
            "industry": "Precision Machining",
            "location": "Hingna MIDC, Nagpur",
            "preferredLanguage": "en-IN",
        },
        caller_uid="buyer-1",
        caller_email="buyer1@example.com",
        email_verified=True,
    )["status"] == "active"

    for sup_uid, company, lat, lng, price in (
        ("sup-1", "Nagpur Bearings Hub", 21.1458, 79.0882, 450.0),
        ("sup-2", "Hingna Industrial Spares", 21.095, 78.985, 490.0),
    ):
        execute_rpc(
            "requestAccountRegistration",
            {
                "role": "supplier",
                "name": f"Owner {sup_uid}",
                "companyName": company,
                "phone": "+919822223333" if sup_uid == "sup-1" else "+919822224444",
                "industry": "Industrial Bearings",
                "location": f"{company}, Nagpur",
                "shopAddress": f"Plot 12, {company}",
                "city": "Nagpur",
                "state": "Maharashtra",
                "latitude": lat,
                "longitude": lng,
                "productCategories": ["Bearings"],
                "preferredLanguage": "mr-IN",
            },
            caller_uid=sup_uid,
            caller_email=f"{sup_uid}@example.com",
            email_verified=True,
        )
        execute_rpc(
            "upsertInventoryItem",
            {
                "idempotencyKey": f"inv-{sup_uid}-6205-2rs-0001",
                "productName": "SKF 6205 Deep Groove Bearing",
                "partNumber": "6205-2RS",
                "brand": "SKF",
                "compatibleModels": ["HAAS-VF2"],
                "specifications": "25x52x15mm sealed bearing",
                "category": "Bearings",
                "quantity": 10,
                "unitPrice": price,
                "currency": "INR",
                "grade": "oem",
                "leadTimeDays": 1,
                "listed": True,
                "status": "active",
            },
            caller_uid=sup_uid,
        )

    # Supplier B cannot access or mutate Supplier A's private inventory or search Catalogue as supplier
    inv_s1 = execute_rpc("listSupplierInventory", {}, caller_uid="sup-1")["records"]
    inv_s2 = execute_rpc("listSupplierInventory", {}, caller_uid="sup-2")["records"]
    assert len(inv_s1) == 1 and len(inv_s2) == 1
    assert inv_s1[0]["id"] != inv_s2[0]["id"]
    with pytest.raises(MarketplaceError) as exc_upd:
        execute_rpc(
            "upsertInventoryItem",
            {
                "itemId": inv_s1[0]["id"],
                "productName": "Tampered",
                "partNumber": "6205-2RS",
                "brand": "SKF",
                "quantity": 99,
                "unitPrice": 1.0,
            },
            caller_uid="sup-2",
        )
    assert exc_upd.value.code == "not-found"

    # 2. Buyer creates procurement order request near sup-1 -> sorted nearest first & public prices hidden
    created = execute_rpc(
        "createBuyerOrderRequest",
        {
            "idempotencyKey": "order-req-6205-nagpur-01",
            "productName": "SKF 6205 Bearing",
            "partNumber": "6205-2RS",
            "modelNumber": "HAAS-VF2",
            "brand": "SKF",
            "description": "Need 2 bearings urgently for CNC spindle",
            "quantity": 2,
            "deliveryAddress": "Sitabuldi, Nagpur, Maharashtra",
            "buyerLatitude": 21.145,
            "buyerLongitude": 79.088,
            "contactMatchedSuppliers": True,
            "buyerConfirmation": True,
        },
        caller_uid="buyer-1",
    )
    assert created["matchedSupplierCount"] == 2
    assert created["discoverySuppliers"][0]["supplierCompanyName"] == "Nagpur Bearings Hub"
    assert created["discoverySuppliers"][0]["distanceKm"] < created["discoverySuppliers"][1]["distanceKm"]
    assert "unitPrice" not in created["discoverySuppliers"][0]

    buyer_order_id = created["orderId"]
    sup1_orders = execute_rpc("listTenantRecords", {"kind": "orders"}, caller_uid="sup-1")["records"]
    assert len(sup1_orders) == 1
    sup1_order_id = sup1_orders[0]["orderId"]

    # 3. Supplier A marks available & submits formal quotation; Supplier B tries to quote Supplier A's order -> denied
    with pytest.raises(MarketplaceError) as exc_cross:
        execute_rpc(
            "submitQuotationForSupplierOrder",
            {
                "idempotencyKey": "quote-cross-tenant-attempt-1",
                "orderId": sup1_order_id,
                "unitPrice": 300.0,
                "offeredQuantity": 2,
                "validUntilMs": int(time.time() * 1000) + 86400 * 1000,
                "supplierConfirmation": True,
            },
            caller_uid="sup-2",
        )
    assert exc_cross.value.code == "not-found"

    avail = execute_rpc(
        "respondToSupplierOrderRequest",
        {"orderId": sup1_order_id, "decision": "available", "notes": "Ready today", "supplierConfirmation": True},
        caller_uid="sup-1",
    )
    assert avail["status"] == "supplier_responded"

    quote_res = execute_rpc(
        "submitQuotationForSupplierOrder",
        {
            "idempotencyKey": "quote-sup1-order-0001",
            "orderId": sup1_order_id,
            "unitPrice": 450.0,
            "offeredQuantity": 2,
            "currency": "INR",
            "deliveryCharges": 50.0,
            "taxInfo": "18% GST extra",
            "validUntilMs": int(time.time() * 1000) + 86400 * 1000,
            "leadTimeDays": 1,
            "supplierConfirmation": True,
        },
        caller_uid="sup-1",
    )
    assert quote_res["totalAmount"] == 950.0
    quote_id = quote_res["quoteId"]

    # 4. Buyer approves quotation -> status becomes awaiting_approval; stock still 10 until supplier confirms
    approved = execute_rpc(
        "approveOrderQuotation",
        {
            "idempotencyKey": "approve-order-quote-0001",
            "orderId": buyer_order_id,
            "quoteId": quote_id,
            "quantity": 2,
            "deliveryAddress": "Sitabuldi, Nagpur, Maharashtra",
            "buyerConfirmation": True,
        },
        caller_uid="buyer-1",
    )
    assert approved["status"] == "awaiting_approval"
    assert approved["totalAmount"] == 950.0
    assert execute_rpc("listSupplierInventory", {}, caller_uid="sup-1")["records"][0]["quantity"] == 10

    # 5. Supplier A accepts order -> status confirmed & stock deducted atomically once (10 -> 8)
    confirmed = execute_rpc(
        "respondToOrder",
        {"orderId": sup1_order_id, "decision": "accept", "supplierConfirmation": True},
        caller_uid="sup-1",
    )
    assert confirmed["status"] == "confirmed"
    assert execute_rpc("listSupplierInventory", {}, caller_uid="sup-1")["records"][0]["quantity"] == 8

    # Re-calling respondToOrder is idempotent and does not deduct stock a second time
    re_confirmed = execute_rpc(
        "respondToOrder",
        {"orderId": sup1_order_id, "decision": "accept", "supplierConfirmation": True},
        caller_uid="sup-1",
    )
    assert re_confirmed["status"] == "confirmed"
    assert execute_rpc("listSupplierInventory", {}, caller_uid="sup-1")["records"][0]["quantity"] == 8

    buyer_orders = execute_rpc("listTenantRecords", {"kind": "orders"}, caller_uid="buyer-1")["records"]
    assert buyer_orders[0]["status"] == "confirmed"


def test_fastapi_rpc_endpoint_security_and_tools_inprocess_dispatch(monkeypatch, fake_db):
    monkeypatch.setenv("PARTBRIDGE_SKIP_DOTENV", "1")
    monkeypatch.setenv("PARTBRIDGE_MARKETPLACE_BACKEND", "python")
    monkeypatch.setenv("AGENT_ALLOWED_ORIGINS", "http://localhost:5173")

    import partbridge_agents.api as api_mod
    from partbridge_agents import tools as tools_mod

    monkeypatch.setattr(
        api_mod.firebase_auth,
        "verify_id_token",
        lambda token, check_revoked=False: {
            "uid": token,
            "email": f"{token}@example.com",
            "email_verified": True,
        },
    )

    client = TestClient(api_mod.app)

    # Unauthenticated call fails closed (401)
    unauth = client.post("/v1/rpc/listMyEnquiries", json={"data": {}})
    assert unauth.status_code == 401

    # Internal telephony RPCs cannot be called from browser HTTP even with valid JWT (403)
    internal_attempt = client.post(
        "/v1/rpc/getAuthorizedCallDispatchTargets",
        headers={"Authorization": "Bearer buyer-http", "Origin": "http://localhost:5173"},
        json={"data": {"batchId": "a" * 32}},
    )
    assert internal_attempt.status_code == 403
    assert internal_attempt.headers.get("access-control-allow-origin") == "http://localhost:5173"

    # Register active buyer via HTTP RPC -> CORS header preserved
    reg = client.post(
        "/v1/rpc/requestAccountRegistration",
        headers={"Authorization": "Bearer buyer-http", "Origin": "http://localhost:5173"},
        json={
            "data": {
                "role": "buyer",
                "name": "HTTP Buyer",
                "companyName": "Nagpur Tools Ltd",
                "phone": "+919811112222",
                "industry": "Machining",
                "location": "Nagpur",
                "preferredLanguage": "en-IN",
            }
        },
    )
    assert reg.status_code == 200
    assert reg.json()["result"]["status"] == "active"
    assert reg.headers.get("access-control-allow-origin") == "http://localhost:5173"

    # tools._call in PARTBRIDGE_MARKETPLACE_BACKEND=python dispatches in-process without HTTP requests
    def _fail_http(*args, **kwargs):
        raise AssertionError("HTTP requests.post should not be called in python backend mode")

    monkeypatch.setattr(tools_mod.requests, "post", _fail_http)
    handle = tools_mod.set_request_token("buyer-http")
    try:
        profile_res = tools_mod._call("getMyAccountProfile", {})
        assert profile_res["success"] is True
        assert profile_res["profile"]["uid"] == "buyer-http"
        assert profile_res["profile"]["role"] == "buyer"

        # Verify ADK buyer catalogue search executes cleanly in-process
        cat_res = tools_mod.search_catalogue(part_number="6205-2RS")
        assert cat_res["success"] is True
        assert cat_res["informationSource"] == "catalogue"
    finally:
        tools_mod.reset_request_token(handle)
