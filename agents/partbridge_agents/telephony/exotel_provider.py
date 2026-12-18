"""Exotel India telephony adapter (AgentStream WebSocket + REST connect/hangup)."""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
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


class ExotelProvider(TelephonyProvider):
    """Recommended India telephony adapter using Exotel Calls API and AgentStream."""

    provider_name = "exotel"
    is_demo = False
    supports_live_streaming = True

    def __init__(self) -> None:
        self._sid = os.getenv("EXOTEL_ACCOUNT_SID", "").strip()
        self._api_key = os.getenv("EXOTEL_API_KEY", "").strip()
        self._api_token = os.getenv("EXOTEL_API_TOKEN", "").strip()
        self._subdomain = os.getenv("EXOTEL_SUBDOMAIN", "api.in.exotel.com").strip()
        self._caller_id = os.getenv("EXOTEL_EXOPHONE", "").strip()
        self._app_id = os.getenv("EXOTEL_VOICEBOT_APP_ID", "").strip()
        self._webhook_secret = os.getenv("EXOTEL_WEBHOOK_SECRET", "").strip()

    def _require_configured(self) -> None:
        if not all([self._sid, self._api_key, self._api_token, self._caller_id, self._app_id]):
            raise TelephonyConfigurationError(
                "Exotel credentials (EXOTEL_ACCOUNT_SID, EXOTEL_API_KEY, EXOTEL_API_TOKEN, "
                "EXOTEL_EXOPHONE, EXOTEL_VOICEBOT_APP_ID) are required before initiating live calls."
            )

    async def initiate_call(self, req: CallInitiationRequest) -> CallInitiationResponse:
        self._require_configured()
        if req.require_test_allowlist or get_test_call_allowlist_number():
            assert_real_call_allowed(req.to_number)
        url = f"https://{self._subdomain}/v1/Accounts/{self._sid}/Calls/connect.json"
        flow_url = f"http://my.exotel.com/{self._sid}/exom/{self._app_id}"
        form_items: list[tuple[str, str]] = [
            ("From", req.to_number),
            ("CallerId", self._caller_id),
            ("Url", flow_url),
            ("CallType", "trans"),
            ("CustomField", f"{req.batch_id}:{req.call_id}"),
            ("Record", "true" if req.recording_consent else "false"),
        ]
        if req.webhook_url:
            form_items.append(("StatusCallback", req.webhook_url))
            form_items.append(("StatusCallbackEvents[0]", "answered"))
            form_items.append(("StatusCallbackEvents[1]", "terminal"))

        def _post() -> dict[str, Any]:
            resp = requests.post(
                url,
                auth=(self._api_key, self._api_token),
                data=form_items,
                timeout=15,
            )
            if resp.status_code >= 400:
                retryable = resp.status_code == 429 or resp.status_code >= 500
                raise TelephonyProviderError(
                    f"Exotel connect failed ({resp.status_code}).",
                    retryable=retryable,
                    status_code=resp.status_code,
                )
            return resp.json()

        body = await asyncio.to_thread(_post)
        call_obj = body.get("Call") or {}
        return CallInitiationResponse(
            provider_name=self.provider_name,
            provider_call_id=str(call_obj.get("Sid") or uuid.uuid4().hex),
            status="initiating",
            is_demo=False,
            raw_metadata={"exotel_status": call_obj.get("Status")},
        )

    async def cancel_call(self, provider_call_id: str) -> bool:
        """Terminate an active Exotel call via ActiveLegs -> PUT Legs/{leg_sid} Action=hangup."""
        if not provider_call_id:
            return False
        if not all([self._sid, self._api_key, self._api_token]):
            return False

        legs_url = f"https://{self._subdomain}/v1/Accounts/{self._sid}/Calls/{provider_call_id}/ActiveLegs.json"

        def _hangup() -> bool:
            resp = requests.get(legs_url, auth=(self._api_key, self._api_token), timeout=10)
            if resp.status_code >= 400:
                return False
            data = resp.json() or {}
            legs = data.get("ActiveLegs") or data.get("Legs") or []
            if isinstance(legs, dict):
                legs = [legs]
            hung_any = False
            for leg in legs:
                leg_sid = str((leg or {}).get("Sid") or (leg or {}).get("LegSid") or "").strip()
                if not leg_sid:
                    continue
                put_url = (
                    f"https://{self._subdomain}/v1/Accounts/{self._sid}"
                    f"/Calls/{provider_call_id}/Legs/{leg_sid}.json"
                )
                put_resp = requests.put(
                    put_url,
                    auth=(self._api_key, self._api_token),
                    data={"Action": "hangup"},
                    timeout=10,
                )
                if put_resp.status_code < 400:
                    hung_any = True
            return hung_any

        return await asyncio.to_thread(_hangup)

    def verify_webhook_signature(
        self,
        *,
        url: str,
        raw_body: bytes,
        headers: dict[str, str],
        form_params: Optional[dict[str, str]] = None,
    ) -> bool:
        # Option 1: Gateway/custom X-Exotel-Signature HMAC-SHA256 header
        sig = headers.get("x-exotel-signature", "").strip()
        if sig and self._webhook_secret:
            digest = hmac.new(
                self._webhook_secret.encode("utf-8"),
                raw_body,
                hashlib.sha256,
            ).digest()
            b64_sig = base64.b64encode(digest).decode("ascii")
            hex_sig = digest.hex()
            if hmac.compare_digest(sig, b64_sig) or hmac.compare_digest(sig, hex_sig):
                return True

        # Option 2: Per-call signed StatusCallback query token (?call_id=...&sig=...)
        parsed = urlparse(url)
        qs = parse_qs(parsed.query)
        q_call_id = (qs.get("call_id") or [""])[0].strip()
        q_sig = (qs.get("sig") or [""])[0].strip()
        if q_call_id and q_sig:
            return verify_webhook_url_signature(
                call_id=q_call_id,
                provider_name=self.provider_name,
                sig=q_sig,
            )

        return False

    def parse_webhook_event(self, payload: dict[str, Any]) -> ProviderWebhookEvent:
        status_map = {
            "queued": "initiating",
            "ringing": "ringing",
            "answered": "connected",
            "in-progress": "connected",
            "completed": "completed",
            "no-answer": "no_answer",
            "busy": "busy",
            "rejected": "rejected",
            "failed": "failed",
            "canceled": "cancelled",
            "cancelled": "cancelled",
        }
        raw_status = str(
            payload.get("Status")
            or payload.get("status")
            or payload.get("EventType")
            or "failed"
        ).lower()
        custom = str(payload.get("CustomField") or "")
        _, _, call_id = custom.partition(":")
        call_sid = str(payload.get("CallSid") or "")
        return ProviderWebhookEvent(
            provider_name=self.provider_name,
            event_id=str(payload.get("EventId") or f"{call_sid}:{raw_status}"),
            provider_call_id=call_sid,
            call_id=call_id or str(payload.get("call_id") or ""),
            status=status_map.get(raw_status, "failed"),
            duration_seconds=max(
                0,
                int(payload.get("ConversationDuration") or payload.get("Duration") or 0),
            ),
            raw_payload=payload,
        )
