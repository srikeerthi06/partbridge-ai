"""Supplier inventory, public catalogue search, direct quotations, and order actions."""
from __future__ import annotations

import json
import time
from typing import Any

from . import core
from .core import (
    CURRENCIES,
    GRADES,
    LISTINGS_COLLECTION,
    MarketplaceError,
    append_status_history,
    audit_denied,
    audit_entry,
    authorize_role,
    availability_from_quantity,
    build_listing,
    compute_buyer_workflow_status,
    consume_rate_limit,
    deterministic_id,
    evaluate_order,
    int_in_range,
    is_number,
    load_active_supplier,
    normalize_code,
    now_ms,
    optional_string,
    public_listing_view,
    query_where,
    require_hex_id,
    require_permission,
    required_string,
    round2,
    sanitize_discovery_entry,
    sanitize_record,
    summarize_active_quotes,
    tenant_col,
    tenant_doc,
    tokenize,
    ts_to_ms,
    validate_date_yyyy_mm_dd,
    validate_object,
    validate_quote_expiry,
    validate_request_size,
    with_idempotency,
)


def _validate_inventory_input(data: Any) -> dict[str, Any]:
    allowed = (
        "itemId",
        "idempotencyKey",
        "productName",
        "partNumber",
        "brand",
        "compatibleModels",
        "specifications",
        "category",
        "quantity",
        "unitPrice",
        "currency",
        "grade",
        "leadTimeDays",
        "deliveryInfo",
        "listed",
        "status",
    )
    obj = validate_object(data, allowed)
    models = obj.get("compatibleModels") if obj.get("compatibleModels") is not None else []
    if not isinstance(models, list) or len(models) > 30:
        raise MarketplaceError("invalid-argument", "Invalid compatibleModels.")
    price = obj.get("unitPrice")
    if not is_number(price) or float(price) <= 0 or float(price) > 1e9:
        raise MarketplaceError("invalid-argument", "Invalid unitPrice.")
    currency = "INR" if obj.get("currency") is None else obj.get("currency")
    if currency not in CURRENCIES:
        raise MarketplaceError("invalid-argument", "Invalid currency.")
    grade = "unspecified" if obj.get("grade") is None else obj.get("grade")
    if grade not in GRADES:
        raise MarketplaceError("invalid-argument", "Invalid grade.")
    status = "active" if obj.get("status") is None else obj.get("status")
    if status not in ("active", "archived"):
        raise MarketplaceError("invalid-argument", "Invalid status.")
    if obj.get("listed") is not None and not isinstance(obj.get("listed"), bool):
        raise MarketplaceError("invalid-argument", "Invalid listed flag.")
    seen_models: dict[str, None] = {}
    for m in models:
        seen_models.setdefault(required_string(m, "compatibleModels", 80), None)
    return {
        "productName": required_string(obj.get("productName"), "productName", 150),
        "partNumber": required_string(obj.get("partNumber"), "partNumber", 80),
        "brand": required_string(obj.get("brand"), "brand", 80),
        "compatibleModels": list(seen_models.keys()),
        "specifications": optional_string(obj.get("specifications"), "specifications", 2000) or "",
        "category": optional_string(obj.get("category"), "category", 80) or "",
        "quantity": int_in_range(obj.get("quantity"), "quantity", 0, 10_000_000),
        "unitPrice": round2(float(price)),
        "currency": currency,
        "grade": grade,
        "leadTimeDays": int_in_range(
            0 if obj.get("leadTimeDays") is None else obj.get("leadTimeDays"),
            "leadTimeDays",
            0,
            365,
        ),
        "deliveryInfo": optional_string(obj.get("deliveryInfo"), "deliveryInfo", 500) or "",
        "listed": obj.get("listed") is True,
        "status": status,
    }


def upsert_inventory_item(*, caller_uid: str | None, data: Any) -> dict[str, Any]:
    user = authorize_role(caller_uid, "inventory:manage", "supplier")
    validate_request_size(data, 20000)
    clean = _validate_inventory_input(data)
    is_update = data.get("itemId") is not None
    if is_update:
        item_id = require_hex_id(data.get("itemId"), "itemId")
    else:
        key = required_string(data.get("idempotencyKey"), "idempotencyKey", 128)
        item_id = deterministic_id(user.uid, "inventory", key)
    consume_rate_limit(user.uid, user.role, "inventory_write")

    item_ref = tenant_doc(user.uid, "inventory", item_id)
    listing_id = deterministic_id(user.uid, "listing", item_id)
    listing_ref = core.get_db().collection(LISTINGS_COLLECTION).document(listing_id)
    req_hash = deterministic_id(json.dumps(clean, sort_keys=True, separators=(",", ":")))
    should_list = bool(clean["listed"] and clean["status"] == "active")
    db = core.get_db()

    @core.transactional
    def _tx(tx):
        snap = item_ref.get(transaction=tx)
        if is_update and not snap.exists:
            audit_denied(user, "inventory_item", item_id)
            raise MarketplaceError("not-found", "Inventory item not found.")
        if not is_update and snap.exists:
            if (snap.to_dict() or {}).get("requestHash") != req_hash:
                raise MarketplaceError("already-exists", "This request key is already used.")
            return
        record = {
            **clean,
            "itemId": item_id,
            "supplierUid": user.uid,
            "listingId": listing_id,
            "updatedAt": core.server_timestamp(),
        }
        if is_update:
            tx.update(item_ref, record)
        else:
            record["requestHash"] = req_hash
            record["createdAt"] = core.server_timestamp()
            tx.create(item_ref, record)
        if should_list:
            listing = build_listing({**clean, "itemId": item_id}, user.profile)
            listing["listingId"] = listing_id
            listing["updatedAt"] = core.server_timestamp()
            tx.set(listing_ref, listing)
        else:
            tx.delete(listing_ref)
        a_ref, a_data = audit_entry(
            user.uid,
            actor_uid=user.uid,
            actor_role="supplier",
            action="inventory.updated" if is_update else "inventory.created",
            resource_type="inventory_item",
            resource_id=item_id,
        )
        tx.create(a_ref, a_data)

    _tx(db.transaction())
    return {"success": True, "itemId": item_id, "listed": should_list}


