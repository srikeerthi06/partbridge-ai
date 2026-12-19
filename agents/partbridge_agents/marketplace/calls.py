"""Supplier AI voice call consent, batches, order call tracking, and internal telephony RPCs."""
from __future__ import annotations

import hashlib
import os
import re
from typing import Any

from . import core
from .core import (
    LISTINGS_COLLECTION,
    MarketplaceError,
    append_status_history,
    audit_denied,
    audit_entry,
    compute_buyer_workflow_status,
    constant_time_equal,
    consume_rate_limit,
    deterministic_id,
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
    require_permission,
    required_string,
    round2,
    sanitize_discovery_entry,
    tenant_col,
    tenant_doc,
    tokenize,
    ts_to_ms,
    validate_enum,
    validate_object,
    validate_phone,
    validate_request_size,
    with_idempotency,
    write_audit_log,
)

POLICY_VERSION = "2026-stage10-v1"
CALL_LANGUAGES = ("mr-IN", "te-IN", "en-IN", "hi-IN")
CALL_MODES = ("mock_demo", "real_test")
CALL_STATUSES = (
    "queued",
    "initiating",
    "ringing",
    "connected",
    "completed",
    "no_answer",
    "busy",
    "rejected",
    "failed",
    "cancelled",
)
TERMINAL_STATUSES = ("completed", "no_answer", "busy", "rejected", "failed", "cancelled")
RETRYABLE_CALL_STATUSES = ("failed", "no_answer", "busy", "cancelled")
MAX_ORDER_CALL_ATTEMPTS = 3
CALL_INDEX_COLLECTION = "_telephony_call_index"
WEBHOOK_DEDUP_COLLECTION = "_security_webhook_events"
CONCURRENCY_COLLECTION = "_telephony_concurrency"
LEASE_TTL_MS = 15 * 60 * 1000
GLOBAL_MAX_CONCURRENT_CALLS = 10


def _mask_phone(phone: Any) -> str:
    if not isinstance(phone, str) or len(phone) < 6:
        return "Verified"
    prefix = "+91 " if phone.startswith("+91") else f"{phone[:3]} "
    return f"{prefix}••••••{phone[-4:]}"


def _normalize_and_validate_phone(raw: Any) -> str:
    if not isinstance(raw, str):
        raise MarketplaceError("invalid-argument", "A valid phone number is required.")
    cleaned = re.sub(r"[\s()-]", "", raw.strip())
    if re.match(r"^[6-9]\d{9}$", cleaned):
        cleaned = f"+91{cleaned}"
    return validate_phone(cleaned)


def _get_allowlisted_test_number() -> str | None:
    raw = os.getenv("TEST_CALL_ALLOWLIST_NUMBER", "").strip()
    if not raw:
        return None
    cleaned = re.sub(r"[\s()-]", "", raw)
    if re.match(r"^[6-9]\d{9}$", cleaned):
        cleaned = f"+91{cleaned}"
    try:
        return validate_phone(cleaned)
    except MarketplaceError:
        return None


def _get_real_test_call_readiness() -> dict[str, Any]:
    allowlist_phone = _get_allowlisted_test_number()
    has_omni_key = bool((os.getenv("OMNIDIMENSION_API_KEY") or os.getenv("OMNIDIM_API_KEY") or "").strip())
    has_omni_agent = bool((os.getenv("OMNIDIMENSION_AGENT_ID") or os.getenv("OMNIDIM_AGENT_ID") or "").strip())
    miss_omni = [k for k, ok in (("OMNIDIMENSION_API_KEY", has_omni_key), ("OMNIDIMENSION_AGENT_ID", has_omni_agent)) if not ok]
    miss_exo = [k for k in ("EXOTEL_ACCOUNT_SID", "EXOTEL_API_KEY", "EXOTEL_API_TOKEN", "EXOTEL_EXOPHONE", "EXOTEL_VOICEBOT_APP_ID") if not os.getenv(k, "").strip()]
    miss_tw = [k for k in ("TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_PHONE_NUMBER") if not os.getenv(k, "").strip()]
    pref = os.getenv("PARTBRIDGE_REAL_TEST_PROVIDER", "").strip().lower()

    provider_name = None
    provider_ready = False
    missing_reqs: list[str] = []
    if pref == "omnidimension":
        provider_ready = not miss_omni
        provider_name = "omnidimension" if provider_ready else None
        if not provider_ready:
            missing_reqs.append(f"OmniDimension credentials missing: {', '.join(miss_omni)}")
    elif pref == "exotel":
        provider_ready = not miss_exo
        provider_name = "exotel" if provider_ready else None
        if not provider_ready:
            missing_reqs.append(f"Exotel credentials/number missing: {', '.join(miss_exo)}")
    elif pref == "twilio":
        provider_ready = not miss_tw
        provider_name = "twilio" if provider_ready else None
        if not provider_ready:
            missing_reqs.append(f"Twilio credentials/number missing: {', '.join(miss_tw)}")
    elif not miss_omni:
        provider_name, provider_ready = "omnidimension", True
    elif not miss_exo:
        provider_name, provider_ready = "exotel", True
    elif not miss_tw:
        provider_name, provider_ready = "twilio", True
    else:
        missing_reqs.append(
            f"Live provider credentials missing (OmniDimension requires {', '.join(miss_omni)}; "
            f"Exotel requires {', '.join(miss_exo)}; Twilio requires {', '.join(miss_tw)})."
        )

    if not allowlist_phone:
        missing_reqs.append("Backend env TEST_CALL_ALLOWLIST_NUMBER is not configured.")

    return {
        "allowlistPhone": allowlist_phone,
        "allowlistConfigured": bool(allowlist_phone),
        "maskedAllowlistPhone": _mask_phone(allowlist_phone) if allowlist_phone else "Not configured",
        "providerReady": provider_ready,
        "providerName": provider_name,
        "omniDimensionReady": not miss_omni,
        "missingRequirements": missing_reqs,
    }


