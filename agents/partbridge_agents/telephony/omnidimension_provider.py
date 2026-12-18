"""OmniDimension outbound voice call and post-call webhook adapter (omnidim.io/api/v1)."""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import uuid
from typing import Any, Optional
from urllib.parse import parse_qs, urlparse

import requests

from .call_security import (
    assert_real_call_allowed,
    get_test_call_allowlist_number,
    verify_webhook_url_signature,
)
from .provider import (
    CallInitiationRequest,
    CallInitiationResponse,
    ProviderWebhookEvent,
    TelephonyConfigurationError,
    TelephonyProvider,
    TelephonyProviderError,
)
from .voice_agent import _OPT_OUT_RE

OMNIDIMENSION_EXTRACTION_SCHEMA: list[dict[str, str]] = [
    {"key": "requested_part_number", "prompt": "Part number confirmed by the supplier or 'unknown'."},
    {"key": "compatible_models", "prompt": "Machine/model compatibility stated by the supplier or 'unknown'."},
    {"key": "availability", "prompt": "Availability status stated: in_stock, limited, out_of_stock, or unknown."},
    {"key": "available_quantity", "prompt": "Exact available quantity integer stated, or null if not stated."},
    {"key": "part_grade", "prompt": "Part type stated: oem, aftermarket, genuine, refurbished, or unknown."},
    {"key": "condition", "prompt": "Part condition stated: new, used, refurbished, or unknown."},
    {"key": "unit_price", "prompt": "Numeric unit price in currency stated, or null if unquoted."},
    {"key": "taxes", "prompt": "Tax details such as GST percentage stated, or 'unknown'."},
    {"key": "shipping_charges", "prompt": "Numeric shipping or freight charge stated, or null if not stated."},
    {"key": "total_estimated_price", "prompt": "Numeric total estimated price if stated, or null."},
    {"key": "warranty", "prompt": "Warranty terms stated by the supplier, or 'unknown'."},
    {"key": "return_policy", "prompt": "Return policy stated by the supplier, or 'unknown'."},
    {"key": "delivery_estimate", "prompt": "Delivery lead time/estimate stated by the supplier, or 'unknown'."},
    {"key": "supplier_acceptance", "prompt": "Whether the supplier can supply: willing_to_supply, rejected, or unknown."},
]

_STATUS_MAP: dict[str, str] = {
    "queued": "queued",
    "initiated": "initiating",
    "initiating": "initiating",
    "ringing": "ringing",
    "in-progress": "connected",
    "in_progress": "connected",
    "answered": "connected",
    "connected": "connected",
    "completed": "completed",
    "voicemail_detected": "no_answer",
    "no-answer": "no_answer",
    "no_answer": "no_answer",
    "busy": "busy",
    "rejected": "rejected",
    "failed": "failed",
    "canceled": "cancelled",
    "cancelled": "cancelled",
}


def _clean_text(value: Any, fallback: str = "unknown") -> str:
    if value is None:
        return fallback
    text = str(value).strip()
    if not text or text.lower() in {"none", "n/a", "na", "null", "not mentioned", "not stated"}:
        return fallback
    return text[:300]


def _clean_int(value: Any) -> Optional[int]:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int) and value >= 0:
        return value
    if isinstance(value, float) and value >= 0:
        return int(round(value))
    try:
        parsed = int(float(str(value).strip().replace(",", "")))
        return parsed if parsed >= 0 else None
    except (TypeError, ValueError):
        return None


def _clean_float(value: Any, *, allow_zero: bool = True) -> Optional[float]:
    if isinstance(value, bool) or value is None:
        return None
    try:
        num = float(str(value).strip().replace(",", "").lstrip("₹$€"))
    except (TypeError, ValueError):
        return None
    if num < 0 or (not allow_zero and num <= 0):
        return None
    return round(num, 2)


