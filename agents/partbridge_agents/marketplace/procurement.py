"""Phase 1 buyer-to-supplier procurement order workflow, discovery, and presence."""
from __future__ import annotations

from typing import Any

from . import core
from .core import (
    CURRENCIES,
    LISTINGS_COLLECTION,
    MAX_MATCHED_SUPPLIERS,
    MarketplaceError,
    append_status_history,
    audit_denied,
    audit_entry,
    authorize_role,
    availability_from_quantity,
    compute_buyer_workflow_status,
    consume_rate_limit,
    derive_supplier_call_consent,
    derive_supplier_presence,
    deterministic_id,
    evaluate_order,
    haversine_distance_km,
    int_in_range,
    is_int,
    is_number,
    load_active_supplier,
    normalize_code,
    now_ms,
    optional_string,
    public_listing_view,
    query_where,
    require_hex_id,
    required_string,
    round2,
    sanitize_discovery_entry,
    summarize_active_quotes,
    tenant_doc,
    tokenize,
    validate_date_yyyy_mm_dd,
    validate_geo_coordinates,
    validate_object,
    validate_quote_expiry,
    validate_request_size,
    with_idempotency,
)


def discover_suppliers_for_requirement(
    *,
    buyer_uid: str,
    product_name: str = "",
    part_number: str = "",
    model_number: str = "",
    brand: str = "",
    description: str = "",
    quantity: int = 1,
    buyer_latitude: float | None = None,
    buyer_longitude: float | None = None,
    limit: int = MAX_MATCHED_SUPPLIERS,
) -> list[dict[str, Any]]:
    col = core.get_db().collection(LISTINGS_COLLECTION)
    jobs: list[tuple[str, int, Any]] = []
    p_code = normalize_code(part_number) if part_number else ""
    m_code = normalize_code(model_number) if model_number else ""
    b_code = normalize_code(brand) if brand else ""

    if p_code:
        jobs.append(("part_number", 100, query_where(col, "partNumberNorm", "==", p_code).limit(50)))
    if m_code:
        jobs.append(("machine_model", 60, query_where(col, "compatibleModelsNorm", "array_contains", m_code).limit(50)))
    if b_code:
        jobs.append(("brand", 20, query_where(col, "brandNorm", "==", b_code).limit(50)))
    tokens = tokenize(" ".join(x for x in (product_name, part_number, model_number, brand, description) if x), 10)
    if tokens:
        jobs.append(("keyword", 0, query_where(col, "searchTokens", "array_contains_any", tokens).limit(50)))
    if not jobs:
        return []

    found: dict[str, dict[str, Any]] = {}
    for reason, weight, q in jobs:
        for doc in q.stream():
            listing = doc.to_dict() or {}
            if listing.get("status") != "approved" or listing.get("supplierUid") == buyer_uid:
                continue
            entry = found.setdefault(doc.id, {"listing": listing, "score": 0, "reasons": set()})
            entry["score"] += weight
            if reason == "keyword":
                list_tokens = listing.get("searchTokens") or []
                hits = sum(1 for t in tokens if t in list_tokens)
                entry["score"] += hits * 10
            entry["reasons"].add(reason)

    # Case-insensitive partial substring fallback so valid supplier inventory matches
    # partial part numbers, models, brands, or product names cleanly.
    if len(found) < limit:
        p_sub = p_code.lower()
        m_sub = m_code.lower()
        b_sub = b_code.lower()
        kw_subs = [t.lower() for t in tokens]
        for doc in query_where(col, "status", "==", "approved").limit(100).stream():
            if doc.id in found:
                continue
            listing = doc.to_dict() or {}
            if listing.get("status") != "approved" or listing.get("supplierUid") == buyer_uid:
                continue
            pn_norm = normalize_code(str(listing.get("partNumber") or listing.get("partNumberNorm") or "")).lower()
            br_norm = normalize_code(str(listing.get("brand") or listing.get("brandNorm") or "")).lower()
            models_raw = listing.get("compatibleModels") or listing.get("compatibleModelsNorm") or []
            models_norm = [normalize_code(str(m)).lower() for m in models_raw if m]
            haystack = " ".join([
                str(listing.get("productName") or ""),
                str(listing.get("partNumber") or ""),
                str(listing.get("brand") or ""),
                str(listing.get("category") or ""),
                " ".join(str(m) for m in models_raw),
            ]).lower()
            score = 0
            reasons: set[str] = set()
            if p_sub and (p_sub in pn_norm or (pn_norm and pn_norm in p_sub) or p_sub in haystack):
                score += 75
                reasons.add("part_number_partial")
            if m_sub and (any(m_sub in mn or (mn and mn in m_sub) for mn in models_norm) or m_sub in haystack):
                score += 45
                reasons.add("machine_model_partial")
            if b_sub and (b_sub in br_norm or (br_norm and br_norm in b_sub) or b_sub in haystack):
                score += 18
                reasons.add("brand_partial")
            if kw_subs:
                hits = sum(1 for kw in kw_subs if kw in haystack)
                if hits > 0:
                    score += hits * 8
                    reasons.add("keyword_partial")
            if score > 0:
                found[doc.id] = {"listing": listing, "score": score, "reasons": reasons}

    if not found:
        return []

    sup_uids = {e["listing"]["supplierUid"] for e in found.values()}
    sup_map = {uid: p for uid in sup_uids if (p := load_active_supplier(uid)) is not None}

    cur_ms = now_ms()
    has_buyer_coords = is_number(buyer_latitude) and is_number(buyer_longitude)
    best_by_supplier: dict[str, dict[str, Any]] = {}

    for listing_id, e in found.items():
        listing = e["listing"]
        sup_uid = listing["supplierUid"]
        if sup_uid not in sup_map:
            continue
        item_snap = tenant_doc(sup_uid, "inventory", listing["itemId"]).get()
        item = item_snap.to_dict() if item_snap.exists else None
        if not item or item.get("status") != "active" or item.get("listed") is not True:
            continue
        supplier = sup_map[sup_uid]
        view = public_listing_view(listing_id, listing, supplier)
        live_avail = availability_from_quantity(int(item.get("quantity") or 0))
        meets_qty = is_int(item.get("quantity")) and int(item["quantity"]) >= quantity
        stock_adj = -50 if live_avail == "out_of_stock" else (15 if meets_qty else 5)
        relevance = e["score"] + stock_adj
        dist_km = (
            haversine_distance_km(buyer_latitude, buyer_longitude, view.get("latitude"), view.get("longitude"))
            if has_buyer_coords
            else None
        )
        presence = derive_supplier_presence(supplier, cur_ms)
        consent = derive_supplier_call_consent(supplier)

        candidate = {
            "supplierUid": sup_uid,
            "itemId": listing["itemId"],
            "listingId": listing_id,
            "supplierCompanyName": view["companyName"],
            "location": view["location"],
            "shopAddress": view["shopAddress"],
            "city": view["city"],
            "state": view["state"],
            "latitude": view["latitude"],
            "longitude": view["longitude"],
            "hasCoordinates": is_number(view["latitude"]) and is_number(view["longitude"]),
            "distanceKm": dist_km,
            "productName": view["productName"],
            "partNumber": view["partNumber"],
            "brand": view["brand"],
            "compatibleModels": view["compatibleModels"],
            "availability": live_avail,
            "meetsRequestedQuantity": meets_qty,
            "leadTimeDays": view["leadTimeDays"],
            "verificationStatus": view["verificationStatus"],
            "matchReasons": sorted(e["reasons"]),
            "relevance": relevance,
            "presenceStatus": presence["status"],
            "lastSeenAtMs": presence["lastSeenAtMs"],
            "callConsentEligible": consent["eligible"],
            "callIneligibleReason": consent["reason"],
            "preferredLanguage": consent["preferredLanguage"],
        }
        prev = best_by_supplier.get(sup_uid)
        if not prev or candidate["relevance"] > prev["relevance"]:
            best_by_supplier[sup_uid] = candidate

    candidates = list(best_by_supplier.values())

    def _sort_key(c: dict[str, Any]) -> tuple[int, float, int]:
        if has_buyer_coords:
            d = c["distanceKm"]
            return (0 if is_number(d) else 1, float(d) if is_number(d) else 0.0, -int(c["relevance"]))
        return (0, 0.0, -int(c["relevance"]))

    candidates.sort(key=_sort_key)
    return candidates[:limit]