def search_catalogue(*, caller_uid: str | None, data: Any) -> dict[str, Any]:
    user = authorize_role(caller_uid, "marketplace:search", "buyer")
    validate_request_size(data or {}, 2000)
    obj = validate_object(data or {}, ["partNumber", "machineModel", "brand", "keywords", "limit"])
    part_number = optional_string(obj.get("partNumber"), "partNumber", 80)
    machine_model = optional_string(obj.get("machineModel"), "machineModel", 80)
    brand = optional_string(obj.get("brand"), "brand", 80)
    keywords = optional_string(obj.get("keywords"), "keywords", 200)
    limit = 10 if obj.get("limit") is None else int_in_range(obj.get("limit"), "limit", 1, 20)
    if not part_number and not machine_model and not brand and not keywords:
        raise MarketplaceError("invalid-argument", "Provide a search term.")
    consume_rate_limit(user.uid, user.role, "catalogue_search")

    col = core.get_db().collection(LISTINGS_COLLECTION)
    jobs: list[tuple[str, int, Any]] = []

    def _code(val: str, field: str) -> str:
        c = normalize_code(val)
        if not c:
            raise MarketplaceError("invalid-argument", f"Invalid {field}.")
        return c

    if part_number:
        jobs.append(("part_number", 100, query_where(col, "partNumberNorm", "==", _code(part_number, "partNumber")).limit(50)))
    if machine_model:
        jobs.append(("machine_model", 60, query_where(col, "compatibleModelsNorm", "array_contains", _code(machine_model, "machineModel")).limit(50)))
    if brand:
        jobs.append(("brand", 20, query_where(col, "brandNorm", "==", _code(brand, "brand")).limit(50)))
    tokens = tokenize(keywords or "", 10)
    if tokens:
        jobs.append(("keyword", 0, query_where(col, "searchTokens", "array_contains_any", tokens).limit(50)))

    found: dict[str, dict[str, Any]] = {}
    for reason, weight, q in jobs:
        for doc in q.stream():
            listing = doc.to_dict() or {}
            if listing.get("status") != "approved" or listing.get("supplierUid") == user.uid:
                continue
            entry = found.setdefault(doc.id, {"listing": listing, "score": 0, "reasons": set()})
            entry["score"] += weight
            if reason == "keyword":
                list_tokens = listing.get("searchTokens") or []
                hits = sum(1 for t in tokens if t in list_tokens)
                entry["score"] += hits * 10
            entry["reasons"].add(reason)

    # Case-insensitive partial substring fallback so valid supplier inventory matches
    # even when the buyer enters partial part numbers, models, brands, or product names.
    if len(found) < limit:
        p_sub = normalize_code(part_number).lower() if part_number else ""
        m_sub = normalize_code(machine_model).lower() if machine_model else ""
        b_sub = normalize_code(brand).lower() if brand else ""
        kw_subs = [t.lower() for t in tokens]
        for doc in query_where(col, "status", "==", "approved").limit(100).stream():
            if doc.id in found:
                continue
            listing = doc.to_dict() or {}
            if listing.get("status") != "approved" or listing.get("supplierUid") == user.uid:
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

    sup_uids = {e["listing"]["supplierUid"] for e in found.values()}
    active_suppliers = {uid: p for uid in sup_uids if (p := load_active_supplier(uid)) is not None}

    results = []
    for listing_id, entry in found.items():
        listing = entry["listing"]
        sup_profile = active_suppliers.get(listing["supplierUid"])
        if sup_profile is None:
            continue
        penalty = 50 if listing.get("availability") == "out_of_stock" else 0
        view = public_listing_view(listing_id, listing, sup_profile)
        view["matchReasons"] = sorted(entry["reasons"])
        view["relevance"] = entry["score"] - penalty
        results.append(view)
    results.sort(key=lambda r: r["relevance"], reverse=True)
    return {"success": True, "informationSource": "catalogue", "results": results[:limit]}