def _normalize_transcript(raw_conv: Any) -> Optional[str]:
    if isinstance(raw_conv, str) and raw_conv.strip():
        return raw_conv.strip()[:8000]
    if isinstance(raw_conv, list):
        lines: list[str] = []
        for turn in raw_conv:
            if not isinstance(turn, dict):
                continue
            speaker = str(turn.get("role") or turn.get("speaker") or "speaker").strip()
            text = str(turn.get("content") or turn.get("text") or turn.get("message") or "").strip()
            if text:
                lines.append(f"{speaker}: {text}")
        if lines:
            return "\n".join(lines)[:8000]
    return None


def parse_omnidimension_extraction(payload: dict[str, Any]) -> dict[str, Any]:
    """Normalize OmniDimension post-call summary & extracted variables safely without guessing missing values."""
    raw_vars = (
        payload.get("extracted_variables")
        or payload.get("extracted_information")
        or payload.get("extracted")
        or {}
    )
    if not isinstance(raw_vars, dict):
        raw_vars = {}

    raw_avail = _clean_text(raw_vars.get("availability"), "unknown").lower()
    if raw_avail in {"available", "yes", "in stock", "in_stock"}:
        availability = "in_stock"
    elif raw_avail in {"limited", "low", "partial"}:
        availability = "limited"
    elif raw_avail in {"no", "unavailable", "out of stock", "out_of_stock"}:
        availability = "out_of_stock"
    else:
        availability = "unknown"

    raw_grade = _clean_text(raw_vars.get("part_grade"), "unknown").lower()
    if raw_grade not in {"oem", "aftermarket", "genuine", "refurbished"}:
        raw_grade = "unknown"

    raw_cond = _clean_text(raw_vars.get("condition"), "unknown").lower()
    if raw_cond not in {"new", "used", "refurbished"}:
        raw_cond = "unknown"

    raw_accept = _clean_text(raw_vars.get("supplier_acceptance"), "unknown").lower()
    if raw_accept in {"yes", "accept", "accepted", "willing", "willing_to_supply"}:
        supplier_decision = "willing_to_supply"
    elif raw_accept in {"no", "reject", "rejected", "declined", "decline"}:
        supplier_decision = "rejected"
    else:
        supplier_decision = "unknown"

    transcript = _normalize_transcript(payload.get("fullConversation") or payload.get("transcript"))
    opt_out = bool(_OPT_OUT_RE.search(transcript or "")) or bool(raw_vars.get("opt_out_requested") is True)

    delivery_est = _clean_text(raw_vars.get("delivery_estimate"), "unknown")
    delivery_days = _clean_int(raw_vars.get("delivery_time_days"))

    unit_price = _clean_float(raw_vars.get("unit_price"), allow_zero=False)
    avail_qty = _clean_int(raw_vars.get("available_quantity"))
    shipping = _clean_float(raw_vars.get("shipping_charges"), allow_zero=True)
    total_est = _clean_float(raw_vars.get("total_estimated_price"), allow_zero=False)

    summary = str(payload.get("summary") or payload.get("call_summary") or "").strip()
    if not summary:
        summary = "OmniDimension call webhook received; review extracted details carefully before formal quotation."

    return {
        "call_summary": summary[:2000],
        "transcript": transcript,
        "opt_out_requested": opt_out,
        "sentiment": _clean_text(payload.get("sentiment"), "unknown"),
        "extracted": {
            "requestedPartNumber": _clean_text(raw_vars.get("requested_part_number"), "unknown"),
            "compatibleModels": _clean_text(raw_vars.get("compatible_models"), "unknown"),
            "availability": availability,
            "availableQuantity": avail_qty,
            "partGrade": raw_grade,
            "condition": raw_cond,
            "unitPrice": unit_price,
            "currency": _clean_text(raw_vars.get("currency"), "INR").upper()[:10],
            "deliveryTimeDays": delivery_days,
            "deliveryCharges": shipping,
            "totalEstimatedPrice": total_est,
            "taxInfo": _clean_text(raw_vars.get("taxes"), "unknown"),
            "warranty": _clean_text(raw_vars.get("warranty"), "unknown"),
            "returnPolicy": _clean_text(raw_vars.get("return_policy"), "unknown"),
            "deliveryEstimate": delivery_est,
            "supplierDecision": supplier_decision,
            "validityNote": _clean_text(raw_vars.get("validity_note"), "unknown"),
            "supplierNotes": _clean_text(raw_vars.get("supplier_notes"), ""),
            "informationSource": "phone_call_unconfirmed",
        },
    }


