"""Secure ADK tools. Marketplace data is accessed only through Node callables."""
from __future__ import annotations

import contextvars
import os
from typing import Any

import requests

_id_token: contextvars.ContextVar[str | None] = contextvars.ContextVar("firebase_id_token", default=None)

def set_request_token(token: str):
    return _id_token.set(token)

def reset_request_token(handle) -> None:
    _id_token.reset(handle)

def _verify_context_token(token: str) -> dict[str, Any]:
    """Decode the caller's Firebase ID token strictly on the server."""
    from firebase_admin import auth as firebase_auth
    check_revoked = not bool(os.getenv("FIREBASE_AUTH_EMULATOR_HOST"))
    return firebase_auth.verify_id_token(token, check_revoked=check_revoked)


def _call_python_backend(name: str, payload: dict[str, Any], token: str, *, internal_authorized: bool = False) -> dict[str, Any]:
    from .marketplace import MarketplaceError, execute_rpc

    try:
        decoded = _verify_context_token(token)
        uid = decoded.get("uid") or decoded.get("sub")
        if not uid:
            return {"success": False, "error": "Authenticated user session is invalid or expired."}
        return execute_rpc(
            name,
            payload,
            caller_uid=str(uid),
            caller_email=decoded.get("email"),
            email_verified=decoded.get("email_verified") is True,
            internal_authorized=internal_authorized,
        )
    except MarketplaceError as exc:
        code_messages = {
            "invalid-argument": "Invalid search or request parameters.",
            "unauthenticated": "Authenticated user session is invalid or expired.",
            "permission-denied": "This marketplace action is not permitted for your account.",
            "not-found": "The requested marketplace record was not found.",
            "resource-exhausted": "Too many marketplace requests. Please wait a moment.",
        }
        return {"success": False, "error": code_messages.get(exc.code, exc.message)}
    except Exception:
        return {"success": False, "error": "Marketplace service is temporarily unavailable."}


def _call(name: str, payload: dict[str, Any]) -> dict[str, Any]:
    token = _id_token.get()
    if not token:
        return {"success": False, "error": "Authenticated user context is missing."}
    from .marketplace import should_use_python_marketplace_backend

    if should_use_python_marketplace_backend():
        return _call_python_backend(name, payload, token)

    project = os.getenv("FIREBASE_PROJECT_ID", "partbridge-ai")
    emulator = os.getenv("FIREBASE_FUNCTIONS_EMULATOR", "").strip()
    if emulator:
        base = emulator.rstrip("/") + f"/{project}/asia-south1"
    else:
        base = f"https://asia-south1-{project}.cloudfunctions.net"
    try:
        response = requests.post(
            f"{base}/{name}",
            json={"data": payload},
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            timeout=20,
        )
        if response.status_code >= 400:
            error_messages = {
                400: "Invalid search or request parameters.",
                401: "Authenticated user session is invalid or expired.",
                403: "This marketplace action is not permitted for your account.",
                404: "The requested marketplace record was not found.",
                429: "Too many marketplace requests. Please wait a moment.",
            }
            return {
                "success": False,
                "error": error_messages.get(
                    response.status_code,
                    "Marketplace service is temporarily unavailable.",
                ),
            }
        body = response.json()
        result = body.get("result")
        if not isinstance(result, dict):
            return {"success": False, "error": "Marketplace returned an invalid response."}
        return result
    except (requests.RequestException, ValueError):
        # Never include tokens, headers, or raw provider errors in model context.
        return {"success": False, "error": "Marketplace service is temporarily unavailable."}

def _clean_text_arg(value: Any) -> str:
    if isinstance(value, list):
        return " ".join(str(x).strip() for x in value if x is not None).strip()
    return str(value or "").strip()