def request_quotations(*, caller_uid: str | None, data: Any) -> dict[str, Any]:
    user = authorize_role(caller_uid, "quotations:request", "buyer")
    validate_request_size(data or {}, 8000)
    obj = validate_object(
        data or {},
        ["idempotencyKey", "listingIds", "quantity", "requirementSummary", "deliveryLocation", "requiredByDate", "buyerConfirmation"],
    )
    if obj.get("buyerConfirmation") is not True:
        raise MarketplaceError("failed-precondition", "Explicit buyer confirmation is required.")
    key = required_string(obj.get("idempotencyKey"), "idempotencyKey", 128)
    raw_ids = obj.get("listingIds")
    if not isinstance(raw_ids, list) or not (1 <= len(raw_ids) <= 10):
        raise MarketplaceError("invalid-argument", "Choose 1 to 10 listings.")
    listing_ids = sorted({require_hex_id(i, "listingId") for i in raw_ids})
    quantity = int_in_range(obj.get("quantity"), "quantity", 1, 1_000_000)
    summary = required_string(obj.get("requirementSummary"), "requirementSummary", 2000)
    delivery_location = required_string(obj.get("deliveryLocation"), "deliveryLocation", 200)
    required_by = validate_date_yyyy_mm_dd(obj.get("requiredByDate"), "requiredByDate")
    consume_rate_limit(user.uid, user.role, "quotation_request")

    payload = {
        "listingIds": listing_ids,
        "quantity": quantity,
        "requirementSummary": summary,
        "deliveryLocation": delivery_location,
        "requiredByDate": required_by,
    }

    def _run():
        db = core.get_db()
        targets = []
        for lid in listing_ids:
            snap = db.collection(LISTINGS_COLLECTION).document(lid).get()
            listing = snap.to_dict() if snap.exists else None
            supplier = load_active_supplier(listing["supplierUid"]) if listing and listing.get("status") == "approved" else None
            item = None
            if supplier and listing.get("itemId"):
                item_snap = tenant_doc(listing["supplierUid"], "inventory", listing["itemId"]).get()
                item = item_snap.to_dict() if item_snap.exists else None
            if (
                not supplier
                or listing["supplierUid"] == user.uid
                or not item
                or item.get("status") != "active"
                or item.get("listed") is not True
            ):
                raise MarketplaceError("failed-precondition", "A selected listing is unavailable.")
            targets.append({"listingId": lid, "listing": listing, "supplier": supplier})

        quotations = []
        for t in targets:
            quote_id = deterministic_id(user.uid, key, t["listingId"])
            sup_uid = t["listing"]["supplierUid"]
            b_ref = tenant_doc(user.uid, "quotations", quote_id)
            s_ref = tenant_doc(sup_uid, "quotations", quote_id)
            common = {
                "quoteId": quote_id,
                "listingId": t["listingId"],
                "itemId": t["listing"]["itemId"],
                "buyerUid": user.uid,
                "supplierUid": sup_uid,
                "requestedQuantity": quantity,
                "requirementSummary": summary,
                "deliveryLocation": delivery_location,
                "requiredByDate": required_by,
                "brand": t["listing"].get("brand") or "",
                "status": "requested",
                "createdAt": core.server_timestamp(),
            }

            @core.transactional
            def _tx(tx, br=b_ref, sr=s_ref, su=sup_uid, qid=quote_id, targ=t, cm=common):
                if br.get(transaction=tx).exists or sr.get(transaction=tx).exists:
                    return
                tx.create(br, {
                    **cm,
                    "supplierCompanyName": targ["supplier"]["companyName"],
                    "productName": targ["listing"]["productName"],
                    "partNumber": targ["listing"]["partNumber"],
                    "informationSource": "none_yet",
                })
                tx.create(sr, {
                    **cm,
                    "buyerCompanyName": user.profile["companyName"],
                    "productName": targ["listing"]["productName"],
                    "partNumber": targ["listing"]["partNumber"],
                })
                a1_ref, a1_data = audit_entry(user.uid, actor_uid=user.uid, actor_role="buyer", action="quotation.requested", resource_type="quotation", resource_id=qid)
                a2_ref, a2_data = audit_entry(su, actor_role="buyer", action="quotation.received", resource_type="quotation", resource_id=qid)
                tx.create(a1_ref, a1_data)
                tx.create(a2_ref, a2_data)

            _tx(db.transaction())
            quotations.append({
                "quoteId": quote_id,
                "supplierCompanyName": t["supplier"]["companyName"],
                "productName": t["listing"]["productName"],
                "status": "requested",
            })
        return {"success": True, "quotations": quotations}

    return with_idempotency(user, "quotation_request", key, payload, _run)


