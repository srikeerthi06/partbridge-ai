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

def _call(name: str, payload: dict[str, Any]) -> dict[str, Any]:
    token = _id_token.get()
    if not token:
        return {"success": False, "error": "Authenticated user context is missing."}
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
        response.raise_for_status()
        body = response.json()
        result = body.get("result")
        if not isinstance(result, dict):
            return {"success": False, "error": "Marketplace returned an invalid response."}
        return result
    except requests.RequestException:
        # Never include tokens, headers, or raw provider errors in model context.
        return {"success": False, "error": "Marketplace service is temporarily unavailable."}

def search_catalogue(part_number: str = "", machine_model: str = "", brand: str = "", keywords: str = "") -> dict:
    """Search the public spare-parts catalogue. Available only to authenticated buyers."""
    payload = {k: v for k, v in {"partNumber": part_number, "machineModel": machine_model, "brand": brand, "keywords": keywords}.items() if v}
    return _call("searchCatalogue", payload)

def search_own_inventory(part_number: str = "", keywords: str = "") -> dict:
    """Search only the authenticated supplier's own private stock and pricing."""
    payload = {k: v for k, v in {"partNumber": part_number, "keywords": keywords}.items() if v}
    return _call("searchMyInventory", payload)

def respond_to_supplier_quotation(quote_id: str, decision: str, notes: str = "", lead_time_days: int = 0) -> dict:
    """Supplier action: issue or decline a quote. Backend checks supplier ownership and current stock."""
    payload: dict[str, Any] = {"quoteId": quote_id, "decision": decision}
    if notes:
        payload["notes"] = notes
    if lead_time_days:
        payload["leadTimeDays"] = lead_time_days
    return _call("respondToQuotation", payload)

def list_my_quotations_and_orders(kind: str) -> dict:
    """List only the signed-in tenant's own quotations or orders."""
    return _call("listTenantRecords", {"kind": kind, "limit": 20})
