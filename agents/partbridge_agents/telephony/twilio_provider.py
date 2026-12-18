"""Secondary Twilio telephony adapter with X-Twilio-Signature HMAC-SHA1 verification."""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import os
import uuid
from typing import Any, Optional
from urllib.parse import urlparse
from xml.sax.saxutils import quoteattr

import requests

from .call_security import assert_real_call_allowed, get_test_call_allowlist_number
from .provider import (
    CallInitiationRequest,
    CallInitiationResponse,
    ProviderWebhookEvent,
    TelephonyConfigurationError,
    TelephonyProvider,
    TelephonyProviderError,
)


class TwilioProvider(TelephonyProvider):
    """Twilio Programmable Voice & Media Streams adapter (fails closed if unconfigured)."""

    provider_name = "twilio"
    is_demo = False
    supports_live_streaming = True

    def __init__(self) -> None:
        self._sid = os.getenv("TWILIO_ACCOUNT_SID", "").strip()
        self._token = os.getenv("TWILIO_AUTH_TOKEN", "").strip()
        self._from_number = os.getenv("TWILIO_PHONE_NUMBER", "").strip()

    def _require_configured(self) -> None:
        if not all([self._sid, self._token, self._from_number]):
            raise TelephonyConfigurationError(
                "Twilio credentials (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER) "
                "are required before initiating live calls."
            )

    async def initiate_call(self, req: CallInitiationRequest) -> CallInitiationResponse:
        self._require_configured()
        if req.require_test_allowlist or get_test_call_allowlist_number():
            assert_real_call_allowed(req.to_number)
        url = f"https://api.twilio.com/2010-04-01/Accounts/{self._sid}/Calls.json"
        if req.stream_ws_url:
            escaped_ws = quoteattr(req.stream_ws_url)
            twiml = f"<Response><Connect><Stream url={escaped_ws} /></Connect></Response>"
        else:
            twiml = "<Response><Say>Connecting PARTBRIDGE AI assistant.</Say></Response>"

        form_items: list[tuple[str, str]] = [
            ("To", req.to_number),
            ("From", self._from_number),
            ("Twiml", twiml),
            ("Record", "true" if req.recording_consent else "false"),
        ]
        if req.webhook_url:
            form_items.append(("StatusCallback", req.webhook_url))
            form_items.append(("StatusCallbackMethod", "POST"))
            for ev in ("initiated", "ringing", "answered", "completed"):
                form_items.append(("StatusCallbackEvent", ev))

        def _post() -> dict[str, Any]:
            resp = requests.post(
                url,
                auth=(self._sid, self._token),
                data=form_items,
                timeout=15,
            )
            if resp.status_code >= 400:
                retryable = resp.status_code == 429 or resp.status_code >= 500
                raise TelephonyProviderError(
                    f"Twilio call create failed ({resp.status_code}).",
                    retryable=retryable,
                    status_code=resp.status_code,
                )
            return resp.json()

        body = await asyncio.to_thread(_post)
        return CallInitiationResponse(
            provider_name=self.provider_name,
            provider_call_id=str(body.get("sid") or uuid.uuid4().hex),
            status="initiating",
            is_demo=False,
            raw_metadata={"twilio_status": body.get("status")},
        )

    async def cancel_call(self, provider_call_id: str) -> bool:
        """Terminate a ringing or active Twilio call via POST Calls/{CallSid}.json."""
        if not provider_call_id or not all([self._sid, self._token]):
            return False
        url = f"https://api.twilio.com/2010-04-01/Accounts/{self._sid}/Calls/{provider_call_id}.json"

        def _cancel() -> bool:
            resp = requests.post(
                url,
                auth=(self._sid, self._token),
                data={"Status": "completed"},
                timeout=10,
            )
            if resp.status_code == 400:
                resp = requests.post(
                    url,
                    auth=(self._sid, self._token),
                    data={"Status": "canceled"},
                    timeout=10,
                )
            return resp.status_code < 400

        return await asyncio.to_thread(_cancel)

    def _canonical_webhook_url(self, url: str, headers: dict[str, str]) -> str:
        """Reconstruct canonical public URL behind TLS reverse proxies (X-Forwarded-Proto/Host)."""
        public_base = os.getenv("PUBLIC_API_BASE_URL", "").strip().rstrip("/")
        parsed = urlparse(url)
        if public_base:
            pub = urlparse(public_base)
            path_and_query = parsed.path + (f"?{parsed.query}" if parsed.query else "")
            return f"{pub.scheme}://{pub.netloc}{path_and_query}"
        fwd_proto = headers.get("x-forwarded-proto", "").split(",")[0].strip()
        fwd_host = headers.get("x-forwarded-host", "").split(",")[0].strip()
        if fwd_proto or fwd_host:
            scheme = fwd_proto or parsed.scheme
            netloc = fwd_host or parsed.netloc
            path_and_query = parsed.path + (f"?{parsed.query}" if parsed.query else "")
            return f"{scheme}://{netloc}{path_and_query}"
        return url

    def verify_webhook_signature(
        self,
        *,
        url: str,
        raw_body: bytes,
        headers: dict[str, str],
        form_params: Optional[dict[str, str]] = None,
    ) -> bool:
        if not self._token:
            return False
        sig = headers.get("x-twilio-signature", "").strip()
        if not sig:
            return False

        candidates = [url]
        canonical = self._canonical_webhook_url(url, headers)
        if canonical != url:
            candidates.append(canonical)

        for candidate_url in candidates:
            s = candidate_url
            if form_params:
                for key in sorted(form_params.keys()):
                    s += f"{key}{form_params[key]}"
            mac = hmac.new(self._token.encode("utf-8"), s.encode("utf-8"), hashlib.sha1).digest()
            expected = base64.b64encode(mac).decode("ascii")
            if hmac.compare_digest(sig, expected):
                return True
        return False

    def parse_webhook_event(self, payload: dict[str, Any]) -> ProviderWebhookEvent:
        status_map = {
            "queued": "initiating",
            "initiated": "initiating",
            "ringing": "ringing",
            "answered": "connected",
            "in-progress": "connected",
            "completed": "completed",
            "no-answer": "no_answer",
            "busy": "busy",
            "failed": "failed",
            "canceled": "cancelled",
            "cancelled": "cancelled",
        }
        raw_status = str(payload.get("CallStatus") or payload.get("status") or "failed").lower()
        call_sid = str(payload.get("CallSid") or "")
        return ProviderWebhookEvent(
            provider_name=self.provider_name,
            event_id=f"{call_sid}:{raw_status}",
            provider_call_id=call_sid,
            call_id=str(payload.get("call_id") or ""),
            status=status_map.get(raw_status, "failed"),
            duration_seconds=max(0, int(payload.get("CallDuration") or 0)),
            raw_payload=payload,
        )