def _assert_calling_hours_allowed(call_mode: str, current_ms: int | None = None) -> None:
    if call_mode != "real_test":
        return
    if os.getenv("ALLOW_OUTSIDE_CALL_HOURS", "").strip() == "true":
        return
    ts = now_ms() if current_ms is None else current_ms
    ist_hour = ((ts // 1000) + 330 * 60) // 3600 % 24
    if ist_hour < 9 or ist_hour >= 20:
        raise MarketplaceError("failed-precondition", "Real supplier voice calls are allowed only between 09:00 and 20:00 IST.")


def _derive_processing_status(status: str) -> str:
    if status == "queued":
        return "waiting_dispatch"
    if status in ("initiating", "ringing", "connected"):
        return "in_progress"
    if status == "completed":
        return "completed"
    if status in ("failed", "no_answer", "busy"):
        return "retry_required"
    if status in ("rejected", "cancelled"):
        return "closed"
    return "waiting_dispatch"


def _resolve_safe_agent_ref(provider_mode: str) -> str:
    if provider_mode == "omnidimension":
        aid = (os.getenv("OMNIDIMENSION_AGENT_ID") or os.getenv("OMNIDIM_AGENT_ID") or "").strip()
        return f"omnidimension:{aid}" if aid else "omnidimension:agent"
    if provider_mode == "exotel":
        return "exotel:voicebot"
    if provider_mode == "twilio":
        return "twilio:voice"
    return "mock_demo:simulated_agent"


def _evaluate_supplier_call_eligibility(supplier: dict[str, Any] | None) -> dict[str, Any]:
    if not supplier:
        return {
            "eligible": False,
            "phone": None,
            "issueCode": "supplier_unavailable",
            "reason": "Supplier account is unavailable.",
            "actionRequired": "Select an active verified supplier listing.",
        }
    consent = supplier.get("aiCallConsent")
    opted_in = isinstance(consent, dict) and consent.get("optedIn") is True
    try:
        clean_phone = _normalize_and_validate_phone(supplier.get("phone"))
    except MarketplaceError:
        clean_phone = None

    if not opted_in and not clean_phone:
        return {
            "eligible": False,
            "phone": None,
            "issueCode": "missing_opt_in_and_phone",
            "reason": "Supplier has not opted in to AI voice calls and has not verified an E.164 phone number (+country code).",
            "actionRequired": "Supplier must verify an E.164 phone number and enable AI Voice Call Consent in Supplier Dashboard or Settings.",
        }
    if not opted_in:
        return {
            "eligible": False,
            "phone": None,
            "issueCode": "missing_opt_in",
            "reason": "Supplier has not opted in to AI voice calls.",
            "actionRequired": "Supplier must explicitly opt in under Supplier Dashboard or Settings -> AI Voice Call Consent.",
        }
    if not clean_phone:
        return {
            "eligible": False,
            "phone": None,
            "issueCode": "invalid_phone",
            "reason": "Supplier phone number is not in verified E.164 format.",
            "actionRequired": "Supplier must save a valid E.164 phone number (e.g. +919876543210) in Settings.",
        }
    return {"eligible": True, "phone": clean_phone, "issueCode": "eligible", "reason": None, "actionRequired": None}


def _safe_call_view(data: dict[str, Any]) -> dict[str, Any]:
    status = data.get("status") or "queued"
    return {
        "callId": data.get("callId"),
        "batchId": data.get("batchId"),
        "sessionId": data.get("sessionId") or None,
        "listingId": data.get("listingId"),
        "parentBuyerOrderId": data.get("parentBuyerOrderId") or None,
        "buyerOrderRef": data.get("buyerOrderRef") or None,
        "supplierOrderId": data.get("supplierOrderId") or None,
        "supplierOrderRef": data.get("supplierOrderRef") or None,
        "supplierCompanyName": data.get("supplierCompanyName") or None,
        "buyerCompanyName": data.get("buyerCompanyName") or None,
        "maskedPhone": data.get("maskedPhone") or None,
        "productName": data.get("productName", ""),
        "partNumber": data.get("partNumber", ""),
        "brand": data.get("brand") or "",
        "machineModel": data.get("machineModel") or "",
        "quantity": data.get("quantity", 1),
        "language": data.get("language", "mr-IN"),
        "mode": data.get("mode") or "mock_demo",
        "callMode": data.get("callMode") or ("real_test" if data.get("isDemoMode") is False else "mock_demo"),
        "isDemoMode": data.get("isDemoMode") is not False,
        "simulatedWithoutConsent": data.get("simulatedWithoutConsent") is True,
        "consentStatus": data.get("consentStatus") or "opted_in",
        "status": status,
        "processingStatus": data.get("processingStatus") or _derive_processing_status(status),
        "errorStatus": data.get("errorStatus") or "",
        "agentRef": data.get("agentRef") or "",
        "durationSeconds": data.get("durationSeconds") or 0,
        "attempts": data.get("attempts") or 0,
        "initiatedAtMs": data.get("initiatedAtMs"),
        "completedAtMs": data.get("completedAtMs"),
        "informationSource": data.get("informationSource") or "phone_call_unconfirmed",
        "callSummary": data.get("callSummary") or "",
        "extracted": data.get("extracted"),
        "transcript": data.get("transcript"),
        "transcriptAvailable": data.get("transcriptAvailable") is True,
        "createdAtMs": data.get("createdAtMs") or 0,
    }


def _sanitize_extracted_call_data(raw: Any) -> dict[str, Any] | None:
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise MarketplaceError("invalid-argument", "Invalid extracted details.")
    total_est = round2(float(raw["totalEstimatedPrice"])) if is_number(raw.get("totalEstimatedPrice")) and float(raw["totalEstimatedPrice"]) >= 0 else None
    unit_price = round2(float(raw["unitPrice"])) if is_number(raw.get("unitPrice")) and float(raw["unitPrice"]) > 0 else None
    deliv_charges = round2(float(raw["deliveryCharges"])) if is_number(raw.get("deliveryCharges")) and float(raw["deliveryCharges"]) >= 0 else None
    return {
        "requestedPartNumber": optional_string(raw.get("requestedPartNumber"), "requestedPartNumber", 80) or "unknown",
        "compatibleModels": optional_string(raw.get("compatibleModels"), "compatibleModels", 200) or "unknown",
        "availability": optional_string(raw.get("availability"), "availability", 60) or "unknown",
        "availableQuantity": raw["availableQuantity"] if is_int(raw.get("availableQuantity")) and raw["availableQuantity"] >= 0 else None,
        "partGrade": optional_string(raw.get("partGrade"), "partGrade", 60) or "unknown",
        "condition": optional_string(raw.get("condition"), "condition", 60) or "unknown",
        "unitPrice": unit_price,
        "currency": optional_string(raw.get("currency"), "currency", 10) or "INR",
        "bulkPricing": optional_string(raw.get("bulkPricing"), "bulkPricing", 160) or "unknown",
        "moq": raw["moq"] if is_int(raw.get("moq")) and raw["moq"] >= 1 else None,
        "deliveryTimeDays": raw["deliveryTimeDays"] if is_int(raw.get("deliveryTimeDays")) and raw["deliveryTimeDays"] >= 0 else None,
        "deliveryCharges": deliv_charges,
        "totalEstimatedPrice": total_est,
        "taxInfo": optional_string(raw.get("taxInfo"), "taxInfo", 120) or "unknown",
        "warranty": optional_string(raw.get("warranty"), "warranty", 160) or "unknown",
        "returnPolicy": optional_string(raw.get("returnPolicy"), "returnPolicy", 160) or "unknown",
        "paymentTerms": optional_string(raw.get("paymentTerms"), "paymentTerms", 160) or "unknown",
        "deliveryEstimate": optional_string(raw.get("deliveryEstimate"), "deliveryEstimate", 160) or "unknown",
        "supplierDecision": optional_string(raw.get("supplierDecision"), "supplierDecision", 60) or "unknown",
        "validityNote": optional_string(raw.get("validityNote"), "validityNote", 120) or "",
        "supplierNotes": optional_string(raw.get("supplierNotes"), "supplierNotes", 500) or "",
        "supplierRemarks": optional_string(raw.get("supplierRemarks"), "supplierRemarks", 500) or "",
        "informationSource": "phone_call_unconfirmed",
    }


def _sync_order_call_state_tx(
    tx,
    *,
    b_order_ref,
    b_order_snap,
    s_order_ref,
    s_order_snap,
    supplier_order_id: str,
    existing_call: dict[str, Any],
    status: str,
    processing_status: str,
    error_status: str,
    attempts: int,
    duration_seconds: int,
    initiated_at_ms: int | None,
    completed_at_ms: int | None,
    call_summary: str,
    extracted: dict[str, Any] | None,
    transcript: str | None,
    transcript_available: bool,
    session_id: str,
    agent_ref: str,
    cur_ms: int,
) -> None:
    is_terminal = status in TERMINAL_STATUSES
    completed_with_reply = status == "completed"
    ext_decision = str((extracted or {}).get("supplierDecision") or "").lower()
    ext_avail = str((extracted or {}).get("availability") or "").lower()
    declined_on_call = ext_decision == "declined" or ext_avail == "out_of_stock"

    if s_order_snap and s_order_snap.exists and (s_order_snap.to_dict() or {}).get("supplierUid") == existing_call["supplierUid"]:
        s_order = s_order_snap.to_dict() or {}
        s_patch: dict[str, Any] = {
            "callId": existing_call["callId"],
            "callBatchId": existing_call["batchId"],
            "callStatus": status,
            "callProcessingStatus": processing_status,
            "callErrorStatus": error_status,
            "callAttemptCount": attempts,
            "callDurationSeconds": duration_seconds,
            "callDateMs": initiated_at_ms or s_order.get("callDateMs") or cur_ms,
            "callCompletedAtMs": completed_at_ms or s_order.get("callCompletedAtMs"),
            "callSummary": call_summary,
            "callExtracted": extracted,
            "callTranscript": transcript,
            "callTranscriptAvailable": transcript_available,
            "callSessionId": session_id,
            "callAgentRef": agent_ref,
            "callInformationSource": "phone_call_unconfirmed",
            "updatedAt": core.server_timestamp(),
        }
        if completed_with_reply and s_order.get("status") in ("request_submitted", "supplier_contacted"):
            s_patch.update({
                "status": "supplier_responded",
                "discoveryStatus": "responded",
                "supplierResponseStatus": "unavailable" if declined_on_call else "available",
                "respondedAt": core.server_timestamp(),
                "statusHistory": append_status_history(
                    s_order.get("statusHistory"),
                    "supplier_responded",
                    "ai_voice_call",
                    "AI call completed: supplier reported stock unavailable/declined." if declined_on_call else "AI call completed: recorded supplier advisory response.",
                    cur_ms,
                ),
            })
        tx.update(s_order_ref, s_patch)

    if b_order_snap and b_order_snap.exists and (b_order_snap.to_dict() or {}).get("buyerUid") == existing_call["buyerUid"]:
        b_order = b_order_snap.to_dict() or {}
        next_entries = []
        for entry in (b_order.get("discoverySuppliers") or []):
            if entry.get("supplierOrderId") != supplier_order_id:
                next_entries.append(entry)
                continue
            nxt = {
                **entry,
                "callId": existing_call["callId"],
                "callBatchId": existing_call["batchId"],
                "callStatus": status,
                "callProcessingStatus": processing_status,
                "callErrorStatus": error_status,
                "callAttemptCount": attempts,
                "callDurationSeconds": duration_seconds,
                "callDateMs": initiated_at_ms or entry.get("callDateMs") or cur_ms,
                "callCompletedAtMs": completed_at_ms or entry.get("callCompletedAtMs"),
                "callSummary": call_summary,
                "callExtracted": extracted,
                "callTranscript": transcript,
                "callTranscriptAvailable": transcript_available,
                "callAgentRef": agent_ref,
                "callInformationSource": "phone_call_unconfirmed",
            }
            if completed_with_reply and entry.get("discoveryStatus") in ("matched", "contacted"):
                nxt["discoveryStatus"] = "responded"
                nxt["supplierResponseStatus"] = "unavailable" if declined_on_call else "available"
                nxt["respondedAtMs"] = entry.get("respondedAtMs") or cur_ms
            elif status == "initiating" and entry.get("discoveryStatus") == "matched":
                nxt["discoveryStatus"] = "contacted"
                nxt["contactedAtMs"] = entry.get("contactedAtMs") or cur_ms
            next_entries.append(nxt)
        next_buyer_status = compute_buyer_workflow_status(b_order, next_entries)
        b_patch: dict[str, Any] = {
            "discoverySuppliers": [sanitize_discovery_entry(e) for e in next_entries],
            "status": next_buyer_status,
            "updatedAt": core.server_timestamp(),
        }
        if next_buyer_status != b_order.get("status") and is_terminal:
            b_patch["statusHistory"] = append_status_history(
                b_order.get("statusHistory"),
                next_buyer_status,
                "ai_voice_call",
                "Supplier AI voice call response recorded.",
                cur_ms,
            )
        tx.update(b_order_ref, b_patch)


def get_supplier_call_consent(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "calls:consent")
    consume_rate_limit(user.uid, user.role, "record_list")
    consent = user.profile.get("aiCallConsent") or {}
    valid_phone = False
    masked_phone = "Unverified"
    try:
        clean = _normalize_and_validate_phone(user.profile.get("phone"))
        valid_phone = True
        masked_phone = _mask_phone(clean)
    except MarketplaceError:
        pass
    return {
        "success": True,
        "consent": {
            "optedIn": consent.get("optedIn") is True,
            "preferredLanguage": consent.get("preferredLanguage") or user.profile.get("preferredLanguage") or "mr-IN",
            "recordingConsent": consent.get("recordingConsent") is True,
            "policyVersion": consent.get("policyVersion") or POLICY_VERSION,
            "optedInAtMs": consent.get("optedInAtMs"),
            "withdrawnAtMs": consent.get("withdrawnAtMs"),
            "validPhone": valid_phone,
            "maskedPhone": masked_phone,
            "ownPhone": user.profile.get("phone") or "",
        },
    }


def update_supplier_call_consent(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "calls:consent")
    obj = data or {}
    validate_request_size(obj, 2000)
    validate_object(obj, ["optedIn", "preferredLanguage", "policyVersion", "recordingConsent", "phone"])
    if not isinstance(obj.get("optedIn"), bool):
        raise MarketplaceError("invalid-argument", "optedIn must be boolean.")
    policy_version = required_string(obj.get("policyVersion"), "policyVersion", 40)
    if policy_version != POLICY_VERSION:
        raise MarketplaceError("invalid-argument", "Unsupported call policy version.")
    pref_lang = "mr-IN" if obj.get("preferredLanguage") is None else validate_enum(obj.get("preferredLanguage"), CALL_LANGUAGES, "preferredLanguage")
    recording_consent = obj.get("recordingConsent") is True
    clean_phone = None
    if obj.get("phone") is not None:
        clean_phone = _normalize_and_validate_phone(obj.get("phone"))
    elif obj.get("optedIn"):
        clean_phone = _normalize_and_validate_phone(user.profile.get("phone"))
    consume_rate_limit(user.uid, user.role, "call_consent")

    cur_ms = now_ms()
    consent_doc: dict[str, Any] = {
        "optedIn": obj["optedIn"],
        "preferredLanguage": pref_lang,
        "recordingConsent": recording_consent,
        "policyVersion": policy_version,
        "source": "supplier_settings_ui",
        "verifiedPhone": clean_phone is not None,
        "updatedAtMs": cur_ms,
    }
    if obj["optedIn"]:
        consent_doc["optedInAtMs"] = cur_ms
        consent_doc["withdrawnAtMs"] = None
    else:
        consent_doc["withdrawnAtMs"] = cur_ms

    patch: dict[str, Any] = {"aiCallConsent": consent_doc, "updatedAt": core.server_timestamp()}
    if clean_phone is not None:
        patch["phone"] = clean_phone
    core.get_db().collection("users").document(user.uid).update(patch)
    write_audit_log(user, action="call.consent_updated", resource_type="supplier_consent", resource_id=user.uid)
    return {
        "success": True,
        "consent": {
            "optedIn": obj["optedIn"],
            "preferredLanguage": pref_lang,
            "recordingConsent": recording_consent,
            "policyVersion": policy_version,
            "optedInAtMs": consent_doc.get("optedInAtMs"),
            "withdrawnAtMs": consent_doc.get("withdrawnAtMs"),
            "maskedPhone": _mask_phone(clean_phone or user.profile.get("phone") or ""),
        },
    }


def prepare_buyer_call_batch(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "calls:approve")
    if user.role != "buyer":
        audit_denied(user, "call_prepare", None)
        raise MarketplaceError("permission-denied", "Only buyers can prepare calls.")
    obj = data or {}
    validate_request_size(obj, 2000)
    validate_object(obj, ["listingIds"])
    raw_ids = obj.get("listingIds")
    if not isinstance(raw_ids, list) or not (1 <= len(raw_ids) <= 5):
        raise MarketplaceError("invalid-argument", "Select 1 to 5 listings.")
    listing_ids = list(dict.fromkeys(require_hex_id(i, "listingId") for i in raw_ids))
    consume_rate_limit(user.uid, user.role, "call_prepare")

    provider_mode = os.getenv("TELEPHONY_PROVIDER", "mock_demo")
    is_demo = provider_mode == "mock_demo"
    readiness = _get_real_test_call_readiness()
    db = core.get_db()
    suppliers = []
    for lid in listing_ids:
        snap = db.collection(LISTINGS_COLLECTION).document(lid).get()
        listing = snap.to_dict() if snap.exists else None
        if not listing or listing.get("status") != "approved" or listing.get("supplierUid") == user.uid:
            suppliers.append({
                "listingId": lid,
                "supplierCompanyName": "Unavailable listing",
                "location": "",
                "productName": "",
                "partNumber": "",
                "brand": "",
                "aiCallEligible": False,
                "matchesTestAllowlist": False,
                "maskedPhone": "Not available",
                "ineligibleReason": "Listing is unavailable for calling.",
                "preferredLanguage": "en-IN",
                "recordingConsent": False,
            })
            continue
        sup = load_active_supplier(listing["supplierUid"])
        check = _evaluate_supplier_call_eligibility(sup)
        consent = (sup or {}).get("aiCallConsent") or {}
        matches_allow = bool(check["eligible"] and readiness["allowlistPhone"] and constant_time_equal(check["phone"], readiness["allowlistPhone"]))
        suppliers.append({
            "listingId": lid,
            "supplierCompanyName": listing.get("supplierCompanyName") or (sup and sup.get("companyName")) or "Verified Supplier",
            "location": listing.get("location") or "",
            "productName": listing.get("productName") or "",
            "partNumber": listing.get("partNumber") or "",
            "brand": listing.get("brand") or "",
            "aiCallEligible": check["eligible"],
            "matchesTestAllowlist": matches_allow,
            "maskedPhone": _mask_phone(check["phone"]) if check["eligible"] else "Not shared",
            "ineligibleReason": check["reason"],
            "issueCode": check.get("issueCode"),
            "actionRequired": check.get("actionRequired"),
            "preferredLanguage": consent.get("preferredLanguage") or (sup and sup.get("preferredLanguage")) or "mr-IN",
            "recordingConsent": consent.get("recordingConsent") is True,
        })

    return {
        "success": True,
        "mode": provider_mode,
        "isDemoMode": is_demo,
        "estimatedCostPerMinInr": 0 if is_demo else 1.0,
        "policyNotice": "Calls identify PARTBRIDGE AI, state buyer enquiry purpose, and collect advisory info only. Summaries are NOT confirmed quotations.",
        "realTestCall": {
            "allowlistConfigured": readiness["allowlistConfigured"],
            "maskedAllowlistPhone": readiness["maskedAllowlistPhone"],
            "providerReady": readiness["providerReady"],
            "providerName": readiness["providerName"],
            "missingRequirements": readiness["missingRequirements"],
        },
        "suppliers": suppliers,
    }


def authorize_buyer_call_batch(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "calls:approve")
    if user.role != "buyer":
        audit_denied(user, "call_authorize", None)
        raise MarketplaceError("permission-denied", "Only buyers can authorize supplier calls.")
    obj = data or {}
    validate_request_size(obj, 6000)
    validate_object(
        obj,
        [
            "idempotencyKey",
            "listingIds",
            "quantity",
            "machineModel",
            "partNumber",
            "brand",
            "callPurpose",
            "language",
            "maxConcurrentCalls",
            "buyerConfirmation",
            "recordingNoticeAcknowledged",
            "callMode",
            "testCallConfirmation",
            "practiceSimulationConfirmed",
            "enquiryId",
            "productId",
            "productDescription",
            "specifications",
            "deliveryLocation",
            "requiredByDate",
        ],
    )
    if obj.get("buyerConfirmation") is not True or obj.get("recordingNoticeAcknowledged") is not True:
        raise MarketplaceError("failed-precondition", "Explicit buyer authorization and disclosure acknowledgment required.")
    call_mode = "mock_demo" if obj.get("callMode") is None else validate_enum(obj.get("callMode"), CALL_MODES, "callMode")
    practice_sim = obj.get("practiceSimulationConfirmed") is True
    if call_mode == "real_test" and practice_sim:
        raise MarketplaceError("invalid-argument", "Practice simulation mode cannot bypass consent on real calls.")
    raw_ids = obj.get("listingIds")
    if not isinstance(raw_ids, list) or not (1 <= len(raw_ids) <= 5):
        raise MarketplaceError("invalid-argument", "Choose 1 to 5 suppliers.")
    listing_ids = sorted({require_hex_id(i, "listingId") for i in raw_ids})
    if call_mode == "real_test":
        allow_multi = os.getenv("ALLOW_MULTI_SUPPLIER_REAL_CALLS", "") == "true"
        invalid_cnt = (not (1 <= len(listing_ids) <= 5)) if allow_multi else (len(listing_ids) != 1)
        if invalid_cnt:
            raise MarketplaceError("invalid-argument", "Real test calls allow only 1 supplier; real batch calls blocked.")
        if obj.get("maxConcurrentCalls") is not None and obj.get("maxConcurrentCalls") != 1:
            raise MarketplaceError("invalid-argument", "Real test calls cannot use batch concurrency > 1.")
        if obj.get("testCallConfirmation") is not True:
            raise MarketplaceError("failed-precondition", "Explicit TEST CALL confirmation is required before a real call.")

    key = required_string(obj.get("idempotencyKey"), "idempotencyKey", 128)
    quantity = int_in_range(obj.get("quantity"), "quantity", 1, 1_000_000)
    machine_model = optional_string(obj.get("machineModel"), "machineModel", 80) or ""
    part_number = optional_string(obj.get("partNumber"), "partNumber", 80) or ""
    brand = optional_string(obj.get("brand"), "brand", 80) or ""
    call_purpose = required_string(obj.get("callPurpose"), "callPurpose", 500)
    enquiry_id = optional_string(obj.get("enquiryId"), "enquiryId", 128) or ""
    product_id = optional_string(obj.get("productId"), "productId", 128) or ""
    product_desc = optional_string(obj.get("productDescription"), "productDescription", 1000) or ""
    specifications = optional_string(obj.get("specifications"), "specifications", 1000) or ""
    delivery_loc = optional_string(obj.get("deliveryLocation"), "deliveryLocation", 300) or ""
    required_by = optional_string(obj.get("requiredByDate"), "requiredByDate", 32) or ""
    language = "mr-IN" if obj.get("language") is None else validate_enum(obj.get("language"), CALL_LANGUAGES, "language")
    max_concurrent = 1 if call_mode == "real_test" else (2 if obj.get("maxConcurrentCalls") is None else int_in_range(obj.get("maxConcurrentCalls"), "maxConcurrentCalls", 1, 3))
    consume_rate_limit(user.uid, user.role, "supplier_call")

    payload = {
        "listingIds": listing_ids,
        "quantity": quantity,
        "machineModel": machine_model,
        "partNumber": part_number,
        "brand": brand,
        "callPurpose": call_purpose,
        "language": language,
        "maxConcurrentCalls": max_concurrent,
        "callMode": call_mode,
    }

    def _run():
        readiness = _get_real_test_call_readiness() if call_mode == "real_test" else None
        if call_mode == "real_test" and (not readiness or not readiness["allowlistConfigured"]):
            raise MarketplaceError("failed-precondition", "Real test-call allowlist number is not configured on backend.")
        if call_mode == "real_test" and (not readiness["providerReady"] or not readiness["providerName"]):
            raise MarketplaceError(
                "failed-precondition",
                "Real calling is disabled until live telephony provider credentials and number setup are configured: "
                + " ".join(readiness["missingRequirements"]),
            )

        db = core.get_db()
        allow_sim_no_consent = call_mode == "mock_demo" and practice_sim
        one_hour_ago = now_ms() - 3600 * 1000
        seen_suppliers: set[str] = set()
        targets = []

        for lid in listing_ids:
            snap = db.collection(LISTINGS_COLLECTION).document(lid).get()
            listing = snap.to_dict() if snap.exists else None
            sup = load_active_supplier(listing["supplierUid"]) if listing and listing.get("status") == "approved" else None
            if not sup:
                # Match synthetic listing IDs returned by discover_suppliers_for_calling's
                # active supplier profile fallback (`deterministic_id(uid, "supplier_profile")`).
                for s_doc in query_where(db.collection("users"), "role", "==", "supplier").limit(50).stream():
                    if deterministic_id(s_doc.id, "supplier_profile") == lid:
                        cand = s_doc.to_dict() or {}
                        if cand.get("status") == "active" and (cand.get("uid") in (None, "", s_doc.id)):
                            sup = {**cand, "uid": s_doc.id}
                            listing = {
                                "listingId": lid,
                                "supplierUid": s_doc.id,
                                "companyName": cand.get("companyName") or cand.get("name") or "Supplier",
                                "productName": part_number or machine_model or brand or "Spare Part Inquiry",
                                "partNumber": part_number or "",
                                "brand": brand or "",
                                "compatibleModels": [machine_model] if machine_model else [],
                                "availability": "limited",
                                "status": "approved",
                                "source": "supplier_profile_fallback",
                            }
                        break
            if not sup or not listing or listing["supplierUid"] == user.uid:
                raise MarketplaceError("failed-precondition", "Selected supplier listing is unavailable.")
            check = _evaluate_supplier_call_eligibility(sup)
            if not check["eligible"] and not allow_sim_no_consent:
                raise MarketplaceError("failed-precondition", check["reason"] or "A selected supplier is not eligible for AI calls.")
            if call_mode == "real_test" and not constant_time_equal(check["phone"], readiness["allowlistPhone"]):
                audit_denied(user, "real_test_call_destination", lid)
                raise MarketplaceError("permission-denied", "Destination rejected: real test calls only allow the single backend-configured test number.")
            if listing["supplierUid"] in seen_suppliers:
                raise MarketplaceError("invalid-argument", "Duplicate supplier selected in the same call batch.")
            seen_suppliers.add(listing["supplierUid"])

            recent_snaps = list(tenant_col(listing["supplierUid"], "calls").limit(20).stream())
            recent_cnt = sum(1 for d in recent_snaps if ((d.to_dict() or {}).get("createdAtMs") or 0) >= one_hour_ago)
            if recent_cnt >= 3 and not allow_sim_no_consent:
                raise MarketplaceError("resource-exhausted", f"Supplier {sup['companyName']} reached hourly call limit.")

            sim_wo_consent = (not check["eligible"]) and allow_sim_no_consent
            targets.append({
                "listingId": lid,
                "listing": listing,
                "supplier": sup,
                "simulatedWithoutConsent": sim_wo_consent,
                "consentStatus": "opted_in" if check["eligible"] else "not_opted_in_simulation_only",
                "maskedPhone": _mask_phone(check["phone"]) if check["eligible"] else "Simulated (No real phone used)",
            })

        batch_id = deterministic_id(user.uid, "callbatch", key)
        batch_ref = tenant_doc(user.uid, "call_batches", batch_id)
        provider_mode = readiness["providerName"] if call_mode == "real_test" else "mock_demo"
        is_demo = call_mode != "real_test"
        cur_ms = now_ms()
        created_calls = []

        @core.transactional
        def _tx(tx):
            if batch_ref.get(transaction=tx).exists:
                return
            tx.create(batch_ref, {
                "batchId": batch_id,
                "buyerUid": user.uid,
                "tenantId": user.tenant_id,
                "buyerCompanyName": user.profile["companyName"],
                "mode": provider_mode,
                "callMode": call_mode,
                "isDemoMode": is_demo,
                "practiceSimulationConfirmed": allow_sim_no_consent,
                "language": language,
                "maxConcurrentCalls": max_concurrent,
                "quantity": quantity,
                "machineModel": machine_model,
                "partNumber": part_number,
                "brand": brand,
                "enquiryId": enquiry_id,
                "productId": product_id,
                "productDescription": product_desc,
                "specifications": specifications,
                "deliveryLocation": delivery_loc,
                "requiredByDate": required_by,
                "callPurpose": call_purpose,
                "authorizedAtMs": cur_ms,
                "status": "authorized",
                "totalCalls": len(targets),
                "completedCalls": 0,
                "createdAtMs": cur_ms,
                "createdAt": core.server_timestamp(),
                "updatedAt": core.server_timestamp(),
            })
            a_ref, a_data = audit_entry(user.uid, actor_uid=user.uid, actor_role="buyer", action="call.approved", resource_type="call_batch", resource_id=batch_id)
            tx.create(a_ref, a_data)

            for t in targets:
                lid = t["listingId"]
                listing = t["listing"]
                sup_uid = listing["supplierUid"]
                call_id = deterministic_id(batch_id, lid, sup_uid)
                session_id = deterministic_id(batch_id, call_id, "session")
                b_call_ref = tenant_doc(user.uid, "calls", call_id)
                s_call_ref = tenant_doc(sup_uid, "calls", call_id)
                idx_ref = db.collection(CALL_INDEX_COLLECTION).document(call_id)
                common = {
                    "callId": call_id,
                    "batchId": batch_id,
                    "sessionId": session_id,
                    "listingId": lid,
                    "itemId": listing.get("itemId") or "",
                    "buyerUid": user.uid,
                    "supplierUid": sup_uid,
                    "productName": listing.get("productName") or "",
                    "partNumber": part_number or listing.get("partNumber") or "",
                    "brand": brand or listing.get("brand") or "",
                    "machineModel": machine_model,
                    "enquiryId": enquiry_id,
                    "productId": product_id or listing.get("itemId") or lid,
                    "productDescription": product_desc,
                    "specifications": specifications,
                    "deliveryLocation": delivery_loc,
                    "requiredByDate": required_by,
                    "quantity": quantity,
                    "callPurpose": call_purpose,
                    "language": language,
                    "mode": provider_mode,
                    "callMode": call_mode,
                    "isDemoMode": is_demo,
                    "simulatedWithoutConsent": bool(t["simulatedWithoutConsent"]),
                    "consentStatus": t["consentStatus"],
                    "status": "queued",
                    "durationSeconds": 0,
                    "attempts": 0,
                    "providerCallId": "",
                    "informationSource": "phone_call_unconfirmed",
                    "extracted": None,
                    "transcriptAvailable": False,
                    "recordingEnabled": False,
                    "createdAtMs": cur_ms,
                    "createdAt": core.server_timestamp(),
                    "updatedAt": core.server_timestamp(),
                }
                tx.create(b_call_ref, {**common, "supplierCompanyName": t["supplier"]["companyName"], "maskedPhone": t["maskedPhone"]})
                tx.create(s_call_ref, {**common, "buyerCompanyName": user.profile["companyName"]})
                tx.create(idx_ref, {
                    "callId": call_id,
                    "batchId": batch_id,
                    "sessionId": session_id,
                    "buyerUid": user.uid,
                    "buyerTenantId": user.tenant_id,
                    "supplierUid": sup_uid,
                    "supplierCompanyName": t["supplier"]["companyName"],
                    "maskedPhone": t["maskedPhone"],
                    "productName": common["productName"],
                    "partNumber": common["partNumber"],
                    "brand": common["brand"],
                    "machineModel": machine_model,
                    "quantity": quantity,
                    "callPurpose": call_purpose,
                    "language": language,
                    "mode": provider_mode,
                    "callMode": call_mode,
                    "isDemoMode": is_demo,
                    "simulatedWithoutConsent": bool(t["simulatedWithoutConsent"]),
                    "consentStatus": t["consentStatus"],
                    "status": "queued",
                    "providerCallId": "",
                    "createdAtMs": cur_ms,
                    "updatedAtMs": cur_ms,
                })
                created_calls.append({
                    "callId": call_id,
                    "batchId": batch_id,
                    "sessionId": session_id,
                    "listingId": lid,
                    "supplierCompanyName": t["supplier"]["companyName"],
                    "maskedPhone": t["maskedPhone"],
                    "productName": common["productName"],
                    "partNumber": common["partNumber"],
                    "status": "queued",
                    "mode": provider_mode,
                    "callMode": call_mode,
                    "isDemoMode": is_demo,
                    "simulatedWithoutConsent": bool(t["simulatedWithoutConsent"]),
                    "consentStatus": t["consentStatus"],
                })

        try:
            _tx(db.transaction())
        except Exception as exc:
            core._raise_firestore_config_error(exc, "authorize_buyer_call_batch")
            raise
        return {
            "success": True,
            "batchId": batch_id,
            "mode": provider_mode,
            "callMode": call_mode,
            "isDemoMode": is_demo,
            "maxConcurrentCalls": max_concurrent,
            "calls": created_calls,
        }

    return with_idempotency(user, "supplier_call", key, payload, _run)


def get_authorized_call_dispatch_targets(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "calls:approve")
    if user.role != "buyer":
        audit_denied(user, "call_dispatch", None)
        raise MarketplaceError("permission-denied", "Only buyers can run call batches.")
    obj = data or {}
    validate_request_size(obj, 1000)
    validate_object(obj, ["batchId"])
    batch_id = require_hex_id(obj.get("batchId"), "batchId")

    batch_snap = tenant_doc(user.uid, "call_batches", batch_id).get()
    if not batch_snap.exists or (batch_snap.to_dict() or {}).get("buyerUid") != user.uid:
        audit_denied(user, "call_batch", batch_id)
        raise MarketplaceError("not-found", "Authorized call batch not found.")
    batch = batch_snap.to_dict() or {}
    call_mode = batch.get("callMode") or ("real_test" if batch.get("isDemoMode") is False else "mock_demo")
    readiness = _get_real_test_call_readiness() if call_mode == "real_test" else None

    calls_snaps = list(tenant_col(user.uid, "calls").stream())
    batch_calls = [d.to_dict() or {} for d in calls_snaps if (d.to_dict() or {}).get("batchId") == batch_id]
    batch_calls.sort(key=lambda c: int(c.get("createdAtMs") or 0))

    allow_sim = call_mode == "mock_demo" and batch.get("practiceSimulationConfirmed") is True
    targets = []
    for c in batch_calls:
        if c.get("status") in TERMINAL_STATUSES:
            continue
        sup = load_active_supplier(c["supplierUid"])
        check = _evaluate_supplier_call_eligibility(sup)
        if not check["eligible"] and not (allow_sim and c.get("simulatedWithoutConsent")):
            patch = {"status": "failed", "callSummary": check["reason"] or "Supplier no longer eligible.", "updatedAt": core.server_timestamp()}
            tenant_doc(user.uid, "calls", c["callId"]).update(patch)
            tenant_doc(c["supplierUid"], "calls", c["callId"]).update(patch)
            continue
        if call_mode == "real_test" and (not readiness or not constant_time_equal(check["phone"], readiness["allowlistPhone"])):
            patch = {"status": "failed", "callSummary": "Destination is not on the backend test allowlist.", "updatedAt": core.server_timestamp()}
            tenant_doc(user.uid, "calls", c["callId"]).update(patch)
            tenant_doc(c["supplierUid"], "calls", c["callId"]).update(patch)
            continue
        consent = (sup or {}).get("aiCallConsent") or {}
        sim_only = (not check["eligible"]) and allow_sim
        buyer_loc = (
            user.profile["deliveryAddress"].get("formattedAddress")
            if isinstance(user.profile.get("deliveryAddress"), dict)
            else ""
        ) or user.profile.get("location") or ""
        targets.append({
            "callId": c["callId"],
            "batchId": batch_id,
            "sessionId": c.get("sessionId") or deterministic_id(batch_id, c["callId"], "session"),
            "listingId": c["listingId"],
            "supplierUid": c["supplierUid"],
            "toPhone": check["phone"] if check["eligible"] else "+910000000000",
            "maskedPhone": _mask_phone(check["phone"]) if check["eligible"] else "Simulated (No real phone used)",
            "simulatedWithoutConsent": sim_only,
            "supplierCompanyName": c.get("supplierCompanyName"),
            "productName": c.get("productName"),
            "partNumber": c.get("partNumber"),
            "brand": c.get("brand") or "",
            "machineModel": c.get("machineModel") or "",
            "quantity": c.get("quantity"),
            "callPurpose": c.get("callPurpose"),
            "language": batch.get("language") or consent.get("preferredLanguage") or "en-IN",
            "recordingConsent": consent.get("recordingConsent") is True,
            "buyerUid": user.uid,
            "buyerName": user.profile.get("name") or "",
            "buyerCompanyName": user.profile.get("companyName") or "",
            "buyerEmail": user.profile.get("email") or "",
            "buyerPhone": user.profile.get("phone") or "",
            "buyerLocation": buyer_loc,
            "productId": c.get("productId") or batch.get("productId") or "",
            "enquiryId": c.get("enquiryId") or batch.get("enquiryId") or "",
            "productDescription": c.get("productDescription") or batch.get("productDescription") or "",
            "specifications": c.get("specifications") or batch.get("specifications") or "",
            "deliveryLocation": c.get("deliveryLocation") or batch.get("deliveryLocation") or "",
            "requiredByDate": c.get("requiredByDate") or batch.get("requiredByDate") or "",
        })

    max_real = 5 if os.getenv("ALLOW_MULTI_SUPPLIER_REAL_CALLS", "") == "true" else 1
    if call_mode == "real_test" and len(targets) > max_real:
        raise MarketplaceError("failed-precondition", "Real test calls permit only 1 destination.")

    return {
        "success": True,
        "batchId": batch_id,
        "language": batch.get("language") or "en-IN",
        "maxConcurrentCalls": 1 if call_mode == "real_test" else (batch.get("maxConcurrentCalls") or 2),
        "mode": batch.get("mode") or "mock_demo",
        "callMode": call_mode,
        "liveProvider": batch.get("mode") if call_mode == "real_test" else None,
        "targets": targets,
    }


def _apply_call_update_tx(
    tx,
    *,
    b_call_ref,
    batch_ref,
    batch_id: str,
    call_id: str,
    buyer_uid: str,
    buyer_tenant_id: str,
    index_exists: bool,
    status: str,
    duration_seconds: int = 0,
    attempts: int = 0,
    provider_call_id: str = "",
    call_summary: str = "",
    transcript: str | None = None,
    transcript_supplied: bool = False,
    extracted: dict[str, Any] | None = None,
    opt_out_requested: bool = False,
    provider_name: str = "",
    event_id: str = "",
    session_id: str = "",
) -> dict[str, Any]:
    db = core.get_db()
    c_snap = b_call_ref.get(transaction=tx)
    b_snap = batch_ref.get(transaction=tx)
    c_data = c_snap.to_dict() if c_snap.exists else {}
    if not c_snap.exists or not b_snap.exists or c_data.get("batchId") != batch_id or c_data.get("buyerUid") != buyer_uid:
        raise MarketplaceError("not-found", "Call record not found.")

    dedup_ref = None
    if event_id and provider_name:
        dedup_key = hashlib.sha256(f"{provider_name}:{event_id}".encode("utf-8")).hexdigest()
        dedup_ref = db.collection(WEBHOOK_DEDUP_COLLECTION).document(dedup_key)
        if dedup_ref.get(transaction=tx).exists:
            return {"duplicate": True, "status": c_data.get("status")}

    if c_data.get("status") == "cancelled" and status != "cancelled":
        return {"duplicate": False, "status": c_data.get("status")}
    if c_data.get("status") in TERMINAL_STATUSES and status not in TERMINAL_STATUSES:
        return {"duplicate": False, "status": c_data.get("status")}

    s_call_ref = tenant_doc(c_data["supplierUid"], "calls", call_id)
    idx_ref = db.collection(CALL_INDEX_COLLECTION).document(call_id)
    s_user_ref = db.collection("users").document(c_data["supplierUid"])
    has_order_link = bool(c_data.get("parentBuyerOrderId") and c_data.get("supplierOrderId"))
    b_ord_ref = tenant_doc(c_data["buyerUid"], "orders", c_data["parentBuyerOrderId"]) if has_order_link else None
    s_ord_ref = tenant_doc(c_data["supplierUid"], "orders", c_data["supplierOrderId"]) if has_order_link else None

    s_user_snap = s_user_ref.get(transaction=tx)
    b_ord_snap = b_ord_ref.get(transaction=tx) if b_ord_ref else None
    s_ord_snap = s_ord_ref.get(transaction=tx) if s_ord_ref else None

    s_user_data = s_user_snap.to_dict() if s_user_snap.exists else {}
    consent_allowed = bool(
        s_user_snap.exists
        and isinstance(s_user_data.get("aiCallConsent"), dict)
        and s_user_data["aiCallConsent"].get("recordingConsent") is True
    )
    final_transcript = (transcript if transcript_supplied else c_data.get("transcript")) if consent_allowed else None
    cur_ms = now_ms()
    proc_status = _derive_processing_status(status)
    if status in ("failed", "no_answer", "busy", "rejected"):
        next_err = call_summary or status
    elif status in ("connected", "completed", "cancelled"):
        next_err = ""
    else:
        next_err = c_data.get("errorStatus") or ""

    initiated_at_ms = c_data.get("initiatedAtMs") or (
        cur_ms if (status in ("initiating", "ringing", "connected") or status in TERMINAL_STATUSES) else None
    )
    completed_at_ms = (c_data.get("completedAtMs") or cur_ms) if status in TERMINAL_STATUSES else c_data.get("completedAtMs")
    final_summary = call_summary or c_data.get("callSummary") or ""
    final_extracted = extracted if extracted is not None else c_data.get("extracted")
    final_attempts = attempts if attempts > 0 else (c_data.get("attempts") or 0)
    final_duration = duration_seconds if duration_seconds > 0 else (c_data.get("durationSeconds") or 0)
    final_session_id = session_id or c_data.get("sessionId") or ""
    final_agent_ref = c_data.get("agentRef") or _resolve_safe_agent_ref(c_data.get("mode") or "mock_demo")

    update: dict[str, Any] = {
        "status": status,
        "processingStatus": proc_status,
        "errorStatus": next_err,
        "durationSeconds": final_duration,
        "attempts": final_attempts,
        "providerCallId": provider_call_id or c_data.get("providerCallId") or "",
        "callSummary": final_summary,
        "extracted": final_extracted,
        "transcript": final_transcript,
        "transcriptAvailable": bool(consent_allowed and final_transcript),
        "informationSource": "phone_call_unconfirmed",
        "optOutRequested": bool(opt_out_requested or c_data.get("optOutRequested")),
        "initiatedAtMs": initiated_at_ms,
        "completedAtMs": completed_at_ms,
        "agentRef": final_agent_ref,
        "updatedAt": core.server_timestamp(),
    }
    if session_id:
        update["sessionId"] = session_id

    tx.update(b_call_ref, update)
    tx.update(s_call_ref, update)
    if index_exists:
        tx.update(idx_ref, {
            "status": status,
            "processingStatus": proc_status,
            "errorStatus": next_err,
            "providerCallId": update["providerCallId"],
            "sessionId": final_session_id,
            "updatedAtMs": cur_ms,
        })

    if has_order_link:
        _sync_order_call_state_tx(
            tx,
            b_order_ref=b_ord_ref,
            b_order_snap=b_ord_snap,
            s_order_ref=s_ord_ref,
            s_order_snap=s_ord_snap,
            supplier_order_id=c_data["supplierOrderId"],
            existing_call=c_data,
            status=status,
            processing_status=proc_status,
            error_status=next_err,
            attempts=final_attempts,
            duration_seconds=final_duration,
            initiated_at_ms=initiated_at_ms,
            completed_at_ms=completed_at_ms,
            call_summary=final_summary,
            extracted=final_extracted,
            transcript=final_transcript,
            transcript_available=bool(consent_allowed and final_transcript),
            session_id=final_session_id,
            agent_ref=final_agent_ref,
            cur_ms=cur_ms,
        )

    if status in TERMINAL_STATUSES:
        vq_ref = tenant_doc(buyer_tenant_id, "voice_quotations", call_id)
        ext = final_extracted or {}
        has_price = is_number(ext.get("unitPrice"))
        has_resp = status == "completed" and (has_price or ext.get("availability") != "unknown" or is_number(ext.get("availableQuantity")))
        tx.set(
            vq_ref,
            {
                "quotationId": call_id,
                "callId": call_id,
                "batchId": batch_id,
                "callSessionId": final_session_id or batch_id,
                "buyerUid": c_data["buyerUid"],
                "enquiryId": c_data.get("enquiryId") or c_data.get("parentBuyerOrderId") or "",
                "productId": c_data.get("productId") or c_data.get("itemId") or c_data.get("listingId") or "",
                "listingId": c_data.get("listingId") or "",
                "supplierId": deterministic_id(c_data["supplierUid"], "sup_ref"),
                "supplierCompanyName": c_data.get("supplierCompanyName") or s_user_data.get("companyName") or "Verified Supplier",
                "supplierContactPerson": s_user_data.get("name") or "",
                "supplierPhone": _mask_phone(s_user_data.get("phone")) if s_user_data.get("phone") else "Not shared",
                "supplierLocation": s_user_data.get("shopAddress") or s_user_data.get("location") or "",
                "productName": c_data.get("productName") or "Spare Part",
                "partNumber": c_data.get("partNumber") or "",
                "modelNumber": c_data.get("machineModel") or "",
                "brand": c_data.get("brand") or "",
                "requestedQuantity": c_data.get("quantity") or 1,
                "callStatus": status,
                "callDuration": final_duration,
                "availability": ext.get("availability") or "unknown",
                "unitPrice": ext["unitPrice"] if has_price else None,
                "currency": ext.get("currency") or "INR",
                "availableQuantity": ext["availableQuantity"] if is_number(ext.get("availableQuantity")) else None,
                "deliveryTimeDays": ext["deliveryTimeDays"] if is_number(ext.get("deliveryTimeDays")) else None,
                "deliveryEstimate": ext.get("deliveryEstimate") or "unknown",
                "moq": ext["moq"] if is_number(ext.get("moq")) else None,
                "shippingCost": ext["deliveryCharges"] if is_number(ext.get("deliveryCharges")) else None,
                "bulkPricing": ext.get("bulkPricing") or "unknown",
                "warranty": ext.get("warranty") or "unknown",
                "paymentTerms": ext.get("paymentTerms") or "unknown",
                "taxInfo": ext.get("taxInfo") or "unknown",
                "supplierRemarks": ext.get("supplierRemarks") or ext.get("supplierNotes") or "",
                "callSummary": final_summary,
                "status": "responded" if has_resp else "no_response",
                "informationSource": "ai_voice_call",
                "isFormalQuotation": False,
                "collectedAtMs": completed_at_ms or cur_ms,
                "updatedAt": core.server_timestamp(),
            },
            merge=True,
        )

    if dedup_ref is not None:
        tx.create(dedup_ref, {
            "providerName": provider_name,
            "eventId": event_id,
            "callId": call_id,
            "status": status,
            "createdAtMs": cur_ms,
        })

    if opt_out_requested and s_user_snap.exists:
        cur_consent = dict(s_user_data.get("aiCallConsent") or {})
        cur_consent.update({
            "optedIn": False,
            "withdrawnAtMs": cur_ms,
            "source": "supplier_call_opt_out",
            "policyVersion": POLICY_VERSION,
        })
        tx.update(s_user_ref, {"aiCallConsent": cur_consent, "updatedAt": core.server_timestamp()})

    if status in TERMINAL_STATUSES and c_data.get("status") not in TERMINAL_STATUSES:
        b_data = b_snap.to_dict() or {}
        cur_completed = int(b_data.get("completedCalls") or 0) + 1
        total_calls = int(b_data.get("totalCalls") or 1)
        tx.update(batch_ref, {
            "completedCalls": cur_completed,
            "status": "completed" if cur_completed >= total_calls else "in_progress",
            "updatedAt": core.server_timestamp(),
        })

    if status in TERMINAL_STATUSES:
        a_ref, a_data = audit_entry(
            buyer_tenant_id,
            actor_uid=buyer_uid,
            actor_role="buyer",
            action="call.cancelled" if status == "cancelled" else "call.completed",
            resource_type="call",
            resource_id=call_id,
            outcome="failure" if status == "failed" else "success",
        )
        tx.create(a_ref, a_data)
    elif status == "initiating" and c_data.get("status") == "queued":
        a_ref, a_data = audit_entry(
            buyer_tenant_id,
            actor_uid=buyer_uid,
            actor_role="buyer",
            action="call.initiated",
            resource_type="call",
            resource_id=call_id,
            outcome="success",
        )
        tx.create(a_ref, a_data)

    return {"duplicate": False, "status": status}


def record_call_outcome(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "calls:approve")
    if user.role != "buyer":
        audit_denied(user, "call_outcome", None)
        raise MarketplaceError("permission-denied", "Unauthorized.")
    obj = data or {}
    validate_request_size(obj, 20000)
    validate_object(
        obj,
        ["batchId", "callId", "status", "durationSeconds", "attempts", "providerCallId", "callSummary", "transcript", "extracted", "optOutRequested"],
    )
    batch_id = require_hex_id(obj.get("batchId"), "batchId")
    call_id = require_hex_id(obj.get("callId"), "callId")
    status = validate_enum(obj.get("status"), CALL_STATUSES, "status")
    dur = 0 if obj.get("durationSeconds") is None else int_in_range(obj.get("durationSeconds"), "durationSeconds", 0, 3600)
    attempts = 1 if obj.get("attempts") is None else int_in_range(obj.get("attempts"), "attempts", 0, 5)
    provider_call_id = optional_string(obj.get("providerCallId"), "providerCallId", 128) or ""
    call_summary = optional_string(obj.get("callSummary"), "callSummary", 2000) or ""
    transcript = optional_string(obj.get("transcript"), "transcript", 8000)
    opt_out = obj.get("optOutRequested") is True
    extracted = _sanitize_extracted_call_data(obj.get("extracted"))

    db = core.get_db()
    b_call_ref = tenant_doc(user.uid, "calls", call_id)
    batch_ref = tenant_doc(user.uid, "call_batches", batch_id)
    index_exists = db.collection(CALL_INDEX_COLLECTION).document(call_id).get().exists

    @core.transactional
    def _tx(tx):
        return _apply_call_update_tx(
            tx,
            b_call_ref=b_call_ref,
            batch_ref=batch_ref,
            batch_id=batch_id,
            call_id=call_id,
            buyer_uid=user.uid,
            buyer_tenant_id=user.tenant_id,
            index_exists=index_exists,
            status=status,
            duration_seconds=dur,
            attempts=attempts,
            provider_call_id=provider_call_id,
            call_summary=call_summary,
            transcript=transcript,
            transcript_supplied="transcript" in obj,
            extracted=extracted,
            opt_out_requested=opt_out,
        )

    res = _tx(db.transaction())
    return {"success": True, "callId": call_id, "status": res["status"]}


def record_internal_call_update(*, data: Any = None) -> dict[str, Any]:
    obj = data or {}
    validate_request_size(obj, 20000)
    validate_object(
        obj,
        ["callId", "batchId", "providerCallId", "providerName", "eventId", "sessionId", "status", "durationSeconds", "attempts", "callSummary", "transcript", "extracted", "optOutRequested"],
    )
    raw_call_id = optional_string(obj.get("callId"), "callId", 128) or ""
    provider_call_id = optional_string(obj.get("providerCallId"), "providerCallId", 128) or ""
    if not raw_call_id and not provider_call_id:
        raise MarketplaceError("invalid-argument", "callId or providerCallId is required.")
    status = validate_enum(obj.get("status"), CALL_STATUSES, "status")
    dur = 0 if obj.get("durationSeconds") is None else int_in_range(obj.get("durationSeconds"), "durationSeconds", 0, 3600)
    attempts = 0 if obj.get("attempts") is None else int_in_range(obj.get("attempts"), "attempts", 0, 5)
    call_summary = optional_string(obj.get("callSummary"), "callSummary", 2000) or ""
    transcript_supplied = "transcript" in obj and obj.get("transcript") is not None
    transcript = optional_string(obj.get("transcript"), "transcript", 8000) if transcript_supplied else None
    opt_out = obj.get("optOutRequested") is True
    provider_name = optional_string(obj.get("providerName"), "providerName", 40) or ""
    event_id = optional_string(obj.get("eventId"), "eventId", 160) or ""
    session_id = optional_string(obj.get("sessionId"), "sessionId", 128) or ""
    extracted = _sanitize_extracted_call_data(obj.get("extracted"))

    db = core.get_db()
    idx_data = None
    if raw_call_id:
        cid = require_hex_id(raw_call_id, "callId")
        snap = db.collection(CALL_INDEX_COLLECTION).document(cid).get()
        if snap.exists:
            idx_data = snap.to_dict()
    if not idx_data and provider_call_id:
        q_snaps = list(query_where(db.collection(CALL_INDEX_COLLECTION), "providerCallId", "==", provider_call_id).limit(1).stream())
        if q_snaps:
            idx_data = q_snaps[0].to_dict()
    if not idx_data:
        raise MarketplaceError("not-found", "Call index record not found.")
    if provider_name and idx_data.get("mode") and idx_data["mode"] != provider_name:
        raise MarketplaceError("permission-denied", "Webhook provider does not match authorized call mode.")

    call_id = idx_data["callId"]
    batch_id = idx_data["batchId"]
    buyer_uid = idx_data["buyerUid"]
    buyer_tenant_id = idx_data.get("buyerTenantId") or buyer_uid
    b_call_ref = tenant_doc(buyer_tenant_id, "calls", call_id)
    batch_ref = tenant_doc(buyer_tenant_id, "call_batches", batch_id)

    @core.transactional
    def _tx(tx):
        return _apply_call_update_tx(
            tx,
            b_call_ref=b_call_ref,
            batch_ref=batch_ref,
            batch_id=batch_id,
            call_id=call_id,
            buyer_uid=buyer_uid,
            buyer_tenant_id=buyer_tenant_id,
            index_exists=True,
            status=status,
            duration_seconds=dur,
            attempts=attempts,
            provider_call_id=provider_call_id,
            call_summary=call_summary,
            transcript=transcript,
            transcript_supplied=transcript_supplied,
            extracted=extracted,
            opt_out_requested=opt_out,
            provider_name=provider_name,
            event_id=event_id,
            session_id=session_id,
        )

    res = _tx(db.transaction())
    return {"success": True, "callId": call_id, "batchId": batch_id, "duplicate": res["duplicate"], "status": res["status"]}


def get_internal_call_context(*, data: Any = None) -> dict[str, Any]:
    obj = data or {}
    validate_request_size(obj, 1000)
    validate_object(obj, ["callId"])
    call_id = require_hex_id(obj.get("callId"), "callId")
    snap = core.get_db().collection(CALL_INDEX_COLLECTION).document(call_id).get()
    if not snap.exists:
        raise MarketplaceError("not-found", "Call context not found.")
    idx = snap.to_dict() or {}
    sup = load_active_supplier(idx["supplierUid"])
    consent = (sup or {}).get("aiCallConsent") or {}
    return {
        "success": True,
        "call": {
            "callId": idx["callId"],
            "batchId": idx["batchId"],
            "sessionId": idx.get("sessionId") or "",
            "buyerUid": idx["buyerUid"],
            "supplierUid": idx["supplierUid"],
            "supplierCompanyName": idx.get("supplierCompanyName") or "Verified Supplier",
            "maskedPhone": idx.get("maskedPhone") or "Verified",
            "productName": idx.get("productName") or "",
            "partNumber": idx.get("partNumber") or "",
            "brand": idx.get("brand") or "",
            "machineModel": idx.get("machineModel") or "",
            "quantity": idx.get("quantity") or 1,
            "callPurpose": idx.get("callPurpose") or "",
            "language": idx.get("language") or "mr-IN",
            "mode": idx.get("mode") or "mock_demo",
            "isDemoMode": idx.get("isDemoMode") is not False,
            "status": idx.get("status") or "queued",
            "providerCallId": idx.get("providerCallId") or "",
            "recordingConsent": consent.get("optedIn") is True and consent.get("recordingConsent") is True,
            "optedIn": consent.get("optedIn") is True,
        },
    }


def acquire_distributed_call_lease(*, data: Any = None) -> dict[str, Any]:
    obj = data or {}
    validate_request_size(obj, 1000)
    validate_object(obj, ["callId", "buyerUid", "maxConcurrentCalls"])
    call_id = require_hex_id(obj.get("callId"), "callId")
    buyer_uid = required_string(obj.get("buyerUid"), "buyerUid", 128)
    max_conc = 2 if obj.get("maxConcurrentCalls") is None else int_in_range(obj.get("maxConcurrentCalls"), "maxConcurrentCalls", 1, 3)

    db = core.get_db()
    buyer_ref = db.collection(CONCURRENCY_COLLECTION).document(buyer_uid)
    global_ref = db.collection(CONCURRENCY_COLLECTION).document("_global")
    cur_ms = now_ms()

    @core.transactional
    def _tx(tx):
        b_snap = buyer_ref.get(transaction=tx)
        g_snap = global_ref.get(transaction=tx)
        b_raw = (b_snap.to_dict() or {}).get("leases") if b_snap.exists else {}
        g_raw = (g_snap.to_dict() or {}).get("leases") if g_snap.exists else {}
        b_leases = {k: v for k, v in (b_raw or {}).items() if is_number(v) and v > cur_ms}
        g_leases = {k: v for k, v in (g_raw or {}).items() if is_number(v) and v > cur_ms}
        if call_id not in b_leases and len(b_leases) >= max_conc:
            return {"success": True, "acquired": False, "reason": "buyer_concurrency_limit"}
        if call_id not in g_leases and len(g_leases) >= GLOBAL_MAX_CONCURRENT_CALLS:
            return {"success": True, "acquired": False, "reason": "global_concurrency_limit"}
        exp_ms = cur_ms + LEASE_TTL_MS
        b_leases[call_id] = exp_ms
        g_leases[call_id] = exp_ms
        tx.set(buyer_ref, {"leases": b_leases, "updatedAtMs": cur_ms})
        tx.set(global_ref, {"leases": g_leases, "updatedAtMs": cur_ms})
        return {"success": True, "acquired": True, "expiresAtMs": exp_ms}

    return _tx(db.transaction())


def release_distributed_call_lease(*, data: Any = None) -> dict[str, Any]:
    obj = data or {}
    validate_request_size(obj, 1000)
    validate_object(obj, ["callId", "buyerUid"])
    call_id = require_hex_id(obj.get("callId"), "callId")
    buyer_uid = required_string(obj.get("buyerUid"), "buyerUid", 128)
    db = core.get_db()
    buyer_ref = db.collection(CONCURRENCY_COLLECTION).document(buyer_uid)
    global_ref = db.collection(CONCURRENCY_COLLECTION).document("_global")
    cur_ms = now_ms()

    @core.transactional
    def _tx(tx):
        b_snap = buyer_ref.get(transaction=tx)
        g_snap = global_ref.get(transaction=tx)
        if b_snap.exists:
            leases = dict((b_snap.to_dict() or {}).get("leases") or {})
            leases.pop(call_id, None)
            tx.set(buyer_ref, {"leases": leases, "updatedAtMs": cur_ms})
        if g_snap.exists:
            leases = dict((g_snap.to_dict() or {}).get("leases") or {})
            leases.pop(call_id, None)
            tx.set(global_ref, {"leases": leases, "updatedAtMs": cur_ms})

    _tx(db.transaction())
    return {"success": True, "released": True}


def cancel_pending_calls(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "calls:approve")
    if user.role != "buyer":
        audit_denied(user, "call_cancel", None)
        raise MarketplaceError("permission-denied", "Only buyers can cancel calls.")
    obj = data or {}
    validate_request_size(obj, 1000)
    validate_object(obj, ["batchId"])
    batch_id = require_hex_id(obj.get("batchId"), "batchId")
    consume_rate_limit(user.uid, user.role, "call_prepare")

    db = core.get_db()
    batch_snap = tenant_doc(user.uid, "call_batches", batch_id).get()
    if not batch_snap.exists or (batch_snap.to_dict() or {}).get("buyerUid") != user.uid:
        audit_denied(user, "call_batch", batch_id)
        raise MarketplaceError("not-found", "Call batch not found.")

    calls_snaps = list(tenant_col(user.uid, "calls").stream())
    cancelled = 0
    for d in calls_snaps:
        c = d.to_dict() or {}
        if c.get("batchId") != batch_id or c.get("status") not in ("queued", "initiating", "ringing"):
            continue
        cur_ms = now_ms()
        did_cancel = [False]

        @core.transactional
        def _tx(tx, doc_ref=d.reference):
            c_snap = doc_ref.get(transaction=tx)
            if not c_snap.exists:
                return
            cur = c_snap.to_dict() or {}
            if cur.get("status") not in ("queued", "initiating", "ringing"):
                return
            s_ref = tenant_doc(cur["supplierUid"], "calls", cur["callId"])
            idx_ref = db.collection(CALL_INDEX_COLLECTION).document(cur["callId"])
            idx_snap = idx_ref.get(transaction=tx)
            has_ord = bool(cur.get("parentBuyerOrderId") and cur.get("supplierOrderId"))
            b_ord_ref = tenant_doc(user.uid, "orders", cur["parentBuyerOrderId"]) if has_ord else None
            s_ord_ref = tenant_doc(cur["supplierUid"], "orders", cur["supplierOrderId"]) if has_ord else None
            b_ord_snap = b_ord_ref.get(transaction=tx) if b_ord_ref else None
            s_ord_snap = s_ord_ref.get(transaction=tx) if s_ord_ref else None

            patch = {
                "status": "cancelled",
                "processingStatus": "closed",
                "errorStatus": "",
                "completedAtMs": cur.get("completedAtMs") or cur_ms,
                "callSummary": "Cancelled by buyer before completion.",
                "updatedAt": core.server_timestamp(),
            }
            tx.update(doc_ref, patch)
            tx.update(s_ref, patch)
            if idx_snap.exists:
                tx.update(idx_ref, {"status": "cancelled", "processingStatus": "closed", "updatedAtMs": cur_ms})
            if has_ord:
                _sync_order_call_state_tx(
                    tx,
                    b_order_ref=b_ord_ref,
                    b_order_snap=b_ord_snap,
                    s_order_ref=s_ord_ref,
                    s_order_snap=s_ord_snap,
                    supplier_order_id=cur["supplierOrderId"],
                    existing_call=cur,
                    status="cancelled",
                    processing_status="closed",
                    error_status="",
                    attempts=cur.get("attempts") or 0,
                    duration_seconds=cur.get("durationSeconds") or 0,
                    initiated_at_ms=cur.get("initiatedAtMs"),
                    completed_at_ms=cur.get("completedAtMs") or cur_ms,
                    call_summary="Cancelled by buyer before completion.",
                    extracted=cur.get("extracted"),
                    transcript=cur.get("transcript"),
                    transcript_available=cur.get("transcriptAvailable") is True,
                    session_id=cur.get("sessionId") or "",
                    agent_ref=cur.get("agentRef") or _resolve_safe_agent_ref(cur.get("mode") or "mock_demo"),
                    cur_ms=cur_ms,
                )
            did_cancel[0] = True

        try:
            _tx(db.transaction())
        except Exception as exc:
            core._raise_firestore_config_error(exc, "cancel_pending_calls")
            raise
        if did_cancel[0]:
            cancelled += 1

    if cancelled > 0:
        write_audit_log(user, action="call.cancelled", resource_type="call_batch", resource_id=batch_id)
    return {"success": True, "batchId": batch_id, "cancelledCount": cancelled}


def list_buyer_call_batches(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "calls:read")
    if user.role != "buyer":
        audit_denied(user, "call_batches", None)
        raise MarketplaceError("permission-denied", "Only buyers can view call batches.")
    obj = data or {}
    validate_request_size(obj, 1000)
    validate_object(obj, ["limit"])
    limit = 10 if obj.get("limit") is None else int_in_range(obj.get("limit"), "limit", 1, 25)
    consume_rate_limit(user.uid, user.role, "record_list")

    b_snaps = list(tenant_col(user.uid, "call_batches").stream())
    c_snaps = list(tenant_col(user.uid, "calls").stream())
    calls_by_batch: dict[str, list[dict[str, Any]]] = {}
    c_views = [_safe_call_view(d.to_dict() or {}) for d in c_snaps]
    c_views.sort(key=lambda c: int(c.get("createdAtMs") or 0), reverse=True)
    for c in c_views[:60]:
        calls_by_batch.setdefault(c["batchId"], []).append(c)

    b_docs = [d.to_dict() or {} for d in b_snaps]
    b_docs.sort(key=lambda b: int(b.get("createdAtMs") or 0), reverse=True)
    batches = []
    for b in b_docs[:limit]:
        batches.append({
            "batchId": b["batchId"],
            "mode": b.get("mode") or "mock_demo",
            "callMode": b.get("callMode") or ("real_test" if b.get("isDemoMode") is False else "mock_demo"),
            "isDemoMode": b.get("isDemoMode") is not False,
            "language": b.get("language") or "en-IN",
            "maxConcurrentCalls": b.get("maxConcurrentCalls") or 2,
            "quantity": b.get("quantity"),
            "machineModel": b.get("machineModel") or "",
            "partNumber": b.get("partNumber") or "",
            "brand": b.get("brand") or "",
            "callPurpose": b.get("callPurpose") or "",
            "authorizedAtMs": b.get("authorizedAtMs") or b.get("createdAtMs") or 0,
            "calls": calls_by_batch.get(b["batchId"], []),
        })
    return {"success": True, "batches": batches}


def list_supplier_calls(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "calls:read")
    if user.role != "supplier":
        audit_denied(user, "supplier_calls", None)
        raise MarketplaceError("permission-denied", "Only suppliers can view incoming calls.")
    obj = data or {}
    validate_request_size(obj, 1000)
    validate_object(obj, ["limit"])
    limit = 25 if obj.get("limit") is None else int_in_range(obj.get("limit"), "limit", 1, 50)
    consume_rate_limit(user.uid, user.role, "record_list")

    snaps = list(tenant_col(user.uid, "calls").stream())
    calls = [_safe_call_view(d.to_dict() or {}) for d in snaps]
    calls.sort(key=lambda c: int(c.get("createdAtMs") or 0), reverse=True)
    return {"success": True, "calls": calls[:limit]}


def authorize_order_supplier_calls(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "calls:approve")
    if user.role != "buyer":
        audit_denied(user, "order_call_authorize", None)
        raise MarketplaceError("permission-denied", "Only buyers can authorize order supplier calls.")
    obj = data or {}
    validate_request_size(obj, 6000)
    validate_object(
        obj,
        ["idempotencyKey", "orderId", "supplierMatchIds", "callPurpose", "language", "maxConcurrentCalls", "buyerConfirmation", "recordingNoticeAcknowledged", "callMode", "testCallConfirmation"],
    )
    if obj.get("buyerConfirmation") is not True or obj.get("recordingNoticeAcknowledged") is not True:
        raise MarketplaceError("failed-precondition", "Explicit buyer authorization and disclosure acknowledgment required.")
    key = required_string(obj.get("idempotencyKey"), "idempotencyKey", 128)
    order_id = require_hex_id(obj.get("orderId"), "orderId")
    raw_ids = obj.get("supplierMatchIds")
    if not isinstance(raw_ids, list) or not (1 <= len(raw_ids) <= 5):
        raise MarketplaceError("invalid-argument", "Select 1 to 5 matched suppliers for calls.")
    match_ids = sorted({require_hex_id(i, "supplierMatchId") for i in raw_ids})
    call_mode = "mock_demo" if obj.get("callMode") is None else validate_enum(obj.get("callMode"), CALL_MODES, "callMode")
    if call_mode == "real_test":
        if len(match_ids) != 1:
            raise MarketplaceError("invalid-argument", "Real test calls allow only 1 supplier; real batch calls blocked.")
        if obj.get("maxConcurrentCalls") is not None and obj.get("maxConcurrentCalls") != 1:
            raise MarketplaceError("invalid-argument", "Real test calls cannot use batch concurrency > 1.")
        if obj.get("testCallConfirmation") is not True:
            raise MarketplaceError("failed-precondition", "Explicit TEST CALL confirmation is required before a real call.")
    call_purpose = optional_string(obj.get("callPurpose"), "callPurpose", 500) or "Verify spare part availability, pricing, warranty, and delivery time."
    language = "mr-IN" if obj.get("language") is None else validate_enum(obj.get("language"), CALL_LANGUAGES, "language")
    max_conc = 1 if call_mode == "real_test" else (2 if obj.get("maxConcurrentCalls") is None else int_in_range(obj.get("maxConcurrentCalls"), "maxConcurrentCalls", 1, 3))
    consume_rate_limit(user.uid, user.role, "supplier_call")

    def _run():
        readiness = _get_real_test_call_readiness() if call_mode == "real_test" else None
        if call_mode == "real_test" and (not readiness or not readiness["allowlistConfigured"]):
            raise MarketplaceError("failed-precondition", "Real test-call allowlist number is not configured on backend.")
        if call_mode == "real_test" and (not readiness["providerReady"] or not readiness["providerName"]):
            raise MarketplaceError("failed-precondition", "Real calling is disabled until live telephony provider credentials and number setup are configured: " + " ".join(readiness["missingRequirements"]))
        if call_mode == "real_test":
            _assert_calling_hours_allowed(call_mode)

        db = core.get_db()
        b_ord_ref = tenant_doc(user.uid, "orders", order_id)
        b_pre = b_ord_ref.get()
        if not b_pre.exists or (b_pre.to_dict() or {}).get("buyerUid") != user.uid:
            audit_denied(user, "order", order_id)
            raise MarketplaceError("not-found", "Buyer order not found.")
        pre_ord = b_pre.to_dict() or {}
        if pre_ord.get("status") in ("confirmed", "cancelled"):
            raise MarketplaceError("failed-precondition", "Calls cannot be started on a confirmed or cancelled order.")
        match_map = pre_ord.get("supplierMatchMap") or {}
        one_hour_ago = now_ms() - 3600 * 1000
        targets = []
        seen_sups: set[str] = set()

        for mid in match_ids:
            meta = match_map.get(mid)
            if not meta or not meta.get("supplierUid"):
                raise MarketplaceError("not-found", "Matched supplier entry not found on this order.")
            if meta["supplierUid"] in seen_sups:
                raise MarketplaceError("invalid-argument", "Duplicate supplier selected in the same order call batch.")
            seen_sups.add(meta["supplierUid"])
            sup = load_active_supplier(meta["supplierUid"])
            check = _evaluate_supplier_call_eligibility(sup)
            if not sup or meta["supplierUid"] == user.uid or not check["eligible"]:
                raise MarketplaceError("failed-precondition", check["reason"] or "Selected supplier is not eligible for calls.")
            if call_mode == "real_test" and not constant_time_equal(check["phone"], readiness["allowlistPhone"]):
                audit_denied(user, "real_test_call_destination", mid)
                raise MarketplaceError("permission-denied", "Destination rejected: real test calls only allow the single backend-configured test number.")
            recent_cnt = sum(1 for d in tenant_col(meta["supplierUid"], "calls").stream() if ((d.to_dict() or {}).get("createdAtMs") or 0) >= one_hour_ago)
            if recent_cnt >= 3:
                raise MarketplaceError("resource-exhausted", f"Supplier {sup['companyName']} reached hourly call limit.")
            targets.append({"matchId": mid, "meta": meta, "supplier": sup, "maskedPhone": _mask_phone(check["phone"])})

        batch_id = deterministic_id(user.uid, "ordercallbatch", key)
        batch_ref = tenant_doc(user.uid, "call_batches", batch_id)
        provider_mode = readiness["providerName"] if call_mode == "real_test" else "mock_demo"
        is_demo = call_mode != "real_test"
        agent_ref = _resolve_safe_agent_ref(provider_mode)
        cur_ms = now_ms()
        created_calls = []

        @core.transactional
        def _tx(tx):
            if batch_ref.get(transaction=tx).exists:
                return
            b_snap = b_ord_ref.get(transaction=tx)
            if not b_snap.exists or (b_snap.to_dict() or {}).get("buyerUid") != user.uid:
                raise MarketplaceError("not-found", "Buyer order not found.")
            b_order = b_snap.to_dict() or {}
            if b_order.get("status") in ("confirmed", "cancelled"):
                raise MarketplaceError("failed-precondition", "Calls cannot be started on a confirmed or cancelled order.")

            call_ids = [deterministic_id(order_id, t["matchId"], "order_call_v1") for t in targets]
            b_call_refs = [tenant_doc(user.uid, "calls", cid) for cid in call_ids]
            s_ord_refs = [tenant_doc(t["meta"]["supplierUid"], "orders", t["matchId"]) for t in targets]
            b_call_snaps = [r.get(transaction=tx) for r in b_call_refs]
            s_ord_snaps = [r.get(transaction=tx) for r in s_ord_refs]
            for cs in b_call_snaps:
                if cs.exists:
                    if (cs.to_dict() or {}).get("status") in RETRYABLE_CALL_STATUSES:
                        raise MarketplaceError("failed-precondition", "Use Retry Call to re-attempt a failed or missed call.")
                    raise MarketplaceError("failed-precondition", "Call job already exists for a selected supplier on this order.")

            product_name = b_order.get("productName") or ""
            part_number = b_order.get("partNumber") or ""
            brand = b_order.get("brand") or ""
            machine_model = b_order.get("modelNumber") or ""
            quantity = b_order.get("quantity") or 1
            buyer_order_ref = b_order.get("buyerOrderRef") or f"PO-{order_id[:8].upper()}"

            tx.create(batch_ref, {
                "batchId": batch_id,
                "parentBuyerOrderId": order_id,
                "buyerOrderRef": buyer_order_ref,
                "buyerUid": user.uid,
                "tenantId": user.tenant_id,
                "buyerCompanyName": user.profile["companyName"],
                "mode": provider_mode,
                "callMode": call_mode,
                "isDemoMode": is_demo,
                "agentRef": agent_ref,
                "language": language,
                "maxConcurrentCalls": max_conc,
                "quantity": quantity,
                "machineModel": machine_model,
                "partNumber": part_number,
                "brand": brand,
                "callPurpose": call_purpose,
                "authorizedAtMs": cur_ms,
                "status": "authorized",
                "totalCalls": len(targets),
                "completedCalls": 0,
                "createdAtMs": cur_ms,
                "createdAt": core.server_timestamp(),
                "updatedAt": core.server_timestamp(),
            })
            a_ref, a_data = audit_entry(user.uid, actor_uid=user.uid, actor_role="buyer", action="order_call.approved", resource_type="call_batch", resource_id=batch_id)
            tx.create(a_ref, a_data)

            next_entries = [dict(e) for e in (b_order.get("discoverySuppliers") or [])]
            for idx, t in enumerate(targets):
                cid = call_ids[idx]
                sid = deterministic_id(batch_id, cid, "session")
                s_ord_data = s_ord_snaps[idx].to_dict() if s_ord_snaps[idx].exists else {}
                common = {
                    "callId": cid,
                    "batchId": batch_id,
                    "sessionId": sid,
                    "parentBuyerOrderId": order_id,
                    "buyerOrderRef": buyer_order_ref,
                    "supplierOrderId": t["matchId"],
                    "supplierOrderRef": t["meta"].get("supplierOrderRef") or "",
                    "listingId": t["meta"]["listingId"],
                    "itemId": t["meta"].get("itemId") or "",
                    "buyerUid": user.uid,
                    "supplierUid": t["meta"]["supplierUid"],
                    "productName": s_ord_data.get("matchedProductName") or product_name,
                    "partNumber": part_number or s_ord_data.get("matchedPartNumber") or "",
                    "brand": brand or s_ord_data.get("brand") or "",
                    "machineModel": machine_model,
                    "quantity": quantity,
                    "callPurpose": call_purpose,
                    "language": language,
                    "mode": provider_mode,
                    "callMode": call_mode,
                    "isDemoMode": is_demo,
                    "agentRef": agent_ref,
                    "status": "queued",
                    "processingStatus": "waiting_dispatch",
                    "errorStatus": "",
                    "durationSeconds": 0,
                    "attempts": 0,
                    "providerCallId": "",
                    "informationSource": "phone_call_unconfirmed",
                    "extracted": None,
                    "transcriptAvailable": False,
                    "recordingEnabled": False,
                    "initiatedAtMs": None,
                    "completedAtMs": None,
                    "createdAtMs": cur_ms,
                    "createdAt": core.server_timestamp(),
                    "updatedAt": core.server_timestamp(),
                }
                tx.create(b_call_refs[idx], {**common, "supplierCompanyName": t["supplier"]["companyName"], "maskedPhone": t["maskedPhone"]})
                tx.create(tenant_doc(t["meta"]["supplierUid"], "calls", cid), {**common, "buyerCompanyName": user.profile["companyName"]})
                tx.create(db.collection(CALL_INDEX_COLLECTION).document(cid), {
                    "callId": cid,
                    "batchId": batch_id,
                    "sessionId": sid,
                    "parentBuyerOrderId": order_id,
                    "buyerOrderRef": buyer_order_ref,
                    "supplierOrderId": t["matchId"],
                    "supplierOrderRef": t["meta"].get("supplierOrderRef") or "",
                    "buyerUid": user.uid,
                    "buyerTenantId": user.tenant_id,
                    "supplierUid": t["meta"]["supplierUid"],
                    "supplierCompanyName": t["supplier"]["companyName"],
                    "maskedPhone": t["maskedPhone"],
                    "productName": common["productName"],
                    "partNumber": common["partNumber"],
                    "brand": common["brand"],
                    "machineModel": machine_model,
                    "quantity": quantity,
                    "callPurpose": call_purpose,
                    "language": language,
                    "mode": provider_mode,
                    "callMode": call_mode,
                    "isDemoMode": is_demo,
                    "agentRef": agent_ref,
                    "status": "queued",
                    "processingStatus": "waiting_dispatch",
                    "errorStatus": "",
                    "providerCallId": "",
                    "createdAtMs": cur_ms,
                    "updatedAtMs": cur_ms,
                })
                if s_ord_snaps[idx].exists and s_ord_data.get("supplierUid") == t["meta"]["supplierUid"]:
                    s_next = "supplier_contacted" if s_ord_data.get("status") == "request_submitted" else s_ord_data.get("status")
                    tx.update(s_ord_refs[idx], {
                        "callId": cid,
                        "callBatchId": batch_id,
                        "callStatus": "queued",
                        "callProcessingStatus": "waiting_dispatch",
                        "callErrorStatus": "",
                        "callAttemptCount": 0,
                        "callAgentRef": agent_ref,
                        "callSessionId": sid,
                        "callInformationSource": "phone_call_unconfirmed",
                        "discoveryStatus": "contacted" if s_ord_data.get("discoveryStatus") == "matched" else s_ord_data.get("discoveryStatus"),
                        "status": s_next,
                        "statusHistory": append_status_history(s_ord_data.get("statusHistory"), s_next, "buyer", "Buyer authorized AI voice outreach call.", cur_ms),
                        "updatedAt": core.server_timestamp(),
                    })
                for e in next_entries:
                    if e.get("supplierOrderId") == t["matchId"]:
                        e.update({
                            "callId": cid,
                            "callBatchId": batch_id,
                            "callStatus": "queued",
                            "callProcessingStatus": "waiting_dispatch",
                            "callErrorStatus": "",
                            "callAttemptCount": 0,
                            "callAgentRef": agent_ref,
                            "callInformationSource": "phone_call_unconfirmed",
                        })
                        if e.get("discoveryStatus") == "matched":
                            e["discoveryStatus"] = "contacted"
                            e["contactedAtMs"] = e.get("contactedAtMs") or cur_ms
                created_calls.append({
                    "callId": cid,
                    "batchId": batch_id,
                    "sessionId": sid,
                    "supplierOrderId": t["matchId"],
                    "listingId": t["meta"]["listingId"],
                    "supplierCompanyName": t["supplier"]["companyName"],
                    "maskedPhone": t["maskedPhone"],
                    "productName": common["productName"],
                    "partNumber": common["partNumber"],
                    "status": "queued",
                    "processingStatus": "waiting_dispatch",
                    "mode": provider_mode,
                    "callMode": call_mode,
                    "isDemoMode": is_demo,
                })

            next_buyer_status = compute_buyer_workflow_status(b_order, next_entries)
            tx.update(b_ord_ref, {
                "discoverySuppliers": [sanitize_discovery_entry(e) for e in next_entries],
                "status": next_buyer_status,
                "statusHistory": append_status_history(b_order.get("statusHistory"), next_buyer_status, "buyer", f"Authorized AI voice calls for {len(targets)} supplier(s).", cur_ms),
                "updatedAt": core.server_timestamp(),
            })

        try:
            _tx(db.transaction())
        except Exception as exc:
            core._raise_firestore_config_error(exc, "authorize_order_supplier_calls")
            raise
        return {
            "success": True,
            "orderId": order_id,
            "batchId": batch_id,
            "mode": provider_mode,
            "callMode": call_mode,
            "isDemoMode": is_demo,
            "maxConcurrentCalls": max_conc,
            "calls": created_calls,
        }

    return with_idempotency(
        user,
        "order_call_authorize",
        key,
        {"orderId": order_id, "supplierMatchIds": match_ids, "callPurpose": call_purpose, "language": language, "maxConcurrentCalls": max_conc, "callMode": call_mode},
        _run,
    )


def retry_order_supplier_call(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "calls:approve")
    if user.role != "buyer":
        audit_denied(user, "order_call_retry", None)
        raise MarketplaceError("permission-denied", "Only buyers can retry order supplier calls.")
    obj = data or {}
    validate_request_size(obj, 4000)
    validate_object(
        obj,
        ["idempotencyKey", "orderId", "supplierOrderId", "language", "callMode", "buyerConfirmation", "recordingNoticeAcknowledged", "testCallConfirmation"],
    )
    if obj.get("buyerConfirmation") is not True or obj.get("recordingNoticeAcknowledged") is not True:
        raise MarketplaceError("failed-precondition", "Explicit buyer authorization and disclosure acknowledgment required.")
    key = required_string(obj.get("idempotencyKey"), "idempotencyKey", 128)
    order_id = require_hex_id(obj.get("orderId"), "orderId")
    sup_order_id = require_hex_id(obj.get("supplierOrderId"), "supplierOrderId")
    call_mode = "mock_demo" if obj.get("callMode") is None else validate_enum(obj.get("callMode"), CALL_MODES, "callMode")
    if call_mode == "real_test" and obj.get("testCallConfirmation") is not True:
        raise MarketplaceError("failed-precondition", "Explicit TEST CALL confirmation is required before a real call.")
    language = "mr-IN" if obj.get("language") is None else validate_enum(obj.get("language"), CALL_LANGUAGES, "language")
    consume_rate_limit(user.uid, user.role, "order_call_retry")

    def _run():
        readiness = _get_real_test_call_readiness() if call_mode == "real_test" else None
        if call_mode == "real_test" and (not readiness or not readiness["allowlistConfigured"] or not readiness["providerReady"]):
            raise MarketplaceError("failed-precondition", "Real calling is unavailable: " + " ".join((readiness or {}).get("missingRequirements") or []))
        if call_mode == "real_test":
            _assert_calling_hours_allowed(call_mode)

        db = core.get_db()
        b_ord_ref = tenant_doc(user.uid, "orders", order_id)
        b_pre = b_ord_ref.get()
        if not b_pre.exists or (b_pre.to_dict() or {}).get("buyerUid") != user.uid:
            audit_denied(user, "order", order_id)
            raise MarketplaceError("not-found", "Buyer order not found.")
        pre_ord = b_pre.to_dict() or {}
        meta = (pre_ord.get("supplierMatchMap") or {}).get(sup_order_id)
        if not meta or not meta.get("supplierUid"):
            raise MarketplaceError("not-found", "Supplier match not found on this order.")
        sup = load_active_supplier(meta["supplierUid"])
        check = _evaluate_supplier_call_eligibility(sup)
        if not sup or not check["eligible"]:
            raise MarketplaceError("failed-precondition", check["reason"] or "Supplier is not eligible for AI calls.")
        if call_mode == "real_test" and not constant_time_equal(check["phone"], readiness["allowlistPhone"]):
            raise MarketplaceError("permission-denied", "Destination rejected: real test calls only allow the single backend-configured test number.")
        one_hour_ago = now_ms() - 3600 * 1000
        recent_cnt = sum(1 for d in tenant_col(meta["supplierUid"], "calls").stream() if ((d.to_dict() or {}).get("createdAtMs") or 0) >= one_hour_ago)
        if recent_cnt >= 3:
            raise MarketplaceError("resource-exhausted", f"Supplier {sup['companyName']} reached hourly call limit.")

        call_id = deterministic_id(order_id, sup_order_id, "order_call_v1")
        retry_batch_id = deterministic_id(user.uid, "ordercallretry", key)
        provider_mode = readiness["providerName"] if call_mode == "real_test" else "mock_demo"
        is_demo = call_mode != "real_test"
        agent_ref = _resolve_safe_agent_ref(provider_mode)
        cur_ms = now_ms()
        resp_call = [None]

        @core.transactional
        def _tx(tx):
            retry_batch_ref = tenant_doc(user.uid, "call_batches", retry_batch_id)
            b_call_ref = tenant_doc(user.uid, "calls", call_id)
            s_call_ref = tenant_doc(meta["supplierUid"], "calls", call_id)
            idx_ref = db.collection(CALL_INDEX_COLLECTION).document(call_id)
            s_ord_ref = tenant_doc(meta["supplierUid"], "orders", sup_order_id)

            batch_snap = retry_batch_ref.get(transaction=tx)
            b_ord_snap = b_ord_ref.get(transaction=tx)
            b_call_snap = b_call_ref.get(transaction=tx)
            s_ord_snap = s_ord_ref.get(transaction=tx)
            idx_snap = idx_ref.get(transaction=tx)
            if batch_snap.exists:
                return
            if not b_ord_snap.exists or (b_ord_snap.to_dict() or {}).get("buyerUid") != user.uid:
                raise MarketplaceError("not-found", "Buyer order not found.")
            if not b_call_snap.exists:
                raise MarketplaceError("not-found", "No existing call record found to retry.")
            b_order = b_ord_snap.to_dict() or {}
            if b_order.get("status") in ("confirmed", "cancelled"):
                raise MarketplaceError("failed-precondition", "Cannot retry calls on a confirmed or cancelled order.")
            existing = b_call_snap.to_dict() or {}
            if existing.get("status") not in RETRYABLE_CALL_STATUSES:
                raise MarketplaceError("failed-precondition", "Only failed, missed, busy, or cancelled calls can be retried.")
            prior_attempts = int(existing.get("attempts") or 0)
            if prior_attempts >= MAX_ORDER_CALL_ATTEMPTS:
                raise MarketplaceError("failed-precondition", "Maximum retry attempts reached for this supplier on order.")

            new_sid = deterministic_id(retry_batch_id, call_id, "session")
            tx.create(retry_batch_ref, {
                "batchId": retry_batch_id,
                "parentBuyerOrderId": order_id,
                "buyerOrderRef": b_order.get("buyerOrderRef") or "",
                "buyerUid": user.uid,
                "tenantId": user.tenant_id,
                "buyerCompanyName": user.profile["companyName"],
                "mode": provider_mode,
                "callMode": call_mode,
                "isDemoMode": is_demo,
                "agentRef": agent_ref,
                "language": language,
                "maxConcurrentCalls": 1,
                "quantity": b_order.get("quantity") or 1,
                "machineModel": b_order.get("modelNumber") or "",
                "partNumber": b_order.get("partNumber") or "",
                "brand": b_order.get("brand") or "",
                "callPurpose": existing.get("callPurpose") or "Retry spare part availability and quotation inquiry.",
                "authorizedAtMs": cur_ms,
                "status": "authorized",
                "totalCalls": 1,
                "completedCalls": 0,
                "isRetry": True,
                "createdAtMs": cur_ms,
                "createdAt": core.server_timestamp(),
                "updatedAt": core.server_timestamp(),
            })
            call_patch = {
                "batchId": retry_batch_id,
                "sessionId": new_sid,
                "language": language,
                "mode": provider_mode,
                "callMode": call_mode,
                "isDemoMode": is_demo,
                "agentRef": agent_ref,
                "status": "queued",
                "processingStatus": "waiting_dispatch",
                "errorStatus": "",
                "completedAtMs": None,
                "providerCallId": "",
                "updatedAt": core.server_timestamp(),
            }
            tx.update(b_call_ref, call_patch)
            tx.update(s_call_ref, call_patch)
            if idx_snap.exists:
                tx.update(idx_ref, {
                    "batchId": retry_batch_id,
                    "sessionId": new_sid,
                    "language": language,
                    "mode": provider_mode,
                    "callMode": call_mode,
                    "isDemoMode": is_demo,
                    "agentRef": agent_ref,
                    "status": "queued",
                    "processingStatus": "waiting_dispatch",
                    "errorStatus": "",
                    "providerCallId": "",
                    "updatedAtMs": cur_ms,
                })
            _sync_order_call_state_tx(
                tx,
                b_order_ref=b_ord_ref,
                b_order_snap=b_ord_snap,
                s_order_ref=s_ord_ref,
                s_order_snap=s_ord_snap,
                supplier_order_id=sup_order_id,
                existing_call={**existing, "batchId": retry_batch_id},
                status="queued",
                processing_status="waiting_dispatch",
                error_status="",
                attempts=prior_attempts,
                duration_seconds=existing.get("durationSeconds") or 0,
                initiated_at_ms=existing.get("initiatedAtMs"),
                completed_at_ms=None,
                call_summary=existing.get("callSummary") or "",
                extracted=existing.get("extracted"),
                transcript=existing.get("transcript"),
                transcript_available=existing.get("transcriptAvailable") is True,
                session_id=new_sid,
                agent_ref=agent_ref,
                cur_ms=cur_ms,
            )
            resp_call[0] = {
                "callId": call_id,
                "batchId": retry_batch_id,
                "sessionId": new_sid,
                "supplierOrderId": sup_order_id,
                "status": "queued",
                "processingStatus": "waiting_dispatch",
                "mode": provider_mode,
                "callMode": call_mode,
                "isDemoMode": is_demo,
            }

        try:
            _tx(db.transaction())
        except Exception as exc:
            core._raise_firestore_config_error(exc, "retry_order_supplier_call")
            raise
        return {
            "success": True,
            "orderId": order_id,
            "batchId": retry_batch_id,
            "callMode": call_mode,
            "isDemoMode": is_demo,
            "mode": provider_mode,
            "calls": [resp_call[0]] if resp_call[0] else [],
        }

    return with_idempotency(
        user,
        "order_call_authorize",
        key,
        {"orderId": order_id, "supplierOrderId": sup_order_id, "language": language, "callMode": call_mode},
        _run,
    )


def list_order_calls(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "calls:read")
    obj = data or {}
    validate_request_size(obj, 1000)
    validate_object(obj, ["orderId"])
    order_id = require_hex_id(obj.get("orderId"), "orderId")
    consume_rate_limit(user.uid, user.role, "record_list")

    ord_snap = tenant_doc(user.uid, "orders", order_id).get()
    if not ord_snap.exists:
        audit_denied(user, "order", order_id)
        raise MarketplaceError("not-found", "Order not found.")
    order = ord_snap.to_dict() or {}
    is_buyer = user.role == "buyer" and order.get("buyerUid") == user.uid
    is_supplier = user.role == "supplier" and order.get("supplierUid") == user.uid
    if not is_buyer and not is_supplier:
        audit_denied(user, "order", order_id)
        raise MarketplaceError("not-found", "Order not found.")

    c_snaps = [d.to_dict() or {} for d in tenant_col(user.uid, "calls").stream()]
    c_snaps.sort(key=lambda c: int(c.get("createdAtMs") or 0), reverse=True)
    matching = [
        _safe_call_view(c)
        for c in c_snaps[:60]
        if (c.get("parentBuyerOrderId") == order_id if is_buyer else c.get("supplierOrderId") == order_id)
    ]
    return {"success": True, "orderId": order_id, "calls": matching}


def get_buyer_calling_workspace_context(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "calls:approve")
    if user.role != "buyer":
        audit_denied(user, "buyer_voice_workspace", None)
        raise MarketplaceError("permission-denied", "Only authenticated buyers can access voice calling.")
    consume_rate_limit(user.uid, user.role, "record_list")

    enq_docs = [d for d in tenant_col(user.uid, "enquiries").stream()]
    ord_docs = [d for d in tenant_col(user.uid, "orders").stream()]
    quo_docs = [d for d in tenant_col(user.uid, "quotations").stream()]

    enq_docs.sort(key=lambda d: ts_to_ms((d.to_dict() or {}).get("createdAt")) or 0, reverse=True)
    ord_docs.sort(key=lambda d: ts_to_ms((d.to_dict() or {}).get("createdAt")) or 0, reverse=True)
    quo_docs.sort(key=lambda d: ts_to_ms((d.to_dict() or {}).get("createdAt")) or 0, reverse=True)

    active_enquiries = []
    for d in enq_docs[:20]:
        e = d.to_dict() or {}
        if e.get("status") not in ("cancelled", "archived"):
            active_enquiries.append({
                "enquiryId": d.id,
                "modelNumber": e.get("modelNumber") or "",
                "partNumber": e.get("partNumber") or "",
                "brand": e.get("brand") or "",
                "quantity": e.get("quantity") or 1,
                "description": e.get("description") or "",
                "deliveryAddress": e.get("deliveryAddress") or "",
                "status": e.get("status") or "submitted",
                "createdAtMs": ts_to_ms(e.get("createdAt")),
            })

    all_orders = []
    for d in ord_docs[:25]:
        o = d.to_dict() or {}
        all_orders.append({
            "orderId": o.get("orderId") or d.id,
            "buyerOrderRef": o.get("buyerOrderRef") or d.id[:8].upper(),
            "enquiryId": o.get("enquiryId") or "",
            "productName": o.get("productName") or "",
            "partNumber": o.get("partNumber") or "",
            "modelNumber": o.get("modelNumber") or "",
            "brand": o.get("brand") or "",
            "description": o.get("description") or "",
            "quantity": o.get("quantity") or 1,
            "deliveryAddress": o.get("deliveryAddress") or "",
            "status": o.get("status") or "request_submitted",
            "createdAtMs": ts_to_ms(o.get("createdAt")),
        })

    done = {"confirmed", "completed", "cancelled"}
    active_orders = [o for o in all_orders if o["status"] not in done]
    past_orders = [o for o in all_orders if o["status"] in done]
    saved_quotations = [
        {
            "quoteId": (q := d.to_dict() or {}).get("quoteId") or d.id,
            "productName": q.get("productName") or "",
            "partNumber": q.get("partNumber") or "",
            "brand": q.get("brand") or "",
            "requestedQuantity": q.get("requestedQuantity") or 1,
            "deliveryLocation": q.get("deliveryLocation") or "",
            "status": q.get("status") or "requested",
        }
        for d in quo_docs[:20]
    ]

    addr = user.profile.get("deliveryAddress")
    formatted_loc = (addr.get("formattedAddress") if isinstance(addr, dict) else "") or user.profile.get("location") or ""
    return {
        "success": True,
        "buyerContext": {
            "uid": user.uid,
            "name": user.profile.get("name") or "",
            "companyName": user.profile.get("companyName") or "",
            "email": user.profile.get("email") or "",
            "phone": user.profile.get("phone") or "",
            "location": formatted_loc,
            "preferredLanguage": user.profile.get("preferredLanguage") or "en-IN",
        },
        "activeEnquiries": active_enquiries,
        "activeOrders": active_orders,
        "pastCompletedOrders": past_orders,
        "savedQuotations": saved_quotations,
    }


def discover_suppliers_for_calling(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    import logging
    disc_logger = logging.getLogger("partbridge.marketplace.calls")

    user = require_permission(caller_uid, "marketplace:search")
    if user.role != "buyer":
        audit_denied(user, "buyer_supplier_discovery", None)
        raise MarketplaceError("permission-denied", "Only buyers can discover verified supplier contacts for calling.")
    obj = data or {}
    validate_request_size(obj, 2000)
    validate_object(obj, ["partNumber", "machineModel", "brand", "keywords", "limit"])
    part_number = optional_string(obj.get("partNumber"), "partNumber", 80)
    machine_model = optional_string(obj.get("machineModel"), "machineModel", 100)
    brand = optional_string(obj.get("brand"), "brand", 80)
    keywords = optional_string(obj.get("keywords"), "keywords", 200)
    limit = 10 if obj.get("limit") is None else int_in_range(obj.get("limit"), "limit", 1, 20)
    has_query = bool(part_number or machine_model or brand or keywords)
    consume_rate_limit(user.uid, user.role, "catalogue_search")

    col = core.get_db().collection(LISTINGS_COLLECTION)
    jobs: list[tuple[str, int, Any]] = []
    if part_number and normalize_code(part_number):
        jobs.append(("part_number", 100, query_where(col, "partNumberNorm", "==", normalize_code(part_number)).limit(50)))
    if machine_model and normalize_code(machine_model):
        jobs.append(("machine_model", 60, query_where(col, "compatibleModelsNorm", "array_contains", normalize_code(machine_model)).limit(50)))
    if brand and normalize_code(brand):
        jobs.append(("brand", 20, query_where(col, "brandNorm", "==", normalize_code(brand)).limit(50)))
    tokens = tokenize(" ".join(x for x in (keywords, part_number, machine_model, brand) if x), 10)
    if tokens:
        jobs.append(("keyword", 0, query_where(col, "searchTokens", "array_contains_any", tokens).limit(50)))

    found: dict[str, dict[str, Any]] = {}
    filtered_out: dict[str, int] = {
        "not_approved": 0,
        "self_listing": 0,
        "inactive_supplier": 0,
        "missing_opt_in": 0,
        "invalid_phone": 0,
    }
    listings_scanned = 0
    for reason, weight, q in jobs:
        for doc in q.stream():
            listings_scanned += 1
            listing = doc.to_dict() or {}
            if listing.get("status") != "approved":
                filtered_out["not_approved"] += 1
                continue
            if listing.get("supplierUid") == user.uid:
                filtered_out["self_listing"] += 1
                continue
            entry = found.setdefault(doc.id, {"listing": listing, "score": 0, "reasons": set()})
            entry["score"] += weight
            if reason == "keyword":
                hits = sum(1 for t in tokens if t in (listing.get("searchTokens") or []))
                entry["score"] += hits * 10
            entry["reasons"].add(reason)

    # Case-insensitive partial substring fallback across approved listings.
    fallback_used = "none"
    if has_query and len(found) < limit:
        p_sub = normalize_code(part_number).lower() if part_number else ""
        m_sub = normalize_code(machine_model).lower() if machine_model else ""
        b_sub = normalize_code(brand).lower() if brand else ""
        kw_subs = [t.lower() for t in tokens]
        for doc in query_where(col, "status", "==", "approved").limit(100).stream():
            listings_scanned += 1
            if doc.id in found:
                continue
            listing = doc.to_dict() or {}
            if listing.get("status") != "approved":
                filtered_out["not_approved"] += 1
                continue
            if listing.get("supplierUid") == user.uid:
                filtered_out["self_listing"] += 1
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

    # If no product is selected yet OR no listings matched the query, show available approved listings
    # so the buyer sees real suppliers and their exact call opt-in status instead of an empty screen.
    if not found:
        fallback_used = "all_approved_listings" if has_query else "unfiltered_approved_listings"
        for doc in query_where(col, "status", "==", "approved").limit(50).stream():
            listings_scanned += 1
            listing = doc.to_dict() or {}
            if listing.get("status") != "approved":
                filtered_out["not_approved"] += 1
                continue
            if listing.get("supplierUid") == user.uid:
                filtered_out["self_listing"] += 1
                continue
            found[doc.id] = {"listing": listing, "score": 1, "reasons": {"available_supplier"}}

    sup_uids = {e["listing"]["supplierUid"] for e in found.values()}
    sup_map = {uid: p for uid in sup_uids if (p := load_active_supplier(uid)) is not None}

    suppliers = []
    for lid, e in found.items():
        sup = sup_map.get(e["listing"]["supplierUid"])
        if not sup:
            filtered_out["inactive_supplier"] += 1
            continue
        pub = public_listing_view(lid, e["listing"], sup)
        check = _evaluate_supplier_call_eligibility(sup)
        if not check["eligible"]:
            if check.get("issueCode") in ("missing_opt_in", "missing_opt_in_and_phone"):
                filtered_out["missing_opt_in"] += 1
            elif check.get("issueCode") == "invalid_phone":
                filtered_out["invalid_phone"] += 1
        penalty = 50 if e["listing"].get("availability") == "out_of_stock" else 0
        loc_parts = list(dict.fromkeys(p for p in (pub.get("shopAddress"), pub.get("city"), pub.get("state")) if p))
        suppliers.append({
            "listingId": lid,
            "supplierRef": deterministic_id(e["listing"]["supplierUid"], "sup_ref"),
            "companyName": sup.get("companyName") or pub["companyName"],
            "contactPerson": sup.get("name") or "",
            "phone": _mask_phone(check["phone"]) if check["phone"] else (_mask_phone(sup.get("phone")) if sup.get("phone") else "Not shared"),
            "email": "",
            "location": ", ".join(loc_parts) if loc_parts else pub["location"],
            "latitude": pub["latitude"],
            "longitude": pub["longitude"],
            "productName": pub["productName"],
            "partNumber": pub["partNumber"],
            "brand": pub["brand"],
            "compatibleModels": pub["compatibleModels"] or [],
            "availability": pub["availability"],
            "leadTimeDays": pub["leadTimeDays"],
            "aiCallEligible": check["eligible"],
            "allow_ai_calls": check["eligible"],
            "callIneligibleReason": check["reason"],
            "issueCode": check.get("issueCode"),
            "actionRequired": check.get("actionRequired"),
            "preferredLanguage": (sup.get("aiCallConsent") or {}).get("preferredLanguage") or sup.get("preferredLanguage") or "mr-IN",
            "matchReasons": sorted(e["reasons"]),
            "relevance": e["score"] - penalty,
        })

    # Final fallback: if marketplace_listings is empty or has no active supplier listings,
    # surface active registered suppliers from `users` so Section 3 shows real accounts and opt-in status.
    suppliers_scanned = len(sup_uids)
    if not suppliers:
        fallback_used = "active_suppliers"
        for doc in query_where(core.get_db().collection("users"), "role", "==", "supplier").limit(50).stream():
            suppliers_scanned += 1
            sup = doc.to_dict() or {}
            if sup.get("status") != "active" or sup.get("uid") == user.uid:
                filtered_out["inactive_supplier"] += 1
                continue
            check = _evaluate_supplier_call_eligibility(sup)
            if not check["eligible"]:
                if check.get("issueCode") in ("missing_opt_in", "missing_opt_in_and_phone"):
                    filtered_out["missing_opt_in"] += 1
                elif check.get("issueCode") == "invalid_phone":
                    filtered_out["invalid_phone"] += 1
            loc_parts = list(dict.fromkeys(p for p in (sup.get("shopAddress"), sup.get("city"), sup.get("state")) if p))
            suppliers.append({
                "listingId": deterministic_id(doc.id, "supplier_profile"),
                "supplierRef": deterministic_id(doc.id, "sup_ref"),
                "companyName": sup.get("companyName") or sup.get("name") or "Supplier",
                "contactPerson": sup.get("name") or "",
                "phone": _mask_phone(check["phone"]) if check["phone"] else (_mask_phone(sup.get("phone")) if sup.get("phone") else "Not shared"),
                "email": "",
                "location": ", ".join(loc_parts) if loc_parts else (sup.get("location") or ""),
                "latitude": float(sup["latitude"]) if is_number(sup.get("latitude")) else None,
                "longitude": float(sup["longitude"]) if is_number(sup.get("longitude")) else None,
                "productName": "No listed item yet",
                "partNumber": "—",
                "brand": "—",
                "compatibleModels": [],
                "availability": "limited",
                "leadTimeDays": 0,
                "aiCallEligible": check["eligible"],
                "allow_ai_calls": check["eligible"],
                "callIneligibleReason": check["reason"],
                "issueCode": check.get("issueCode"),
                "actionRequired": check.get("actionRequired"),
                "preferredLanguage": (sup.get("aiCallConsent") or {}).get("preferredLanguage") or sup.get("preferredLanguage") or "mr-IN",
                "matchReasons": ["active_supplier_profile"],
                "relevance": 0,
            })

    disc_logger.info(
        "discover_suppliers_for_calling: has_query=%s fallback=%s listings_scanned=%d suppliers_scanned=%d returned=%d filtered_out=%s",
        has_query,
        fallback_used,
        listings_scanned,
        suppliers_scanned,
        min(len(suppliers), limit),
        filtered_out,
    )
    suppliers.sort(key=lambda s: (bool(s.get("aiCallEligible")), s["relevance"]), reverse=True)
    return {"success": True, "suppliers": suppliers[:limit]}


def list_buyer_voice_quotations(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "quotations:read")
    if user.role != "buyer":
        audit_denied(user, "buyer_voice_quotations", None)
        raise MarketplaceError("permission-denied", "Only buyers can access AI voice quotation results.")
    obj = data or {}
    validate_request_size(obj, 1000)
    validate_object(obj, ["limit"])
    limit = 40 if obj.get("limit") is None else int_in_range(obj.get("limit"), "limit", 1, 100)
    consume_rate_limit(user.uid, user.role, "record_list")

    docs = [d for d in tenant_col(user.uid, "voice_quotations").stream()]
    docs.sort(key=lambda d: int((d.to_dict() or {}).get("collectedAtMs") or 0), reverse=True)
    records = []
    for d in docs[:limit]:
        r = d.to_dict() or {}
        records.append({
            "id": d.id,
            "quotationId": r.get("quotationId") or d.id,
            "callId": r.get("callId") or d.id,
            "batchId": r.get("batchId") or "",
            "callSessionId": r.get("callSessionId") or "",
            "enquiryId": r.get("enquiryId") or "",
            "productId": r.get("productId") or "",
            "listingId": r.get("listingId") or "",
            "supplierId": r.get("supplierId") or "",
            "supplierCompanyName": r.get("supplierCompanyName") or "Verified Supplier",
            "supplierContactPerson": r.get("supplierContactPerson") or "",
            "supplierPhone": (
                r["supplierPhone"]
                if isinstance(r.get("supplierPhone"), str) and "•" in r["supplierPhone"]
                else (_mask_phone(r.get("supplierPhone")) if r.get("supplierPhone") else "Not shared")
            ),
            "supplierLocation": r.get("supplierLocation") or "",
            "productName": r.get("productName") or "Spare Part",
            "partNumber": r.get("partNumber") or "",
            "modelNumber": r.get("modelNumber") or "",
            "brand": r.get("brand") or "",
            "requestedQuantity": r.get("requestedQuantity") or 1,
            "callStatus": r.get("callStatus") or "completed",
            "callDuration": r.get("callDuration") or 0,
            "availability": r.get("availability") or "unknown",
            "unitPrice": r["unitPrice"] if is_number(r.get("unitPrice")) else None,
            "currency": r.get("currency") or "INR",
            "availableQuantity": r["availableQuantity"] if is_number(r.get("availableQuantity")) else None,
            "deliveryTimeDays": r["deliveryTimeDays"] if is_number(r.get("deliveryTimeDays")) else None,
            "deliveryEstimate": r.get("deliveryEstimate") or "unknown",
            "moq": r["moq"] if is_number(r.get("moq")) else None,
            "shippingCost": r["shippingCost"] if is_number(r.get("shippingCost")) else None,
            "bulkPricing": r.get("bulkPricing") or "unknown",
            "warranty": r.get("warranty") or "unknown",
            "paymentTerms": r.get("paymentTerms") or "unknown",
            "taxInfo": r.get("taxInfo") or "unknown",
            "supplierRemarks": r.get("supplierRemarks") or "",
            "callSummary": r.get("callSummary") or "",
            "status": r.get("status") or "no_response",
            "informationSource": r.get("informationSource") or "ai_voice_call",
            "isFormalQuotation": False,
            "collectedAtMs": r.get("collectedAtMs") or 0,
        })
    return {"success": True, "records": records}