def respond_to_quotation(*, caller_uid: str | None, data: Any) -> dict[str, Any]:
    user = authorize_role(caller_uid, "quotations:create", "supplier")
    validate_request_size(data or {}, 6000)
    obj = validate_object(
        data or {},
        [
            "idempotencyKey",
            "quoteId",
            "decision",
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
    quote_id = require_hex_id(obj.get("quoteId"), "quoteId")
    decision = obj.get("decision")
    if decision not in ("quote", "decline"):
        raise MarketplaceError("invalid-argument", "Invalid decision.")
    notes = optional_string(obj.get("notes"), "notes", 500) or ""
    tax_info = optional_string(obj.get("taxInfo"), "taxInfo", 200) or ""
    terms = optional_string(obj.get("termsAndConditions"), "termsAndConditions", 1000) or ""

    valid_until_ms = None
    lead_override = None
    price_override = None
    qty_override = None
    currency_override = None
    delivery_charges = 0.0
    if decision == "quote":
        valid_until_ms = validate_quote_expiry(obj.get("validUntilMs"), now_ms())
        if obj.get("leadTimeDays") is not None:
            lead_override = int_in_range(obj.get("leadTimeDays"), "leadTimeDays", 0, 365)
        if obj.get("unitPrice") is not None:
            up = obj.get("unitPrice")
            if not is_number(up) or float(up) <= 0 or float(up) > 1e9:
                raise MarketplaceError("invalid-argument", "Invalid unitPrice.")
            price_override = round2(float(up))
        if obj.get("offeredQuantity") is not None:
            qty_override = int_in_range(obj.get("offeredQuantity"), "offeredQuantity", 1, 1_000_000)
        if obj.get("currency") is not None:
            if obj.get("currency") not in CURRENCIES:
                raise MarketplaceError("invalid-argument", "Invalid currency.")
            currency_override = obj.get("currency")
        if obj.get("deliveryCharges") is not None:
            dc = obj.get("deliveryCharges")
            if not is_number(dc) or float(dc) < 0 or float(dc) > 1e9:
                raise MarketplaceError("invalid-argument", "Invalid deliveryCharges.")
            delivery_charges = round2(float(dc))

    idempotency_key = required_string(obj.get("idempotencyKey"), "idempotencyKey", 128) if obj.get("idempotencyKey") is not None else None
    consume_rate_limit(user.uid, user.role, "quotation_respond")

    def _run_tx():
        db = core.get_db()
        s_ref = tenant_doc(user.uid, "quotations", quote_id)

        @core.transactional
        def _tx(tx):
            s_snap = s_ref.get(transaction=tx)
            if not s_snap.exists:
                audit_denied(user, "quotation", quote_id)
                raise MarketplaceError("not-found", "Quotation request not found.")
            sq = s_snap.to_dict() or {}
            if sq.get("supplierUid") != user.uid:
                raise MarketplaceError("permission-denied", "Not your quotation.")
            if sq.get("status") != "requested":
                raise MarketplaceError("failed-precondition", "This request was already answered.")
            cur_ms = now_ms()
            today_utc = time.strftime("%Y-%m-%d", time.gmtime(cur_ms / 1000))
            req_by = sq.get("requiredByDate")
            exp_ms = ts_to_ms(sq.get("expiresAt"))
            if (isinstance(req_by, str) and len(req_by) == 10 and req_by < today_utc) or (exp_ms is not None and exp_ms <= cur_ms):
                raise MarketplaceError("failed-precondition", "This quotation request has expired.")

            b_ref = tenant_doc(sq["buyerUid"], "quotations", quote_id)
            item_ref = tenant_doc(user.uid, "inventory", sq["itemId"])
            has_linked = bool(sq.get("parentBuyerOrderId") and sq.get("supplierOrderId"))
            s_order_ref = tenant_doc(user.uid, "orders", sq["supplierOrderId"]) if has_linked else None
            b_order_ref = tenant_doc(sq["buyerUid"], "orders", sq["parentBuyerOrderId"]) if has_linked else None

            b_snap = b_ref.get(transaction=tx)
            i_snap = item_ref.get(transaction=tx)
            s_ord_snap = s_order_ref.get(transaction=tx) if s_order_ref else None
            b_ord_snap = b_order_ref.get(transaction=tx) if b_order_ref else None

            if not b_snap.exists:
                raise MarketplaceError("failed-precondition", "Request is inconsistent.")
            bq_cur = b_snap.to_dict() or {}
            if bq_cur.get("buyerUid") != sq["buyerUid"] or bq_cur.get("supplierUid") != user.uid:
                raise MarketplaceError("failed-precondition", "Request is inconsistent.")

            srv_now = core.server_timestamp()
            if decision == "decline":
                update = {"status": "declined", "notes": notes, "respondedAt": srv_now, "updatedAt": srv_now}
                s_update = update
                action = "quotation.declined"
            else:
                item = i_snap.to_dict() if i_snap.exists else None
                if not item or item.get("status") != "active" or (item.get("quantity") or 0) < 1:
                    raise MarketplaceError("failed-precondition", "Product is not available. Decline the request instead.")
                cleaned, reserved = summarize_active_quotes(item.get("activeQuotes"), cur_ms, quote_id)
                available_stock = int(item["quantity"]) - reserved
                if available_stock < 1:
                    raise MarketplaceError("failed-precondition", "Insufficient uncommitted stock available for this quotation.")
                if qty_override is not None and qty_override > (sq.get("requestedQuantity") or 0):
                    raise MarketplaceError("invalid-argument", "Offered quantity cannot exceed requested quantity.")
                quoted_qty = min(int(sq["requestedQuantity"]), available_stock) if qty_override is None else qty_override
                if quoted_qty > available_stock:
                    raise MarketplaceError("failed-precondition", "Insufficient uncommitted stock available for this quotation.")
                quoted_unit_price = float(item["unitPrice"]) if price_override is None else price_override
                currency = currency_override or item.get("currency") or "INR"
                lead_time_days = int(item.get("leadTimeDays") or 0) if lead_override is None else lead_override
                subtotal_amount = round2(quoted_unit_price * quoted_qty)
                total_amount = round2(subtotal_amount + delivery_charges)
                cleaned[quote_id] = {"quantity": quoted_qty, "validUntilMs": valid_until_ms}
                tx.update(item_ref, {"activeQuotes": cleaned, "updatedAt": srv_now})
                update = {
                    "status": "issued",
                    "quotedUnitPrice": quoted_unit_price,
                    "quotedQuantity": quoted_qty,
                    "subtotalAmount": subtotal_amount,
                    "deliveryCharges": delivery_charges,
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
                s_update = {**update, "inventoryUnitPriceAtQuote": item["unitPrice"]}
                action = "quotation.issued"

            tx.update(s_ref, s_update)
            tx.update(b_ref, update)

            if has_linked and s_ord_snap and s_ord_snap.exists and b_ord_snap and b_ord_snap.exists:
                s_ord = s_ord_snap.to_dict() or {}
                b_ord = b_ord_snap.to_dict() or {}
                declined = decision == "decline"
                next_s_status = "rejected" if declined else "quotation_received"
                s_ord_patch: dict[str, Any] = {
                    "status": next_s_status,
                    "quotationStatus": "declined" if declined else "issued",
                    "supplierResponseStatus": "declined" if declined else "available",
                    "discoveryStatus": "declined" if declined else "quotation_received",
                    "respondedAt": srv_now,
                    "updatedAt": srv_now,
                    "statusHistory": append_status_history(
                        s_ord.get("statusHistory"),
                        next_s_status,
                        "supplier",
                        "Supplier declined quotation." if declined else "Supplier issued quotation.",
                        cur_ms,
                    ),
                }
                if not declined:
                    s_ord_patch.update({
                        "unitPrice": update["quotedUnitPrice"],
                        "quotedQuantity": update["quotedQuantity"],
                        "subtotalAmount": update["subtotalAmount"],
                        "deliveryCharges": update["deliveryCharges"],
                        "totalAmount": update["totalAmount"],
                        "currency": update["currency"],
                        "leadTimeDays": update["leadTimeDays"],
                        "validUntilMs": update["validUntilMs"],
                        "taxInfo": update["taxInfo"],
                        "termsAndConditions": update["termsAndConditions"],
                    })
                tx.update(s_order_ref, s_ord_patch)
                entries = b_ord.get("discoverySuppliers") or []
                next_entries = []
                for e in entries:
                    if e.get("supplierOrderId") != sq.get("supplierOrderId"):
                        next_entries.append(e)
                        continue
                    patched = {
                        **e,
                        "discoveryStatus": "declined" if declined else "quotation_received",
                        "supplierResponseStatus": "declined" if declined else "available",
                        "quotationId": quote_id,
                        "quotationStatus": "declined" if declined else "issued",
                        "respondedAtMs": cur_ms,
                    }
                    if not declined:
                        patched.update({
                            "quotedUnitPrice": update["quotedUnitPrice"],
                            "quotedQuantity": update["quotedQuantity"],
                            "deliveryCharges": update["deliveryCharges"],
                            "totalAmount": update["totalAmount"],
                            "currency": update["currency"],
                            "leadTimeDays": update["leadTimeDays"],
                            "validUntilMs": update["validUntilMs"],
                            "taxInfo": update["taxInfo"],
                            "termsAndConditions": update["termsAndConditions"],
                        })
                    next_entries.append(patched)
                next_b_status = compute_buyer_workflow_status(b_ord, next_entries)
                tx.update(b_order_ref, {
                    "discoverySuppliers": [sanitize_discovery_entry(e) for e in next_entries],
                    "status": next_b_status,
                    "statusHistory": append_status_history(
                        b_ord.get("statusHistory"),
                        next_b_status,
                        "supplier",
                        "Supplier declined quotation." if declined else "Supplier issued quotation.",
                        cur_ms,
                    ),
                    "updatedAt": srv_now,
                })

            a1_ref, a1_data = audit_entry(user.uid, actor_uid=user.uid, actor_role="supplier", action=action, resource_type="quotation", resource_id=quote_id)
            a2_ref, a2_data = audit_entry(sq["buyerUid"], actor_role="supplier", action="quotation.updated", resource_type="quotation", resource_id=quote_id)
            tx.create(a1_ref, a1_data)
            tx.create(a2_ref, a2_data)
            return {"success": True, "quoteId": quote_id, "status": update["status"]}

        return _tx(db.transaction())

    if idempotency_key is not None:
        idem_payload = {
            "quoteId": quote_id,
            "decision": decision,
            "unitPriceOverride": price_override,
            "offeredQuantityOverride": qty_override,
            "currencyOverride": currency_override,
            "deliveryCharges": delivery_charges,
            "taxInfo": tax_info,
            "termsAndConditions": terms,
            "validUntilMs": valid_until_ms,
            "notes": notes,
            "leadOverride": lead_override,
        }
        return with_idempotency(user, "quotation_respond", idempotency_key, idem_payload, _run_tx)
    return _run_tx()


def place_order(*, caller_uid: str | None, data: Any) -> dict[str, Any]:
    user = authorize_role(caller_uid, "orders:create", "buyer")
    validate_request_size(data or {}, 4000)
    obj = validate_object(data or {}, ["idempotencyKey", "quoteId", "quantity", "deliveryAddress", "buyerConfirmation"])
    if obj.get("buyerConfirmation") is not True:
        raise MarketplaceError("failed-precondition", "Explicit buyer confirmation is required.")
    key = required_string(obj.get("idempotencyKey"), "idempotencyKey", 128)
    quote_id = require_hex_id(obj.get("quoteId"), "quoteId")
    quantity = int_in_range(obj.get("quantity"), "quantity", 1, 1_000_000)
    delivery_address = required_string(obj.get("deliveryAddress"), "deliveryAddress", 500)
    consume_rate_limit(user.uid, user.role, "order_create")

    def _run():
        db = core.get_db()
        b_ref = tenant_doc(user.uid, "quotations", quote_id)
        order_id = deterministic_id(user.uid, "order", quote_id)

        @core.transactional
        def _tx(tx):
            b_snap = b_ref.get(transaction=tx)
            if not b_snap.exists:
                raise MarketplaceError("not-found", "Quotation not found.")
            bq = b_snap.to_dict() or {}
            s_ref = tenant_doc(bq["supplierUid"], "quotations", quote_id)
            item_ref = tenant_doc(bq["supplierUid"], "inventory", bq["itemId"])
            user_ref = db.collection("users").document(bq["supplierUid"])

            s_snap = s_ref.get(transaction=tx)
            i_snap = item_ref.get(transaction=tx)
            p_snap = user_ref.get(transaction=tx)
            p = p_snap.to_dict() if p_snap.exists else None
            item = i_snap.to_dict() if i_snap.exists else None

            cur_ms = now_ms()
            total_amount = evaluate_order(
                buyer_quote=bq,
                supplier_quote=s_snap.to_dict() if s_snap.exists else None,
                item=item,
                supplier_active=bool(p and p.get("role") == "supplier" and p.get("status") == "active" and p.get("uid") == bq["supplierUid"]),
                buyer_uid=user.uid,
                quantity=quantity,
                current_ms=cur_ms,
            )
            deliv = float(bq["deliveryCharges"]) if is_number(bq.get("deliveryCharges")) and float(bq["deliveryCharges"]) >= 0 else 0.0
            subtotal_amount = round2(float(bq["quotedUnitPrice"]) * quantity)
            cleaned, _ = summarize_active_quotes(item.get("activeQuotes") if item else None, cur_ms, quote_id)
            cleaned[quote_id] = {
                "quantity": quantity,
                "validUntilMs": max(int(bq.get("validUntilMs") or 0), cur_ms + 7 * 24 * 60 * 60 * 1000),
            }
            tx.update(item_ref, {"activeQuotes": cleaned, "updatedAt": core.server_timestamp()})
            order = {
                "orderId": order_id,
                "quoteId": quote_id,
                "itemId": bq["itemId"],
                "buyerUid": user.uid,
                "supplierUid": bq["supplierUid"],
                "productName": item["productName"],
                "partNumber": item["partNumber"],
                "brand": bq.get("brand") or item.get("brand") or "",
                "quantity": quantity,
                "unitPrice": bq["quotedUnitPrice"],
                "subtotalAmount": subtotal_amount,
                "deliveryCharges": deliv,
                "currency": bq["currency"],
                "totalAmount": total_amount,
                "leadTimeDays": bq.get("leadTimeDays"),
                "taxInfo": bq.get("taxInfo") or "",
                "termsAndConditions": bq.get("termsAndConditions") or "",
                "deliveryAddress": delivery_address,
                "status": "pending_supplier_acceptance",
                "paymentStatus": "not_started",
                "createdAt": core.server_timestamp(),
            }
            tx.create(tenant_doc(user.uid, "orders", order_id), {**order, "supplierCompanyName": bq.get("supplierCompanyName", "")})
            tx.create(tenant_doc(bq["supplierUid"], "orders", order_id), {**order, "buyerCompanyName": user.profile["companyName"]})
            mark = {"status": "ordered", "orderId": order_id}
            tx.update(b_ref, mark)
            tx.update(s_ref, mark)
            a1_ref, a1_data = audit_entry(user.uid, actor_uid=user.uid, actor_role="buyer", action="order.placed", resource_type="order", resource_id=order_id)
            a2_ref, a2_data = audit_entry(bq["supplierUid"], actor_role="buyer", action="order.received", resource_type="order", resource_id=order_id)
            tx.create(a1_ref, a1_data)
            tx.create(a2_ref, a2_data)
            return {
                "success": True,
                "orderId": order_id,
                "quoteId": quote_id,
                "quantity": quantity,
                "status": order["status"],
                "paymentStatus": order["paymentStatus"],
                "totalAmount": order["totalAmount"],
                "currency": order["currency"],
            }

        return _tx(db.transaction())

    return with_idempotency(user, "order_create", key, {"quoteId": quote_id, "quantity": quantity, "deliveryAddress": delivery_address}, _run)


def respond_to_order(*, caller_uid: str | None, data: Any) -> dict[str, Any]:
    user = authorize_role(caller_uid, "orders:respond", "supplier")
    validate_request_size(data or {}, 2000)
    obj = validate_object(data or {}, ["orderId", "decision", "reason", "supplierConfirmation"])
    if obj.get("supplierConfirmation") is not True:
        raise MarketplaceError("failed-precondition", "Explicit supplier confirmation is required.")
    order_id = require_hex_id(obj.get("orderId"), "orderId")
    decision = obj.get("decision")
    if decision not in ("accept", "reject"):
        raise MarketplaceError("invalid-argument", "Invalid decision.")
    reason = optional_string(obj.get("reason"), "reason", 500) or ""
    consume_rate_limit(user.uid, user.role, "order_respond")
    accept = decision == "accept"

    db = core.get_db()
    s_ref = tenant_doc(user.uid, "orders", order_id)
    cur_ms = now_ms()

    @core.transactional
    def _tx(tx):
        s_snap = s_ref.get(transaction=tx)
        if not s_snap.exists:
            audit_denied(user, "order", order_id)
            raise MarketplaceError("not-found", "Order not found.")
        order = s_snap.to_dict() or {}
        if order.get("supplierUid") != user.uid:
            raise MarketplaceError("permission-denied", "Not your order.")
        is_proc = bool(order.get("parentBuyerOrderId"))
        target = "confirmed" if accept else ("rejected" if is_proc else "rejected_by_supplier")
        if order.get("status") == target:
            return {"success": True, "orderId": order_id, "status": target}
        if order.get("status") not in ("pending_supplier_acceptance", "awaiting_approval"):
            raise MarketplaceError("failed-precondition", "Order is not awaiting supplier confirmation.")

        buyer_order_id = order.get("parentBuyerOrderId") or order_id
        item_ref = tenant_doc(user.uid, "inventory", order["itemId"])
        b_ref = tenant_doc(order["buyerUid"], "orders", buyer_order_id)
        i_snap = item_ref.get(transaction=tx)
        b_snap = b_ref.get(transaction=tx)
        b_order_data = b_snap.to_dict() if b_snap.exists else {}
        if not b_snap.exists or b_order_data.get("buyerUid") != order["buyerUid"] or (not is_proc and b_order_data.get("supplierUid") != user.uid):
            raise MarketplaceError("failed-precondition", "Order is inconsistent.")

        item = i_snap.to_dict() if i_snap.exists else None
        listing_ref = None
        listing_snap = None
        if item and item.get("listingId"):
            listing_ref = db.collection(LISTINGS_COLLECTION).document(item["listingId"])
            listing_snap = listing_ref.get(transaction=tx)

        cleaned, _ = summarize_active_quotes(item.get("activeQuotes") if item else None, cur_ms, order.get("quoteId"))
        if accept:
            if not item or item.get("status") != "active" or (item.get("quantity") or 0) < order["quantity"]:
                raise MarketplaceError("failed-precondition", "Insufficient stock.")
            left = int(item["quantity"]) - int(order["quantity"])
            tx.update(item_ref, {"quantity": left, "activeQuotes": cleaned, "updatedAt": core.server_timestamp()})
            if listing_snap and listing_snap.exists and listing_ref is not None:
                tx.update(listing_ref, {"availability": availability_from_quantity(left)})
        elif i_snap.exists and item and isinstance(item.get("activeQuotes"), dict) and order.get("quoteId") in item["activeQuotes"]:
            tx.update(item_ref, {"activeQuotes": cleaned, "updatedAt": core.server_timestamp()})

        note = "Supplier confirmed final order." if accept else f"Supplier rejected order: {reason}"[:180]
        update = {
            "status": target,
            "rejectionReason": "" if accept else reason,
            "respondedAt": core.server_timestamp(),
            "updatedAt": core.server_timestamp(),
            "supplierResponseStatus": "accepted" if accept else "rejected",
            "discoveryStatus": "confirmed" if accept else "declined",
            "statusHistory": append_status_history(order.get("statusHistory"), target, "supplier", note, cur_ms),
        }
        tx.update(s_ref, update)
        b_update = dict(update)
        if is_proc and isinstance(b_order_data.get("discoverySuppliers"), list):
            next_entries = []
            for e in b_order_data["discoverySuppliers"]:
                if e.get("supplierOrderId") != order_id:
                    next_entries.append(e)
                else:
                    next_entries.append(sanitize_discovery_entry({
                        **e,
                        "discoveryStatus": "confirmed" if accept else "declined",
                        "supplierResponseStatus": "accepted" if accept else "rejected",
                        "respondedAtMs": cur_ms,
                    }))
            b_update["discoverySuppliers"] = next_entries
            b_update["statusHistory"] = append_status_history(b_order_data.get("statusHistory"), target, "supplier", note, cur_ms)
        tx.update(b_ref, b_update)

        a1_ref, a1_data = audit_entry(user.uid, actor_uid=user.uid, actor_role="supplier", action="order.accepted" if accept else "order.rejected", resource_type="order", resource_id=order_id)
        a2_ref, a2_data = audit_entry(order["buyerUid"], actor_role="supplier", action="order.accepted" if accept else "order.rejected", resource_type="order", resource_id=buyer_order_id)
        tx.create(a1_ref, a1_data)
        tx.create(a2_ref, a2_data)
        return {"success": True, "orderId": order_id, "status": target}

    return _tx(db.transaction())


def list_tenant_records(*, caller_uid: str | None, data: Any) -> dict[str, Any]:
    obj = data or {}
    validate_request_size(obj, 1000)
    validate_object(obj, ["kind", "limit"])
    kind = obj.get("kind")
    if kind not in ("quotations", "orders"):
        raise MarketplaceError("invalid-argument", "Invalid kind.")
    user = require_permission(caller_uid, f"{kind}:read")
    limit = 25 if obj.get("limit") is None else int_in_range(obj.get("limit"), "limit", 1, 50)
    consume_rate_limit(user.uid, user.role, "record_list")

    snaps = list(tenant_col(user.uid, kind).stream())
    records = [sanitize_record(d.id, d.to_dict() or {}) for d in snaps]

    def _sort_ts(rec: dict[str, Any]) -> float:
        for k in ("createdAt", "requestDateMs", "updatedAt"):
            v = rec.get(k)
            if isinstance(v, (int, float)):
                return float(v)
        return 0.0

    records.sort(key=_sort_ts, reverse=True)
    return {"success": True, "records": records[:limit]}


def list_supplier_inventory(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = authorize_role(caller_uid, "inventory:manage", "supplier")
    obj = data or {}
    validate_request_size(obj, 1000)
    validate_object(obj, ["limit"])
    limit = 100 if obj.get("limit") is None else int_in_range(obj.get("limit"), "limit", 1, 200)
    consume_rate_limit(user.uid, user.role, "inventory_list")

    snaps = list(tenant_col(user.uid, "inventory").stream())
    records = [sanitize_record(d.id, d.to_dict() or {}) for d in snaps]

    def _sort_ts(rec: dict[str, Any]) -> float:
        for k in ("updatedAt", "createdAt"):
            v = rec.get(k)
            if isinstance(v, (int, float)):
                return float(v)
        return 0.0

    records.sort(key=_sort_ts, reverse=True)
    return {"success": True, "records": records[:limit]}


def search_my_inventory(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = authorize_role(caller_uid, "inventory:manage", "supplier")
    obj = data or {}
    validate_request_size(obj, 2000)
    validate_object(obj, ["partNumber", "machineModel", "keywords", "limit"])
    part_number = optional_string(obj.get("partNumber"), "partNumber", 80)
    machine_model = optional_string(obj.get("machineModel"), "machineModel", 80)
    keywords = optional_string(obj.get("keywords"), "keywords", 200)
    limit = 10 if obj.get("limit") is None else int_in_range(obj.get("limit"), "limit", 1, 20)
    if not part_number and not machine_model and not keywords:
        raise MarketplaceError("invalid-argument", "Provide a part number, machine model, or search keywords.")
    consume_rate_limit(user.uid, user.role, "supplier_inventory_search")

    snaps = list(query_where(tenant_col(user.uid, "inventory"), "status", "==", "active").limit(200).stream())
    code = normalize_code(part_number) if part_number else ""
    model_code = normalize_code(machine_model) if machine_model else ""
    terms = tokenize(keywords or "", 10)
    records = []
    for doc in snaps:
        item = doc.to_dict() or {}
        models = item.get("compatibleModels") if isinstance(item.get("compatibleModels"), list) else []
        part_match = bool(code and normalize_code(item.get("partNumber")) == code)
        model_match = bool(model_code and any(normalize_code(m) == model_code for m in models))
        text = " ".join([
            str(item.get("productName", "")),
            str(item.get("partNumber", "")),
            str(item.get("brand", "")),
            str(item.get("category", "")),
            str(item.get("specifications", "")),
            " ".join(str(m) for m in models),
        ]).lower()
        kw_match = bool(terms and any(t in text for t in terms))
        if part_match or model_match or kw_match:
            records.append({
                "itemId": doc.id,
                "productName": item.get("productName"),
                "partNumber": item.get("partNumber"),
                "brand": item.get("brand"),
                "category": item.get("category"),
                "exactQuantity": item.get("quantity"),
                "unitPrice": item.get("unitPrice"),
                "currency": item.get("currency"),
                "grade": item.get("grade"),
                "leadTimeDays": item.get("leadTimeDays"),
                "specifications": item.get("specifications"),
                "compatibleModels": models,
                "listed": item.get("listed") is True,
            })
        if len(records) >= limit:
            break
    return {"success": True, "records": records, "informationSource": "supplier_private_inventory"}