def _enrich_inventory_defaults(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Make absent optional commercial terms explicit so LLMs never infer e.g. grade as warranty."""
    enriched: list[dict[str, Any]] = []
    for item in records:
        if not isinstance(item, dict):
            continue
        copy = dict(item)
        if not copy.get("warranty"):
            copy["warranty"] = "unknown"
        if copy.get("moq") is None:
            copy["moq"] = "unknown"
        enriched.append(copy)
    return enriched

def search_catalogue(part_number: str = "", machine_model: str = "", brand: str = "", keywords: str = "") -> dict:
    """Search the public spare-parts catalogue. Available only to authenticated buyers.

    Args:
        part_number: Exact or partial spare-part number (e.g. '6205-2RS').
        machine_model: Machine or equipment model code (e.g. 'HAAS-VF2').
        brand: Manufacturer or brand name (e.g. 'SKF').
        keywords: General spare-part terms or category words.
    """
    raw = {
        "partNumber": _clean_text_arg(part_number),
        "machineModel": _clean_text_arg(machine_model),
        "brand": _clean_text_arg(brand),
        "keywords": _clean_text_arg(keywords),
    }
    payload = {k: v for k, v in raw.items() if v}
    if not payload:
        return {
            "success": False,
            "error": "Provide at least one search term (part_number, machine_model, brand, or keywords).",
        }
    return _call("searchCatalogue", payload)

def search_own_inventory(part_number: str = "", machine_model: str = "", keywords: str = "") -> dict:
    """Search only the authenticated supplier's own private stock and pricing.

    Args:
        part_number: Exact or partial part number (e.g. '7008C-2RZ-HQ1').
        machine_model: Compatible machine model (e.g. 'HAAS-VF2').
        keywords: Product name, brand, category, or specification keywords.
    """
    raw = {
        "partNumber": _clean_text_arg(part_number),
        "machineModel": _clean_text_arg(machine_model),
        "keywords": _clean_text_arg(keywords),
    }
    payload = {k: v for k, v in raw.items() if v}
    if not payload:
        return list_own_inventory()
    result = _call("searchMyInventory", payload)
    if result.get("success") and isinstance(result.get("records"), list):
        result = dict(result)
        result["records"] = _enrich_inventory_defaults(result["records"])
    return result


def list_own_inventory(low_stock_only: bool = False, limit: int = 50) -> dict:
    """List only the authenticated supplier's active private inventory items.

    Args:
        low_stock_only: When True, return only active items with quantity <= 5.
        limit: Maximum records to fetch (1 to 100).
    """
    safe_limit = max(1, min(int(limit), 100))
    result = _call("listSupplierInventory", {"limit": safe_limit})
    if not result.get("success"):
        return result
    records = result.get("records") or []
    active = [item for item in records if item.get("status") == "active"]
    if low_stock_only:
        active = [item for item in active if isinstance(item.get("quantity"), (int, float)) and item["quantity"] <= 5]
    return {
        "success": True,
        "informationSource": "supplier_private_inventory",
        "lowStockOnly": low_stock_only,
        "records": _enrich_inventory_defaults(active),
    }

def prepare_quotation_draft(quote_id: str) -> dict:
    """Prepare an advisory quotation draft for a supplier's incoming RFQ using live own inventory.

    Does NOT submit or commit any quotation; the supplier must explicitly review and submit in the UI.

    Args:
        quote_id: The 32-character hexadecimal quotation request ID belonging to the supplier.
    """
    clean_id = (quote_id or "").strip()
    if len(clean_id) != 32 or not all(c in "0123456789abcdef" for c in clean_id.lower()):
        return {"success": False, "error": "Provide a valid 32-character quotation request ID."}

    quotes_res = _call("listTenantRecords", {"kind": "quotations", "limit": 50})
    if not quotes_res.get("success"):
        return quotes_res
    records = quotes_res.get("records") or []
    quote_req = next(
        (r for r in records if r.get("quoteId") == clean_id or r.get("id") == clean_id),
        None,
    )
    if not quote_req:
        return {"success": False, "error": "Quotation request not found for your supplier account."}

    inv_res = _call("listSupplierInventory", {"limit": 100})
    if not inv_res.get("success"):
        return inv_res
    inv_records = inv_res.get("records") or []
    item = next(
        (
            r for r in inv_records
            if r.get("status") == "active"
            and (
                (quote_req.get("itemId") and (r.get("itemId") == quote_req.get("itemId") or r.get("id") == quote_req.get("itemId")))
                or (quote_req.get("partNumber") and r.get("partNumber") == quote_req.get("partNumber"))
            )
        ),
        None,
    )

    requested_qty = quote_req.get("requestedQuantity") or 0
    if not item:
        return {
            "success": True,
            "informationSource": "supplier_private_inventory",
            "requiresExplicitSubmission": True,
            "quoteId": clean_id,
            "requestStatus": quote_req.get("status"),
            "productName": quote_req.get("productName"),
            "partNumber": quote_req.get("partNumber"),
            "requestedQuantity": requested_qty,
            "stockSufficient": False,
            "availableForQuote": 0,
            "draftNote": "No matching active inventory item found. Consider declining or updating your inventory.",
        }

    raw_qty = int(item.get("quantity") or 0)
    active_quotes = item.get("activeQuotes") or {}
    reserved = 0
    if isinstance(active_quotes, dict):
        import time as _time
        now_ms = int(_time.time() * 1000)
        for qid, entry in active_quotes.items():
            if qid == clean_id or not isinstance(entry, dict):
                continue
            if (entry.get("validUntilMs") or 0) > now_ms:
                reserved += int(entry.get("quantity") or 0)
    available_for_quote = max(0, raw_qty - reserved)
    suggested_qty = min(requested_qty, available_for_quote) if requested_qty > 0 else available_for_quote

    return {
        "success": True,
        "informationSource": "supplier_private_inventory",
        "requiresExplicitSubmission": True,
        "quoteId": clean_id,
        "requestStatus": quote_req.get("status"),
        "buyerCompanyName": quote_req.get("buyerCompanyName"),
        "productName": item.get("productName"),
        "partNumber": item.get("partNumber"),
        "requestedQuantity": requested_qty,
        "currentStock": raw_qty,
        "reservedInOtherActiveQuotes": reserved,
        "availableForQuote": available_for_quote,
        "stockSufficient": available_for_quote >= requested_qty and available_for_quote > 0,
        "suggestedOfferedQuantity": suggested_qty,
        "suggestedUnitPrice": item.get("unitPrice"),
        "currency": item.get("currency") or "INR",
        "suggestedLeadTimeDays": item.get("leadTimeDays") or 0,
        "deliveryLocation": quote_req.get("deliveryLocation"),
        "requiredByDate": quote_req.get("requiredByDate"),
        "requirementSummary": quote_req.get("requirementSummary"),
        "advisoryNotice": "Draft only. Review unit price, quantity, delivery charges, tax, terms, and validity, then submit explicitly in the Quotations page.",
    }


def respond_to_supplier_quotation(quote_id: str, decision: str, notes: str = "", lead_time_days: int = 0) -> dict:
    """Deprecated for autonomous agent calls: quotations require explicit UI confirmation."""
    return {
        "success": False,
        "error": "Explicit supplier confirmation in the Quotations interface is required before submitting or declining a quotation.",
    }

def list_my_quotations_and_orders(kind: str) -> dict:
    """List only the signed-in tenant's own quotations or orders."""
    return _call("listTenantRecords", {"kind": kind, "limit": 20})


def list_incoming_supplier_calls(limit: int = 20) -> dict:
    """List only the authenticated supplier's own incoming AI call enquiries (tenant-isolated on backend).

    Args:
        limit: Maximum call records to fetch (1 to 50).
    """
    safe_limit = max(1, min(int(limit), 50))
    res = _call("listSupplierCalls", {"limit": safe_limit})
    if not res.get("success"):
        return res
    return {
        "success": True,
        "informationSource": "supplier_incoming_calls",
        "calls": res.get("calls") or [],
    }