class OmniDimensionProvider(TelephonyProvider):
    """Outbound voice call & webhook adapter for OmniDimension REST API (omnidim.io/api/v1)."""

    provider_name = "omnidimension"
    is_demo = False
    supports_live_streaming = False

    def __init__(self) -> None:
        self._api_key = (
            os.getenv("OMNIDIMENSION_API_KEY", "").strip()
            or os.getenv("OMNIDIM_API_KEY", "").strip()
        )
        self._agent_id = (
            os.getenv("OMNIDIMENSION_AGENT_ID", "").strip()
            or os.getenv("OMNIDIM_AGENT_ID", "").strip()
        )
        self._from_number = (
            os.getenv("OMNIDIMENSION_FROM_NUMBER", "").strip()
            or os.getenv("OMNIDIM_FROM_NUMBER", "").strip()
        )
        self._webhook_secret = (
            os.getenv("OMNIDIMENSION_WEBHOOK_SECRET", "").strip()
            or os.getenv("OMNIDIM_WEBHOOK_SECRET", "").strip()
        )
        self._api_base = os.getenv(
            "OMNIDIMENSION_API_BASE",
            "https://omnidim.io/api/v1",
        ).strip().rstrip("/")

    def _require_configured(self) -> None:
        missing = []
        if not self._api_key:
            missing.append("OMNIDIMENSION_API_KEY")
        if not self._agent_id:
            missing.append("OMNIDIMENSION_AGENT_ID")
        if missing:
            raise TelephonyConfigurationError(
                "OmniDimension outbound calling requires backend env vars: " + ", ".join(missing) + "."
            )

    def _parsed_agent_id(self) -> Any:
        return int(self._agent_id) if self._agent_id.isdigit() else self._agent_id

    async def initiate_call(self, req: CallInitiationRequest) -> CallInitiationResponse:
        self._require_configured()
        if req.require_test_allowlist or get_test_call_allowlist_number():
            assert_real_call_allowed(req.to_number)

        body: dict[str, Any] = {
            "agent_id": self._parsed_agent_id(),
            "to_number": req.to_number,
            "call_context": {
                "supplier_company": req.supplier_company_name,
                "product_name": req.product_name,
                "part_number": req.part_number,
                "brand": req.brand,
                "machine_model": req.machine_model,
                "quantity": req.quantity,
                "language": req.language,
                "call_purpose": req.call_purpose,
            },
            "metadata": {
                "call_id": req.call_id,
                "batch_id": req.batch_id,
                "session_id": req.session_id or "",
                "idempotency_key": req.idempotency_key,
            },
        }
        if self._from_number:
            body["from_number"] = self._from_number
        if req.webhook_url:
            body["__post_call_actions"] = {
                "webhook": {
                    "enabled": True,
                    "url": req.webhook_url,
                    "include": [
                        "summary",
                        "extracted_variables",
                        "fullConversation",
                        "sentiment",
                    ],
                    "extracted_variables": OMNIDIMENSION_EXTRACTION_SCHEMA,
                },
            }

        def _post() -> dict[str, Any]:
            resp = requests.post(
                f"{self._api_base}/calls/dispatch",
                headers={
                    "Authorization": f"Bearer {self._api_key}",
                    "Content-Type": "application/json",
                },
                json=body,
                timeout=15,
            )
            if resp.status_code >= 400:
                retryable = resp.status_code == 429 or resp.status_code >= 500
                raise TelephonyProviderError(
                    f"OmniDimension dispatch HTTP {resp.status_code}",
                    retryable=retryable,
                    status_code=resp.status_code,
                )
            return resp.json() if resp.content else {}

        data = await asyncio.to_thread(_post)
        sid = str(
            data.get("call_sid")
            or data.get("call_log_id")
            or data.get("id")
            or f"omni-{uuid.uuid4().hex[:12]}"
        )
        return CallInitiationResponse(
            provider_name=self.provider_name,
            provider_call_id=sid,
            status="initiating",
            is_demo=False,
            raw_metadata={"dispatchAccepted": True, "agentRef": str(self._agent_id)},
        )

    async def cancel_call(self, provider_call_id: str) -> bool:
        """OmniDimension REST docs verified in Stage 2 do not expose a live hangup DELETE endpoint; fail safely."""
        return False

    async def fetch_call_log(self, provider_call_id: str) -> dict[str, Any]:
        """Retrieve a specific call log from GET /api/v1/calls/logs/{call_log_id}."""
        self._require_configured()
        if not provider_call_id:
            raise ValueError("provider_call_id is required.")

        def _get() -> dict[str, Any]:
            resp = requests.get(
                f"{self._api_base}/calls/logs/{provider_call_id}",
                headers={"Authorization": f"Bearer {self._api_key}"},
                timeout=15,
            )
            if resp.status_code >= 400:
                raise TelephonyProviderError(
                    f"OmniDimension call log HTTP {resp.status_code}",
                    retryable=resp.status_code >= 500,
                    status_code=resp.status_code,
                )
            return resp.json() if resp.content else {}

        return await asyncio.to_thread(_get)

    def verify_webhook_signature(
        self,
        *,
        url: str,
        raw_body: bytes,
        headers: dict[str, str],
        form_params: Optional[dict[str, str]] = None,
    ) -> bool:
        """Verify HMAC-SHA256 webhook signature (header or per-call signed URL token); fail closed."""
        parsed = urlparse(url)
        sig_qs = parse_qs(parsed.query).get("sig", [None])[0]
        call_id_qs = parse_qs(parsed.query).get("call_id", [""])[0]
        if sig_qs and call_id_qs:
            if verify_webhook_url_signature(
                call_id=call_id_qs,
                provider_name=self.provider_name,
                sig=sig_qs,
            ):
                return True

        secret = self._webhook_secret
        if not secret:
            return False

        header_sig = (
            headers.get("x-sha2-signature")
            or headers.get("x-omnidim-signature")
            or headers.get("x-webhook-signature")
            or headers.get("x-hub-signature-256")
            or ""
        ).strip()
        if header_sig:
            cleaned = header_sig.split("=", 1)[-1] if header_sig.startswith("sha256=") else header_sig
            expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
            return hmac.compare_digest(cleaned.lower(), expected.lower())

        auth_hdr = headers.get("authorization", "").strip()
        if auth_hdr.lower().startswith("bearer "):
            token = auth_hdr[7:].strip()
            return hmac.compare_digest(token, secret)

        return False

    def parse_webhook_event(self, payload: dict[str, Any]) -> ProviderWebhookEvent:
        meta = payload.get("metadata") if isinstance(payload.get("metadata"), dict) else {}
        raw_status = str(payload.get("status") or "failed").strip().lower()
        status = _STATUS_MAP.get(raw_status, "failed")
        provider_call_id = str(
            payload.get("call_sid")
            or payload.get("call_log_id")
            or payload.get("id")
            or ""
        ).strip()
        call_id = str(
            meta.get("call_id")
            or payload.get("call_id")
            or ""
        ).strip()
        event_id = str(
            payload.get("event_id")
            or f"omni-{provider_call_id or call_id}-{raw_status}"
        ).strip()
        try:
            duration = max(0, int(payload.get("duration") or payload.get("duration_seconds") or 0))
        except (TypeError, ValueError):
            duration = 0
        # Normalize event_id stably per call + status (no raw JSON dump in event ID).
        if not payload.get("event_id") and not provider_call_id and payload:
            digest = hashlib.sha256(json.dumps(payload, sort_keys=True).encode("utf-8")).hexdigest()[:12]
            event_id = f"omni-{call_id or 'evt'}-{raw_status}-{digest}"

        return ProviderWebhookEvent(
            provider_name=self.provider_name,
            event_id=event_id,
            provider_call_id=provider_call_id,
            call_id=call_id,
            status=status,
            duration_seconds=duration,
            raw_payload=payload,
        )