def update_my_presence(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = authorize_role(caller_uid, "presence:update", "supplier")
    obj = data or {}
    validate_request_size(obj, 500)
    validate_object(obj, ["status"])
    status = obj.get("status")
    if status not in ("online", "offline"):
        raise MarketplaceError("invalid-argument", "Invalid presence status.")
    consume_rate_limit(user.uid, user.role, "presence_update")
    cur_ms = now_ms()
    core.get_db().collection("users").document(user.uid).update({
        "presenceStatus": status,
        "lastSeenAtMs": cur_ms,
        "updatedAt": core.server_timestamp(),
    })
    return {"success": True, "presenceStatus": status, "lastSeenAtMs": cur_ms}


def create_buyer_order_request(*, caller_uid: str | None, data: Any) -> dict[str, Any]:
    user = authorize_role(caller_uid, "orders:create", "buyer")
    validate_request_size(data, 10000)
    obj = validate_object(
        data,
        [
            "idempotencyKey",
            "enquiryId",
            "productName",
            "partNumber",
            "modelNumber",
            "brand",
            "description",
            "quantity",
            "deliveryAddress",
            "buyerLatitude",
            "buyerLongitude",
            "contactMatchedSuppliers",
            "buyerConfirmation",
        ],
    )
    key = required_string(obj.get("idempotencyKey"), "idempotencyKey", 128)
    raw_enq = obj.get("enquiryId")
    enquiry_id = require_hex_id(raw_enq, "enquiryId") if raw_enq not in (None, "") else None
    product_name = optional_string(obj.get("productName"), "productName", 150) or ""
    part_number = optional_string(obj.get("partNumber"), "partNumber", 80) or ""
    model_number = optional_string(obj.get("modelNumber"), "modelNumber", 100) or ""
    brand = optional_string(obj.get("brand"), "brand", 80) or ""
    description = required_string(obj.get("description"), "description", 3000)
    quantity = int_in_range(obj.get("quantity"), "quantity", 1, 1_000_000)
    delivery_address = required_string(obj.get("deliveryAddress"), "deliveryAddress", 500)
    if not product_name and not part_number and not model_number and not brand:
        raise MarketplaceError("invalid-argument", "Provide a product name, part number, machine model, or brand.")
    buyer_lat, buyer_lng = validate_geo_coordinates(obj.get("buyerLatitude"), obj.get("buyerLongitude"))

    if obj.get("contactMatchedSuppliers") is not None and not isinstance(obj.get("contactMatchedSuppliers"), bool):
        raise MarketplaceError("invalid-argument", "Invalid contactMatchedSuppliers flag.")
    auto_contact = obj.get("contactMatchedSuppliers") is True
    if auto_contact and obj.get("buyerConfirmation") is not True:
        raise MarketplaceError("failed-precondition", "Explicit buyer confirmation is required to contact suppliers.")
    consume_rate_limit(user.uid, user.role, "order_request_create")

    payload = {
        "enquiryId": enquiry_id,
        "productName": product_name,
        "partNumber": part_number,
        "modelNumber": model_number,
        "brand": brand,
        "description": description,
        "quantity": quantity,
        "deliveryAddress": delivery_address,
        "buyerLatitude": buyer_lat,
        "buyerLongitude": buyer_lng,
        "autoContact": auto_contact,
    }

    def _run():
        db = core.get_db()
        if enquiry_id:
            enq_snap = tenant_doc(user.uid, "enquiries", enquiry_id).get()
            if not enq_snap.exists or (enq_snap.to_dict() or {}).get("buyerUid") != user.uid:
                audit_denied(user, "enquiry", enquiry_id)
                raise MarketplaceError("not-found", "Referenced enquiry not found.")

        buyer_order_id = deterministic_id(user.uid, "procurement_order", key)
        buyer_order_ref = f"PO-{buyer_order_id[:8].upper()}"
        matches = discover_suppliers_for_requirement(
            buyer_uid=user.uid,
            product_name=product_name,
            part_number=part_number,
            model_number=model_number,
            brand=brand,
            description=description,
            quantity=quantity,
            buyer_latitude=buyer_lat,
            buyer_longitude=buyer_lng,
            limit=MAX_MATCHED_SUPPLIERS,
        )

        cur_ms = now_ms()
        srv_now = core.server_timestamp()
        b_order_doc_ref = tenant_doc(user.uid, "orders", buyer_order_id)

        supplier_entries = []
        supplier_match_map = {}
        supplier_payloads = []
        req_summary = " — ".join(
            p for p in (
                f"Model: {model_number}" if model_number else "",
                f"Part: {part_number}" if part_number else "",
                f"Brand: {brand}" if brand else "",
                description,
            ) if p
        )[:2000]

        for m in matches:
            sup_order_id = deterministic_id(buyer_order_id, m["supplierUid"])
            sup_order_ref = f"SO-{sup_order_id[:8].upper()}"
            quote_id = deterministic_id(buyer_order_id, m["supplierUid"], "quote") if auto_contact else None
            status_for_match = "supplier_contacted" if auto_contact else "request_submitted"
            discovery_status = "contacted" if auto_contact else "matched"
            quotation_status = "requested" if auto_contact else "not_started"

            supplier_match_map[sup_order_id] = {
                "supplierUid": m["supplierUid"],
                "itemId": m["itemId"],
                "listingId": m["listingId"],
                "supplierOrderId": sup_order_id,
                "supplierOrderRef": sup_order_ref,
            }
            supplier_entries.append({
                "supplierMatchId": sup_order_id,
                "supplierOrderId": sup_order_id,
                "supplierOrderRef": sup_order_ref,
                "listingId": m["listingId"],
                "supplierCompanyName": m["supplierCompanyName"],
                "location": m["location"],
                "shopAddress": m["shopAddress"],
                "city": m["city"],
                "state": m["state"],
                "latitude": m["latitude"],
                "longitude": m["longitude"],
                "hasCoordinates": m["hasCoordinates"],
                "distanceKm": m["distanceKm"],
                "productName": m["productName"],
                "partNumber": m["partNumber"],
                "brand": m["brand"],
                "compatibleModels": m["compatibleModels"],
                "availability": m["availability"],
                "meetsRequestedQuantity": m["meetsRequestedQuantity"],
                "leadTimeDays": m["leadTimeDays"],
                "verificationStatus": m["verificationStatus"],
                "matchReasons": m["matchReasons"],
                "relevance": m["relevance"],
                "presenceStatus": m["presenceStatus"],
                "lastSeenAtMs": m["lastSeenAtMs"],
                "callConsentEligible": m["callConsentEligible"],
                "callIneligibleReason": m["callIneligibleReason"],
                "preferredLanguage": m["preferredLanguage"],
                "discoveryStatus": discovery_status,
                "supplierResponseStatus": "pending",
                "quotationId": quote_id,
                "quotationStatus": quotation_status,
                "callStatus": "not_started",
                "matchedAtMs": cur_ms,
                "contactedAtMs": cur_ms if auto_contact else None,
                "respondedAtMs": None,
            })

            s_hist = append_status_history(
                [],
                status_for_match,
                "buyer",
                "Order request created and supplier contacted for quotation." if auto_contact else "Assigned from buyer procurement request discovery.",
                cur_ms,
            )
            s_order_doc = {
                "recordType": "supplier_order_request",
                "orderId": sup_order_id,
                "supplierOrderRef": sup_order_ref,
                "parentBuyerOrderId": buyer_order_id,
                "buyerOrderRef": buyer_order_ref,
                "enquiryId": enquiry_id,
                "buyerUid": user.uid,
                "buyerCompanyName": user.profile["companyName"],
                "supplierUid": m["supplierUid"],
                "supplierCompanyName": m["supplierCompanyName"],
                "listingId": m["listingId"],
                "itemId": m["itemId"],
                "productName": product_name or m["productName"],
                "partNumber": part_number or m["partNumber"],
                "modelNumber": model_number,
                "brand": brand or m["brand"],
                "description": description,
                "matchedProductName": m["productName"],
                "matchedPartNumber": m["partNumber"],
                "quantity": quantity,
                "deliveryAddress": delivery_address,
                "availability": m["availability"],
                "meetsRequestedQuantity": m["meetsRequestedQuantity"],
                "discoveryStatus": discovery_status,
                "supplierResponseStatus": "pending",
                "quotationId": quote_id,
                "quotationStatus": quotation_status,
                "callStatus": "not_started",
                "status": status_for_match,
                "buyerApproved": False,
                "paymentStatus": "not_started",
                "requestDateMs": cur_ms,
                "statusHistory": s_hist,
                "createdAt": srv_now,
                "updatedAt": srv_now,
            }
            q_common = (
                {
                    "quoteId": quote_id,
                    "listingId": m["listingId"],
                    "itemId": m["itemId"],
                    "parentBuyerOrderId": buyer_order_id,
                    "buyerOrderRef": buyer_order_ref,
                    "supplierOrderId": sup_order_id,
                    "supplierOrderRef": sup_order_ref,
                    "buyerUid": user.uid,
                    "supplierUid": m["supplierUid"],
                    "requestedQuantity": quantity,
                    "requirementSummary": req_summary,
                    "deliveryLocation": delivery_address[:200],
                    "requiredByDate": None,
                    "brand": m["brand"] or brand or "",
                    "status": "requested",
                    "createdAt": srv_now,
                }
                if quote_id
                else None
            )
            supplier_payloads.append({
                "supplierUid": m["supplierUid"],
                "supplierOrderId": sup_order_id,
                "sOrderRef": tenant_doc(m["supplierUid"], "orders", sup_order_id),
                "sOrderDoc": s_order_doc,
                "quoteId": quote_id,
                "bQuoteRef": tenant_doc(user.uid, "quotations", quote_id) if quote_id else None,
                "sQuoteRef": tenant_doc(m["supplierUid"], "quotations", quote_id) if quote_id else None,
                "bQuoteDoc": {
                    **q_common,
                    "supplierCompanyName": m["supplierCompanyName"],
                    "productName": m["productName"],
                    "partNumber": m["partNumber"],
                    "informationSource": "none_yet",
                } if q_common else None,
                "sQuoteDoc": {
                    **q_common,
                    "buyerCompanyName": user.profile["companyName"],
                    "productName": m["productName"],
                    "partNumber": m["partNumber"],
                } if q_common else None,
            })

        initial_status = "supplier_discovery_pending" if not supplier_entries else ("supplier_contacted" if auto_contact else "request_submitted")
        discovery_state = "pending_matches" if not supplier_entries else "completed"
        b_hist = append_status_history(
            [],
            initial_status,
            "buyer",
            "Request submitted; awaiting matching suppliers." if not supplier_entries else f"Matched {len(supplier_entries)} supplier(s).",
            cur_ms,
        )

        @core.transactional
        def _tx(tx):
            if b_order_doc_ref.get(transaction=tx).exists:
                return
            s_snaps = [p["sOrderRef"].get(transaction=tx) for p in supplier_payloads]
            tx.create(b_order_doc_ref, {
                "recordType": "procurement_request",
                "orderId": buyer_order_id,
                "buyerOrderRef": buyer_order_ref,
                "enquiryId": enquiry_id,
                "buyerUid": user.uid,
                "buyerCompanyName": user.profile["companyName"],
                "productName": product_name,
                "partNumber": part_number,
                "modelNumber": model_number,
                "brand": brand,
                "description": description,
                "quantity": quantity,
                "deliveryAddress": delivery_address,
                "buyerLatitude": buyer_lat,
                "buyerLongitude": buyer_lng,
                "status": initial_status,
                "discoveryStatus": discovery_state,
                "matchedSupplierCount": len(supplier_entries),
                "discoverySuppliers": [sanitize_discovery_entry(e) for e in supplier_entries],
                "supplierMatchMap": supplier_match_map,
                "selectedQuoteId": None,
                "selectedSupplierOrderId": None,
                "buyerApproved": False,
                "paymentStatus": "not_started",
                "requestDateMs": cur_ms,
                "statusHistory": b_hist,
                "createdAt": srv_now,
                "updatedAt": srv_now,
            })
            b_aud_ref, b_aud_data = audit_entry(user.uid, actor_uid=user.uid, actor_role="buyer", action="order.request_created", resource_type="order", resource_id=buyer_order_id)
            tx.create(b_aud_ref, b_aud_data)
            for idx, p in enumerate(supplier_payloads):
                if not s_snaps[idx].exists:
                    tx.create(p["sOrderRef"], p["sOrderDoc"])
                    s_aud_ref, s_aud_data = audit_entry(p["supplierUid"], actor_role="buyer", action="order.request_assigned", resource_type="order", resource_id=p["supplierOrderId"])
                    tx.create(s_aud_ref, s_aud_data)
                if p["quoteId"] and p["bQuoteRef"] and p["sQuoteRef"]:
                    tx.create(p["bQuoteRef"], p["bQuoteDoc"])
                    tx.create(p["sQuoteRef"], p["sQuoteDoc"])

        _tx(db.transaction())
        return {
            "success": True,
            "orderId": buyer_order_id,
            "buyerOrderRef": buyer_order_ref,
            "status": initial_status,
            "discoveryStatus": discovery_state,
            "matchedSupplierCount": len(supplier_entries),
            "discoverySuppliers": [sanitize_discovery_entry(e) for e in supplier_entries],
        }

    return with_idempotency(user, "order_request_create", key, payload, _run)


def refresh_order_discovery(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = authorize_role(caller_uid, "orders:create", "buyer")
    obj = data or {}
    validate_request_size(obj, 2000)
    validate_object(obj, ["orderId", "buyerLatitude", "buyerLongitude"])
    order_id = require_hex_id(obj.get("orderId"), "orderId")
    has_coords_in = ("buyerLatitude" in obj) or ("buyerLongitude" in obj)
    in_lat, in_lng = validate_geo_coordinates(obj.get("buyerLatitude"), obj.get("buyerLongitude")) if has_coords_in else (None, None)
    consume_rate_limit(user.uid, user.role, "order_discovery_refresh")

    db = core.get_db()
    b_ref = tenant_doc(user.uid, "orders", order_id)
    b_pre = b_ref.get()
    if not b_pre.exists or (b_pre.to_dict() or {}).get("buyerUid") != user.uid:
        audit_denied(user, "order", order_id)
        raise MarketplaceError("not-found", "Order not found.")
    existing = b_pre.to_dict() or {}
    use_lat = in_lat if has_coords_in else existing.get("buyerLatitude")
    use_lng = in_lng if has_coords_in else existing.get("buyerLongitude")

    matches = discover_suppliers_for_requirement(
        buyer_uid=user.uid,
        product_name=existing.get("productName", ""),
        part_number=existing.get("partNumber", ""),
        model_number=existing.get("modelNumber", ""),
        brand=existing.get("brand", ""),
        description=existing.get("description", ""),
        quantity=existing.get("quantity") or 1,
        buyer_latitude=float(use_lat) if is_number(use_lat) else None,
        buyer_longitude=float(use_lng) if is_number(use_lng) else None,
        limit=MAX_MATCHED_SUPPLIERS,
    )
    cur_ms = now_ms()
    srv_now = core.server_timestamp()

    @core.transactional
    def _tx(tx):
        b_snap = b_ref.get(transaction=tx)
        if not b_snap.exists or (b_snap.to_dict() or {}).get("buyerUid") != user.uid:
            raise MarketplaceError("not-found", "Order not found.")
        order = b_snap.to_dict() or {}
        prev_entries = order.get("discoverySuppliers") or []
        prev_by_id = {e.get("supplierOrderId"): e for e in prev_entries if isinstance(e, dict)}
        next_map = dict(order.get("supplierMatchMap") or {})
        matched_map: dict[str, dict[str, Any]] = {}
        new_payloads = []

        for m in matches:
            s_order_id = deterministic_id(order_id, m["supplierUid"])
            s_order_ref = f"SO-{s_order_id[:8].upper()}"
            prev = prev_by_id.get(s_order_id) or {}
            next_map[s_order_id] = {
                "supplierUid": m["supplierUid"],
                "itemId": m["itemId"],
                "listingId": m["listingId"],
                "supplierOrderId": s_order_id,
                "supplierOrderRef": s_order_ref,
            }
            merged = {
                **prev,
                "supplierMatchId": s_order_id,
                "supplierOrderId": s_order_id,
                "supplierOrderRef": s_order_ref,
                "listingId": m["listingId"],
                "supplierCompanyName": m["supplierCompanyName"],
                "location": m["location"],
                "shopAddress": m["shopAddress"],
                "city": m["city"],
                "state": m["state"],
                "latitude": m["latitude"],
                "longitude": m["longitude"],
                "hasCoordinates": m["hasCoordinates"],
                "distanceKm": m["distanceKm"],
                "productName": m["productName"],
                "partNumber": m["partNumber"],
                "brand": m["brand"],
                "compatibleModels": m["compatibleModels"],
                "availability": m["availability"],
                "meetsRequestedQuantity": m["meetsRequestedQuantity"],
                "leadTimeDays": m["leadTimeDays"],
                "verificationStatus": m["verificationStatus"],
                "matchReasons": m["matchReasons"],
                "relevance": m["relevance"],
                "presenceStatus": m["presenceStatus"],
                "lastSeenAtMs": m["lastSeenAtMs"],
                "callConsentEligible": m["callConsentEligible"],
                "callIneligibleReason": m["callIneligibleReason"],
                "preferredLanguage": m["preferredLanguage"],
                "discoveryStatus": prev.get("discoveryStatus", "matched"),
                "supplierResponseStatus": prev.get("supplierResponseStatus", "pending"),
                "quotationId": prev.get("quotationId"),
                "quotationStatus": prev.get("quotationStatus", "not_started"),
                "callStatus": prev.get("callStatus") or "not_started",
                "matchedAtMs": prev.get("matchedAtMs", cur_ms),
                "contactedAtMs": prev.get("contactedAtMs"),
                "respondedAtMs": prev.get("respondedAtMs"),
            }
            matched_map[s_order_id] = merged
            if not prev:
                new_payloads.append({
                    "supplierUid": m["supplierUid"],
                    "supplierOrderId": s_order_id,
                    "sRef": tenant_doc(m["supplierUid"], "orders", s_order_id),
                    "sDoc": {
                        "recordType": "supplier_order_request",
                        "orderId": s_order_id,
                        "supplierOrderRef": s_order_ref,
                        "parentBuyerOrderId": order_id,
                        "buyerOrderRef": order.get("buyerOrderRef") or f"PO-{order_id[:8].upper()}",
                        "enquiryId": order.get("enquiryId"),
                        "buyerUid": user.uid,
                        "buyerCompanyName": user.profile["companyName"],
                        "supplierUid": m["supplierUid"],
                        "supplierCompanyName": m["supplierCompanyName"],
                        "listingId": m["listingId"],
                        "itemId": m["itemId"],
                        "productName": order.get("productName") or m["productName"],
                        "partNumber": order.get("partNumber") or m["partNumber"],
                        "modelNumber": order.get("modelNumber") or "",
                        "brand": order.get("brand") or m["brand"],
                        "description": order.get("description") or "",
                        "matchedProductName": m["productName"],
                        "matchedPartNumber": m["partNumber"],
                        "quantity": order.get("quantity") or 1,
                        "deliveryAddress": order.get("deliveryAddress") or "",
                        "availability": m["availability"],
                        "meetsRequestedQuantity": m["meetsRequestedQuantity"],
                        "discoveryStatus": "matched",
                        "supplierResponseStatus": "pending",
                        "quotationId": None,
                        "quotationStatus": "not_started",
                        "callStatus": "not_started",
                        "status": "request_submitted",
                        "buyerApproved": False,
                        "paymentStatus": "not_started",
                        "requestDateMs": order.get("requestDateMs") or cur_ms,
                        "statusHistory": append_status_history([], "request_submitted", "buyer", "Assigned from refreshed supplier discovery.", cur_ms),
                        "createdAt": srv_now,
                        "updatedAt": srv_now,
                    },
                })

        for prev in prev_entries:
            sid = prev.get("supplierOrderId") if isinstance(prev, dict) else None
            if sid and sid not in matched_map:
                matched_map[sid] = prev

        s_snaps = [p["sRef"].get(transaction=tx) for p in new_payloads]
        next_entries = list(matched_map.values())
        next_status = compute_buyer_workflow_status(order, next_entries)
        next_disc_state = "completed" if next_entries else "pending_matches"

        tx.update(b_ref, {
            "buyerLatitude": use_lat,
            "buyerLongitude": use_lng,
            "discoverySuppliers": [sanitize_discovery_entry(e) for e in next_entries],
            "supplierMatchMap": next_map,
            "matchedSupplierCount": len(next_entries),
            "discoveryStatus": next_disc_state,
            "status": next_status,
            "updatedAt": srv_now,
        })
        for idx, p in enumerate(new_payloads):
            if not s_snaps[idx].exists:
                tx.create(p["sRef"], p["sDoc"])
                sa_ref, sa_data = audit_entry(p["supplierUid"], actor_role="buyer", action="order.request_assigned", resource_type="order", resource_id=p["supplierOrderId"])
                tx.create(sa_ref, sa_data)
        return {
            "success": True,
            "orderId": order_id,
            "status": next_status,
            "discoveryStatus": next_disc_state,
            "matchedSupplierCount": len(next_entries),
            "discoverySuppliers": [sanitize_discovery_entry(e) for e in next_entries],
        }

    return _tx(db.transaction())


def contact_order_suppliers(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = authorize_role(caller_uid, "orders:create", "buyer")
    obj = data or {}
    validate_request_size(obj, 6000)
    validate_object(obj, ["idempotencyKey", "orderId", "supplierMatchIds", "requiredByDate", "notes", "buyerConfirmation"])
    if obj.get("buyerConfirmation") is not True:
        raise MarketplaceError("failed-precondition", "Explicit buyer confirmation is required.")
    key = required_string(obj.get("idempotencyKey"), "idempotencyKey", 128)
    order_id = require_hex_id(obj.get("orderId"), "orderId")
    raw_ids = obj.get("supplierMatchIds")
    if not isinstance(raw_ids, list) or not (1 <= len(raw_ids) <= MAX_MATCHED_SUPPLIERS):
        raise MarketplaceError("invalid-argument", "Choose 1 to 10 suppliers.")
    match_ids = list(dict.fromkeys(require_hex_id(i, "supplierMatchId") for i in raw_ids))
    required_by = validate_date_yyyy_mm_dd(obj.get("requiredByDate"), "requiredByDate")
    notes = optional_string(obj.get("notes"), "notes", 1000) or ""
    consume_rate_limit(user.uid, user.role, "quotation_request")

    def _run():
        db = core.get_db()
        b_ref = tenant_doc(user.uid, "orders", order_id)
        cur_ms = now_ms()
        srv_now = core.server_timestamp()

        @core.transactional
        def _tx(tx):
            b_snap = b_ref.get(transaction=tx)
            if not b_snap.exists or (b_snap.to_dict() or {}).get("buyerUid") != user.uid:
                raise MarketplaceError("not-found", "Order not found.")
            order = b_snap.to_dict() or {}
            if order.get("status") in ("confirmed", "cancelled", "awaiting_approval"):
                raise MarketplaceError("failed-precondition", "Cannot contact suppliers in the current order stage.")
            match_map = order.get("supplierMatchMap") or {}
            entries = order.get("discoverySuppliers") or []
            targets = []
            for mid in match_ids:
                meta = match_map.get(mid)
                entry = next((e for e in entries if e.get("supplierOrderId") == mid), None)
                if not meta or not entry:
                    raise MarketplaceError("not-found", "Selected supplier match not found.")
                targets.append((mid, meta, entry))

            s_order_refs = [tenant_doc(m["supplierUid"], "orders", mid) for mid, m, _ in targets]
            quote_ids = [e.get("quotationId") or deterministic_id(order_id, m["supplierUid"], "quote") for _, m, e in targets]
            b_quote_refs = [tenant_doc(user.uid, "quotations", qid) for qid in quote_ids]
            s_quote_refs = [tenant_doc(targets[i][1]["supplierUid"], "quotations", quote_ids[i]) for i in range(len(targets))]

            s_order_snaps = [r.get(transaction=tx) for r in s_order_refs]
            b_quote_snaps = [r.get(transaction=tx) for r in b_quote_refs]
            next_entries = [dict(e) for e in entries]
            contacted_qids = []

            for idx, (mid, meta, entry) in enumerate(targets):
                qid = quote_ids[idx]
                contacted_qids.append(qid)
                for e in next_entries:
                    if e.get("supplierOrderId") == mid:
                        e["discoveryStatus"] = "contacted"
                        e["quotationId"] = qid
                        if e.get("quotationStatus") == "not_started":
                            e["quotationStatus"] = "requested"
                        e["contactedAtMs"] = e.get("contactedAtMs") or cur_ms
                if not b_quote_snaps[idx].exists:
                    summary_text = notes or " — ".join(
                        p for p in (
                            f"Model: {order['modelNumber']}" if order.get("modelNumber") else "",
                            f"Part: {order['partNumber']}" if order.get("partNumber") else "",
                            f"Brand: {order['brand']}" if order.get("brand") else "",
                            order.get("description") or "",
                        ) if p
                    )[:2000]
                    q_common = {
                        "quoteId": qid,
                        "listingId": meta["listingId"],
                        "itemId": meta["itemId"],
                        "parentBuyerOrderId": order_id,
                        "buyerOrderRef": order.get("buyerOrderRef") or f"PO-{order_id[:8].upper()}",
                        "supplierOrderId": mid,
                        "supplierOrderRef": meta["supplierOrderRef"],
                        "buyerUid": user.uid,
                        "supplierUid": meta["supplierUid"],
                        "requestedQuantity": order.get("quantity") or 1,
                        "requirementSummary": summary_text,
                        "deliveryLocation": (order.get("deliveryAddress") or "")[:200],
                        "requiredByDate": required_by,
                        "brand": entry.get("brand") or order.get("brand") or "",
                        "status": "requested",
                        "createdAt": srv_now,
                    }
                    tx.create(b_quote_refs[idx], {
                        **q_common,
                        "supplierCompanyName": entry["supplierCompanyName"],
                        "productName": entry["productName"],
                        "partNumber": entry["partNumber"],
                        "informationSource": "none_yet",
                    })
                    tx.create(s_quote_refs[idx], {
                        **q_common,
                        "buyerCompanyName": user.profile["companyName"],
                        "productName": entry["productName"],
                        "partNumber": entry["partNumber"],
                    })
                if s_order_snaps[idx].exists:
                    s_data = s_order_snaps[idx].to_dict() or {}
                    s_next = "supplier_contacted" if s_data.get("status") == "request_submitted" else s_data.get("status")
                    tx.update(s_order_refs[idx], {
                        "status": s_next,
                        "discoveryStatus": "contacted",
                        "quotationId": qid,
                        "quotationStatus": "requested" if s_data.get("quotationStatus") == "not_started" else s_data.get("quotationStatus"),
                        "statusHistory": append_status_history(s_data.get("statusHistory"), s_next, "buyer", "Buyer requested quotation for this order.", cur_ms),
                        "updatedAt": srv_now,
                    })

            next_status = compute_buyer_workflow_status(order, next_entries)
            tx.update(b_ref, {
                "discoverySuppliers": [sanitize_discovery_entry(e) for e in next_entries],
                "status": next_status,
                "statusHistory": append_status_history(order.get("statusHistory"), next_status, "buyer", f"Contacted {len(targets)} selected supplier(s).", cur_ms),
                "updatedAt": srv_now,
            })
            ba_ref, ba_data = audit_entry(user.uid, actor_uid=user.uid, actor_role="buyer", action="order.suppliers_contacted", resource_type="order", resource_id=order_id)
            tx.create(ba_ref, ba_data)
            return {"success": True, "orderId": order_id, "status": next_status, "quotationIds": contacted_qids}

        return _tx(db.transaction())

    return with_idempotency(
        user,
        "quotation_request",
        key,
        {"orderId": order_id, "supplierMatchIds": match_ids, "requiredByDate": required_by, "notes": notes},
        _run,
    )


def respond_to_supplier_order_request(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = authorize_role(caller_uid, "orders:respond", "supplier")
    obj = data or {}
    validate_request_size(obj, 2000)
    validate_object(obj, ["orderId", "decision", "notes", "supplierConfirmation"])
    if obj.get("supplierConfirmation") is not True:
        raise MarketplaceError("failed-precondition", "Explicit supplier confirmation is required.")
    order_id = require_hex_id(obj.get("orderId"), "orderId")
    decision = obj.get("decision")
    if decision not in ("available", "unavailable", "decline"):
        raise MarketplaceError("invalid-argument", "Invalid decision.")
    notes = optional_string(obj.get("notes"), "notes", 500) or ""
    consume_rate_limit(user.uid, user.role, "order_respond")

    db = core.get_db()
    s_ref = tenant_doc(user.uid, "orders", order_id)
    cur_ms = now_ms()
    srv_now = core.server_timestamp()

    @core.transactional
    def _tx(tx):
        s_snap = s_ref.get(transaction=tx)
        if not s_snap.exists:
            audit_denied(user, "order", order_id)
            raise MarketplaceError("not-found", "Assigned order request not found.")
        s_order = s_snap.to_dict() or {}
        if s_order.get("supplierUid") != user.uid:
            audit_denied(user, "order", order_id)
            raise MarketplaceError("permission-denied", "Not your order request.")
        if not s_order.get("parentBuyerOrderId"):
            raise MarketplaceError("failed-precondition", "Order uses the final acceptance workflow.")
        if s_order.get("status") in ("confirmed", "rejected", "rejected_by_supplier", "cancelled"):
            raise MarketplaceError("failed-precondition", "This request is already closed.")

        b_ref = tenant_doc(s_order["buyerUid"], "orders", s_order["parentBuyerOrderId"])
        b_snap = b_ref.get(transaction=tx)
        b_order = b_snap.to_dict() if b_snap.exists else {}
        if not b_snap.exists or b_order.get("buyerUid") != s_order["buyerUid"]:
            raise MarketplaceError("failed-precondition", "Buyer order missing.")

        is_avail = decision == "available"
        next_sup_status = "supplier_responded" if is_avail else "rejected"
        next_resp_status = "available" if is_avail else decision
        next_disc_status = "responded" if is_avail else "declined"

        entries = b_order.get("discoverySuppliers") or []
        next_entries = [
            {**e, "discoveryStatus": next_disc_status, "supplierResponseStatus": next_resp_status, "respondedAtMs": cur_ms}
            if e.get("supplierOrderId") == order_id
            else e
            for e in entries
        ]
        next_buyer_status = compute_buyer_workflow_status(b_order, next_entries)

        tx.update(s_ref, {
            "status": next_sup_status,
            "supplierResponseStatus": next_resp_status,
            "discoveryStatus": next_disc_status,
            "supplierNotes": notes,
            "respondedAt": srv_now,
            "statusHistory": append_status_history(
                s_order.get("statusHistory"),
                next_sup_status,
                "supplier",
                "Supplier confirmed availability." if is_avail else f"Supplier marked {decision}.",
                cur_ms,
            ),
            "updatedAt": srv_now,
        })
        tx.update(b_ref, {
            "discoverySuppliers": [sanitize_discovery_entry(e) for e in next_entries],
            "status": next_buyer_status,
            "statusHistory": append_status_history(
                b_order.get("statusHistory"),
                next_buyer_status,
                "supplier",
                f"{s_order.get('supplierCompanyName') or 'Supplier'} responded ({next_resp_status}).",
                cur_ms,
            ),
            "updatedAt": srv_now,
        })
        a1_ref, a1_data = audit_entry(user.uid, actor_uid=user.uid, actor_role="supplier", action=f"order.supplier_{decision}", resource_type="order", resource_id=order_id)
        a2_ref, a2_data = audit_entry(s_order["buyerUid"], actor_role="supplier", action="order.supplier_responded", resource_type="order", resource_id=s_order["parentBuyerOrderId"])
        tx.create(a1_ref, a1_data)
        tx.create(a2_ref, a2_data)
        return {"success": True, "orderId": order_id, "status": next_sup_status, "supplierResponseStatus": next_resp_status}

    return _tx(db.transaction())


def submit_quotation_for_supplier_order(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = authorize_role(caller_uid, "quotations:create", "supplier")
    obj = data or {}
    validate_request_size(obj, 6000)
    validate_object(
        obj,
        [
            "idempotencyKey",
            "orderId",
            "unitPrice",
            "offeredQuantity",
            "currency",
            "deliveryCharges",
            "taxInfo",
            "termsAndConditions",
            "validUntilMs",
            "notes",
            "leadTimeDays",
            "supplierConfirmation",
        ],
    )
    if obj.get("supplierConfirmation") is not True:
        raise MarketplaceError("failed-precondition", "Explicit supplier confirmation is required.")
    key = required_string(obj.get("idempotencyKey"), "idempotencyKey", 128)
    order_id = require_hex_id(obj.get("orderId"), "orderId")
    valid_until_ms = validate_quote_expiry(obj.get("validUntilMs"), now_ms())
    up = obj.get("unitPrice")
    if not is_number(up) or float(up) <= 0 or float(up) > 1e9:
        raise MarketplaceError("invalid-argument", "Invalid unitPrice.")
    unit_price = round2(float(up))
    offered_qty = int_in_range(obj.get("offeredQuantity"), "offeredQuantity", 1, 1_000_000)
    currency = "INR" if obj.get("currency") is None else obj.get("currency")
    if currency not in CURRENCIES:
        raise MarketplaceError("invalid-argument", "Invalid currency.")
    dc = 0 if obj.get("deliveryCharges") is None else obj.get("deliveryCharges")
    if not is_number(dc) or float(dc) < 0 or float(dc) > 1e9:
        raise MarketplaceError("invalid-argument", "Invalid deliveryCharges.")
    clean_delivery = round2(float(dc))
    lead_time_days = int_in_range(2 if obj.get("leadTimeDays") is None else obj.get("leadTimeDays"), "leadTimeDays", 0, 365)
    tax_info = optional_string(obj.get("taxInfo"), "taxInfo", 200) or ""
    terms = optional_string(obj.get("termsAndConditions"), "termsAndConditions", 1000) or ""
    notes = optional_string(obj.get("notes"), "notes", 500) or ""
    consume_rate_limit(user.uid, user.role, "quotation_respond")

    idem_payload = {
        "orderId": order_id,
        "unitPrice": unit_price,
        "offeredQuantity": offered_qty,
        "currency": currency,
        "deliveryCharges": clean_delivery,
        "leadTimeDays": lead_time_days,
        "validUntilMs": valid_until_ms,
        "taxInfo": tax_info,
        "termsAndConditions": terms,
        "notes": notes,
    }

    def _run():
        db = core.get_db()
        s_ref = tenant_doc(user.uid, "orders", order_id)
        cur_ms = now_ms()
        srv_now = core.server_timestamp()

        @core.transactional
        def _tx(tx):
            s_snap = s_ref.get(transaction=tx)
            if not s_snap.exists:
                audit_denied(user, "order", order_id)
                raise MarketplaceError("not-found", "Assigned order not found.")
            s_order = s_snap.to_dict() or {}
            if s_order.get("supplierUid") != user.uid:
                audit_denied(user, "order", order_id)
                raise MarketplaceError("permission-denied", "Not your order.")
            if not s_order.get("parentBuyerOrderId") or not s_order.get("itemId"):
                raise MarketplaceError("failed-precondition", "This order cannot receive a supplier quotation.")
            if s_order.get("status") in ("confirmed", "rejected", "rejected_by_supplier", "cancelled", "awaiting_approval"):
                raise MarketplaceError("failed-precondition", "This order is already finalized.")
            if offered_qty > (s_order.get("quantity") or 1):
                raise MarketplaceError("invalid-argument", "Offered quantity cannot exceed requested quantity.")

            quote_id = s_order.get("quotationId") or deterministic_id(s_order["parentBuyerOrderId"], user.uid, "quote")
            b_order_ref = tenant_doc(s_order["buyerUid"], "orders", s_order["parentBuyerOrderId"])
            item_ref = tenant_doc(user.uid, "inventory", s_order["itemId"])
            b_quote_ref = tenant_doc(s_order["buyerUid"], "quotations", quote_id)
            s_quote_ref = tenant_doc(user.uid, "quotations", quote_id)

            b_order_snap = b_order_ref.get(transaction=tx)
            i_snap = item_ref.get(transaction=tx)
            b_q_snap = b_quote_ref.get(transaction=tx)
            s_q_snap = s_quote_ref.get(transaction=tx)
            if not b_order_snap.exists or (b_order_snap.to_dict() or {}).get("buyerUid") != s_order["buyerUid"]:
                raise MarketplaceError("failed-precondition", "Buyer order missing.")
            item = i_snap.to_dict() if i_snap.exists else None
            if not item or item.get("status") != "active" or (item.get("quantity") or 0) < 1:
                raise MarketplaceError("failed-precondition", "Inventory item is out of stock or inactive.")
            cleaned, reserved = summarize_active_quotes(item.get("activeQuotes"), cur_ms, quote_id)
            available_stock = int(item["quantity"]) - reserved
            if offered_qty > available_stock:
                raise MarketplaceError("failed-precondition", "Insufficient uncommitted stock available for this quotation.")
            if (s_q_snap.exists and (s_q_snap.to_dict() or {}).get("status") != "requested") or (b_q_snap.exists and (b_q_snap.to_dict() or {}).get("status") != "requested"):
                raise MarketplaceError("failed-precondition", "Quotation was already issued.")

            subtotal_amount = round2(unit_price * offered_qty)
            total_amount = round2(subtotal_amount + clean_delivery)
            cleaned[quote_id] = {"quantity": offered_qty, "validUntilMs": valid_until_ms}
            tx.update(item_ref, {"activeQuotes": cleaned, "updatedAt": srv_now})

            q_base = {
                "quoteId": quote_id,
                "listingId": s_order.get("listingId") or "",
                "itemId": s_order["itemId"],
                "parentBuyerOrderId": s_order["parentBuyerOrderId"],
                "buyerOrderRef": s_order.get("buyerOrderRef") or "",
                "supplierOrderId": order_id,
                "supplierOrderRef": s_order.get("supplierOrderRef") or "",
                "buyerUid": s_order["buyerUid"],
                "supplierUid": user.uid,
                "requestedQuantity": s_order.get("quantity") or 1,
                "requirementSummary": s_order.get("description") or "",
                "deliveryLocation": s_order.get("deliveryAddress") or "",
                "brand": s_order.get("brand") or item.get("brand") or "",
                "productName": s_order.get("matchedProductName") or item["productName"],
                "partNumber": s_order.get("matchedPartNumber") or item["partNumber"],
                "status": "issued",
                "quotedUnitPrice": unit_price,
                "quotedQuantity": offered_qty,
                "subtotalAmount": subtotal_amount,
                "deliveryCharges": clean_delivery,
                "totalAmount": total_amount,
                "currency": currency,
                "grade": item.get("grade"),
                "leadTimeDays": lead_time_days,
                "validUntilMs": valid_until_ms,
                "taxInfo": tax_info,
                "termsAndConditions": terms,
                "notes": notes,
                "respondedAt": srv_now,
                "updatedAt": srv_now,
                "informationSource": "supplier_confirmed",
            }
            if b_q_snap.exists:
                tx.update(b_quote_ref, q_base)
            else:
                tx.create(b_quote_ref, {**q_base, "supplierCompanyName": s_order["supplierCompanyName"], "createdAt": srv_now})
            sq_payload = {**q_base, "inventoryUnitPriceAtQuote": item["unitPrice"]}
            if s_q_snap.exists:
                tx.update(s_quote_ref, sq_payload)
            else:
                tx.create(s_quote_ref, {**sq_payload, "buyerCompanyName": s_order["buyerCompanyName"], "createdAt": srv_now})

            b_order = b_order_snap.to_dict() or {}
            prev_entries = b_order.get("discoverySuppliers") or []
            next_entries = []
            for e in prev_entries:
                if e.get("supplierOrderId") != order_id:
                    next_entries.append(e)
                else:
                    next_entries.append({
                        **e,
                        "discoveryStatus": "quotation_received",
                        "supplierResponseStatus": "available",
                        "quotationId": quote_id,
                        "quotationStatus": "issued",
                        "quotedUnitPrice": unit_price,
                        "quotedQuantity": offered_qty,
                        "deliveryCharges": clean_delivery,
                        "totalAmount": total_amount,
                        "currency": currency,
                        "leadTimeDays": lead_time_days,
                        "validUntilMs": valid_until_ms,
                        "taxInfo": tax_info,
                        "termsAndConditions": terms,
                        "respondedAtMs": cur_ms,
                    })
            next_buyer_status = compute_buyer_workflow_status(b_order, next_entries)

            tx.update(s_ref, {
                "status": "quotation_received",
                "supplierResponseStatus": "available",
                "discoveryStatus": "quotation_received",
                "quotationId": quote_id,
                "quotationStatus": "issued",
                "unitPrice": unit_price,
                "quotedQuantity": offered_qty,
                "subtotalAmount": subtotal_amount,
                "deliveryCharges": clean_delivery,
                "totalAmount": total_amount,
                "currency": currency,
                "leadTimeDays": lead_time_days,
                "validUntilMs": valid_until_ms,
                "taxInfo": tax_info,
                "termsAndConditions": terms,
                "supplierNotes": notes,
                "respondedAt": srv_now,
                "statusHistory": append_status_history(s_order.get("statusHistory"), "quotation_received", "supplier", "Supplier issued stock-verified quotation.", cur_ms),
                "updatedAt": srv_now,
            })
            tx.update(b_order_ref, {
                "discoverySuppliers": [sanitize_discovery_entry(e) for e in next_entries],
                "status": next_buyer_status,
                "statusHistory": append_status_history(b_order.get("statusHistory"), next_buyer_status, "supplier", f"{s_order.get('supplierCompanyName') or 'Supplier'} submitted quote.", cur_ms),
                "updatedAt": srv_now,
            })
            a1_ref, a1_data = audit_entry(user.uid, actor_uid=user.uid, actor_role="supplier", action="quotation.issued", resource_type="quotation", resource_id=quote_id)
            a2_ref, a2_data = audit_entry(s_order["buyerUid"], actor_role="supplier", action="quotation.updated", resource_type="quotation", resource_id=quote_id)
            tx.create(a1_ref, a1_data)
            tx.create(a2_ref, a2_data)
            return {"success": True, "orderId": order_id, "quoteId": quote_id, "status": "quotation_received", "totalAmount": total_amount, "currency": currency}

        return _tx(db.transaction())

    return with_idempotency(user, "quotation_respond", key, idem_payload, _run)


def approve_order_quotation(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = authorize_role(caller_uid, "orders:create", "buyer")
    obj = data or {}
    validate_request_size(obj, 4000)
    validate_object(obj, ["idempotencyKey", "orderId", "quoteId", "quantity", "deliveryAddress", "buyerConfirmation"])
    if obj.get("buyerConfirmation") is not True:
        raise MarketplaceError("failed-precondition", "Explicit buyer confirmation is required.")
    key = required_string(obj.get("idempotencyKey"), "idempotencyKey", 128)
    order_id = require_hex_id(obj.get("orderId"), "orderId")
    quote_id = require_hex_id(obj.get("quoteId"), "quoteId")
    quantity = int_in_range(obj.get("quantity"), "quantity", 1, 1_000_000)
    delivery_address = required_string(obj.get("deliveryAddress"), "deliveryAddress", 500)
    consume_rate_limit(user.uid, user.role, "order_create")

    def _run():
        db = core.get_db()
        b_order_ref = tenant_doc(user.uid, "orders", order_id)
        b_quote_ref = tenant_doc(user.uid, "quotations", quote_id)
        cur_ms = now_ms()
        srv_now = core.server_timestamp()

        @core.transactional
        def _tx(tx):
            b_ord_snap = b_order_ref.get(transaction=tx)
            b_q_snap = b_quote_ref.get(transaction=tx)
            if not b_ord_snap.exists or (b_ord_snap.to_dict() or {}).get("buyerUid") != user.uid:
                audit_denied(user, "order", order_id)
                raise MarketplaceError("not-found", "Buyer order not found.")
            if not b_q_snap.exists or (b_q_snap.to_dict() or {}).get("buyerUid") != user.uid:
                raise MarketplaceError("not-found", "Quotation not found.")
            b_order = b_ord_snap.to_dict() or {}
            bq = b_q_snap.to_dict() or {}
            if bq.get("parentBuyerOrderId") != order_id or not bq.get("supplierOrderId"):
                raise MarketplaceError("failed-precondition", "Quotation is not linked to this procurement order.")
            if b_order.get("status") in ("confirmed", "awaiting_approval", "cancelled"):
                raise MarketplaceError("failed-precondition", "This order already has an approved selection or is closed.")

            s_order_ref = tenant_doc(bq["supplierUid"], "orders", bq["supplierOrderId"])
            s_quote_ref = tenant_doc(bq["supplierUid"], "quotations", quote_id)
            item_ref = tenant_doc(bq["supplierUid"], "inventory", bq["itemId"])
            sup_user_ref = db.collection("users").document(bq["supplierUid"])

            s_ord_snap = s_order_ref.get(transaction=tx)
            s_q_snap = s_quote_ref.get(transaction=tx)
            i_snap = item_ref.get(transaction=tx)
            p_snap = sup_user_ref.get(transaction=tx)

            if not s_ord_snap.exists or (s_ord_snap.to_dict() or {}).get("supplierUid") != bq["supplierUid"]:
                raise MarketplaceError("failed-precondition", "Assigned supplier order missing.")
            p = p_snap.to_dict() if p_snap.exists else None
            item = i_snap.to_dict() if i_snap.exists else None

            total_amount = evaluate_order(
                buyer_quote=bq,
                supplier_quote=s_q_snap.to_dict() if s_q_snap.exists else None,
                item=item,
                supplier_active=bool(p and p.get("role") == "supplier" and p.get("status") == "active" and p.get("uid") == bq["supplierUid"]),
                buyer_uid=user.uid,
                quantity=quantity,
                current_ms=cur_ms,
            )
            delivery_charges = float(bq["deliveryCharges"]) if is_number(bq.get("deliveryCharges")) and float(bq["deliveryCharges"]) >= 0 else 0.0
            subtotal_amount = round2(float(bq["quotedUnitPrice"]) * quantity)
            cleaned, _ = summarize_active_quotes(item.get("activeQuotes") if item else None, cur_ms, quote_id)
            cleaned[quote_id] = {"quantity": quantity, "validUntilMs": max(int(bq.get("validUntilMs") or 0), cur_ms + 7 * 24 * 60 * 60 * 1000)}
            tx.update(item_ref, {"activeQuotes": cleaned, "updatedAt": srv_now})

            next_entries = [
                {**e, "discoveryStatus": "selected", "quotationStatus": "ordered"} if e.get("supplierOrderId") == bq["supplierOrderId"] else e
                for e in (b_order.get("discoverySuppliers") or [])
            ]
            shared = {
                "status": "awaiting_approval",
                "buyerApproved": True,
                "buyerApprovedAtMs": cur_ms,
                "quoteId": quote_id,
                "itemId": bq["itemId"],
                "quantity": quantity,
                "unitPrice": bq["quotedUnitPrice"],
                "subtotalAmount": subtotal_amount,
                "deliveryCharges": delivery_charges,
                "totalAmount": total_amount,
                "currency": bq["currency"],
                "leadTimeDays": bq.get("leadTimeDays"),
                "taxInfo": bq.get("taxInfo") or "",
                "termsAndConditions": bq.get("termsAndConditions") or "",
                "deliveryAddress": delivery_address,
                "paymentStatus": "not_started",
                "updatedAt": srv_now,
            }
            tx.update(b_order_ref, {
                **shared,
                "selectedQuoteId": quote_id,
                "selectedSupplierOrderId": bq["supplierOrderId"],
                "supplierCompanyName": bq.get("supplierCompanyName") or "",
                "discoverySuppliers": [sanitize_discovery_entry(e) for e in next_entries],
                "statusHistory": append_status_history(
                    b_order.get("statusHistory"),
                    "awaiting_approval",
                    "buyer",
                    f"Buyer selected and approved quote from {bq.get('supplierCompanyName') or 'supplier'}; awaiting supplier confirmation.",
                    cur_ms,
                ),
            })
            s_order_data = s_ord_snap.to_dict() or {}
            tx.update(s_order_ref, {
                **shared,
                "quotationStatus": "ordered",
                "discoveryStatus": "selected",
                "statusHistory": append_status_history(
                    s_order_data.get("statusHistory"),
                    "awaiting_approval",
                    "buyer",
                    "Buyer approved your quotation; awaiting your confirmation.",
                    cur_ms,
                ),
            })
            q_ordered = {"status": "ordered", "orderId": bq["supplierOrderId"], "parentBuyerOrderId": order_id}
            tx.update(b_quote_ref, q_ordered)
            tx.update(s_quote_ref, q_ordered)
            a1_ref, a1_data = audit_entry(user.uid, actor_uid=user.uid, actor_role="buyer", action="order.buyer_approved", resource_type="order", resource_id=order_id)
            a2_ref, a2_data = audit_entry(bq["supplierUid"], actor_role="buyer", action="order.awaiting_supplier_confirmation", resource_type="order", resource_id=bq["supplierOrderId"])
            tx.create(a1_ref, a1_data)
            tx.create(a2_ref, a2_data)
            return {
                "success": True,
                "orderId": order_id,
                "supplierOrderId": bq["supplierOrderId"],
                "quoteId": quote_id,
                "status": "awaiting_approval",
                "paymentStatus": "not_started",
                "totalAmount": total_amount,
                "currency": bq["currency"],
            }

        return _tx(db.transaction())

    return with_idempotency(
        user,
        "order_approve",
        key,
        {"orderId": order_id, "quoteId": quote_id, "quantity": quantity, "deliveryAddress": delivery_address},
        _run,
    )


def cancel_buyer_order_request(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = authorize_role(caller_uid, "orders:create", "buyer")
    obj = data or {}
    validate_request_size(obj, 2000)
    validate_object(obj, ["orderId", "reason", "buyerConfirmation"])
    if obj.get("buyerConfirmation") is not True:
        raise MarketplaceError("failed-precondition", "Explicit buyer confirmation is required.")
    order_id = require_hex_id(obj.get("orderId"), "orderId")
    reason = optional_string(obj.get("reason"), "reason", 500) or "Cancelled by buyer."
    consume_rate_limit(user.uid, user.role, "order_respond")

    db = core.get_db()
    b_ref = tenant_doc(user.uid, "orders", order_id)
    cur_ms = now_ms()
    srv_now = core.server_timestamp()

    @core.transactional
    def _tx(tx):
        b_snap = b_ref.get(transaction=tx)
        if not b_snap.exists or (b_snap.to_dict() or {}).get("buyerUid") != user.uid:
            audit_denied(user, "order", order_id)
            raise MarketplaceError("not-found", "Order not found.")
        order = b_snap.to_dict() or {}
        if order.get("status") == "cancelled":
            return {"success": True, "orderId": order_id, "status": "cancelled"}
        if order.get("status") == "confirmed":
            raise MarketplaceError("failed-precondition", "Confirmed orders cannot be cancelled here.")
        match_entries = list((order.get("supplierMatchMap") or {}).values())
        s_refs = [tenant_doc(m["supplierUid"], "orders", m["supplierOrderId"]) for m in match_entries]
        s_snaps = [r.get(transaction=tx) for r in s_refs]

        tx.update(b_ref, {
            "status": "cancelled",
            "cancellationReason": reason,
            "statusHistory": append_status_history(order.get("statusHistory"), "cancelled", "buyer", reason, cur_ms),
            "updatedAt": srv_now,
        })
        for idx, snap in enumerate(s_snaps):
            if not snap.exists:
                continue
            s_data = snap.to_dict() or {}
            if s_data.get("status") in ("confirmed", "cancelled"):
                continue
            tx.update(s_refs[idx], {
                "status": "cancelled",
                "cancellationReason": reason,
                "statusHistory": append_status_history(s_data.get("statusHistory"), "cancelled", "buyer", reason, cur_ms),
                "updatedAt": srv_now,
            })
            sa_ref, sa_data = audit_entry(match_entries[idx]["supplierUid"], actor_role="buyer", action="order.cancelled", resource_type="order", resource_id=match_entries[idx]["supplierOrderId"])
            tx.create(sa_ref, sa_data)
        ba_ref, ba_data = audit_entry(user.uid, actor_uid=user.uid, actor_role="buyer", action="order.cancelled", resource_type="order", resource_id=order_id)
        tx.create(ba_ref, ba_data)
        return {"success": True, "orderId": order_id, "status": "cancelled"}

    return _tx(db.transaction())
