"""Provider-independent telephony abstraction and clearly labeled local demo simulator."""
from __future__ import annotations

import abc
import asyncio
import uuid
from dataclasses import dataclass, field
from typing import Any, Optional


class TelephonyConfigurationError(RuntimeError):
    """Raised when live provider credentials or sender numbers are missing."""


class TelephonyProviderError(RuntimeError):
    """Provider HTTP/transport error classified as retryable or non-retryable."""

    def __init__(self, message: str, *, retryable: bool = True, status_code: Optional[int] = None) -> None:
        super().__init__(message)
        self.retryable = retryable
        self.status_code = status_code


@dataclass(frozen=True)
class CallInitiationRequest:
    call_id: str
    batch_id: str
    to_number: str
    language: str
    supplier_company_name: str
    product_name: str
    part_number: str
    brand: str
    machine_model: str
    quantity: int
    call_purpose: str
    recording_consent: bool = False
    idempotency_key: str = ""
    webhook_url: Optional[str] = None
    stream_ws_url: Optional[str] = None
    session_id: Optional[str] = None
    require_test_allowlist: bool = False
    buyer_uid: str = ""
    buyer_name: str = ""
    buyer_company_name: str = ""
    buyer_email: str = ""
    buyer_phone: str = ""
    buyer_location: str = ""
    product_id: str = ""
    enquiry_id: str = ""
    product_description: str = ""
    specifications: str = ""
    delivery_location: str = ""
    required_by_date: str = ""


@dataclass
class CallInitiationResponse:
    provider_name: str
    provider_call_id: str
    status: str  # initiating | ringing | connected | failed
    is_demo: bool = False
    raw_metadata: dict[str, Any] = field(default_factory=dict)


@dataclass
class ProviderWebhookEvent:
    provider_name: str
    event_id: str
    provider_call_id: str
    call_id: str
    status: str
    duration_seconds: int = 0
    raw_payload: dict[str, Any] = field(default_factory=dict)


class TelephonyProvider(abc.ABC):
    """Abstract telephony gateway implemented by concrete providers (Exotel, Twilio, Demo)."""

    provider_name: str = "base"
    is_demo: bool = True
    supports_live_streaming: bool = False

    @abc.abstractmethod
    async def initiate_call(self, req: CallInitiationRequest) -> CallInitiationResponse:
        """Initiate an outbound PSTN or demo call."""

    @abc.abstractmethod
    async def cancel_call(self, provider_call_id: str) -> bool:
        """Attempt to terminate an active or ringing call."""

    @abc.abstractmethod
    def verify_webhook_signature(
        self,
        *,
        url: str,
        raw_body: bytes,
        headers: dict[str, str],
        form_params: Optional[dict[str, str]] = None,
    ) -> bool:
        """Verify cryptographic webhook signature using constant-time comparison."""

    @abc.abstractmethod
    def parse_webhook_event(self, payload: dict[str, Any]) -> ProviderWebhookEvent:
        """Normalize a provider webhook payload into a ProviderWebhookEvent."""


class MockDemoTelephonyProvider(TelephonyProvider):
    """Non-PSTN demo simulator for local testing and UI development without paid calls."""

    provider_name = "mock_demo"
    is_demo = True
    supports_live_streaming = False

    def __init__(self, demo_webhook_secret: str = "demo-webhook-secret", step_delay_sec: float = 0.05) -> None:
        self._webhook_secret = demo_webhook_secret
        self._step_delay_sec = step_delay_sec
        self._active_calls: set[str] = set()

    async def initiate_call(self, req: CallInitiationRequest) -> CallInitiationResponse:
        if not req.to_number.startswith("+"):
            raise ValueError("Verified E.164 phone number is required.")
        await asyncio.sleep(self._step_delay_sec)
        provider_call_id = f"demo-{uuid.uuid4().hex[:16]}"
        self._active_calls.add(provider_call_id)
        return CallInitiationResponse(
            provider_name=self.provider_name,
            provider_call_id=provider_call_id,
            status="ringing",
            is_demo=True,
            raw_metadata={"note": "DEMO_MODE_SIMULATION_NO_PSTN_CALL_PLACED"},
        )

    async def cancel_call(self, provider_call_id: str) -> bool:
        self._active_calls.discard(provider_call_id)
        return True

    def verify_webhook_signature(
        self,
        *,
        url: str,
        raw_body: bytes,
        headers: dict[str, str],
        form_params: Optional[dict[str, str]] = None,
    ) -> bool:
        import hashlib
        import hmac
        sig = headers.get("x-partbridge-demo-signature", "")
        if not sig or not self._webhook_secret:
            return False
        expected = hmac.new(
            self._webhook_secret.encode("utf-8"),
            raw_body,
            hashlib.sha256,
        ).hexdigest()
        return hmac.compare_digest(sig, expected)

    def parse_webhook_event(self, payload: dict[str, Any]) -> ProviderWebhookEvent:
        status_map = {
            "initiated": "initiating",
            "ringing": "ringing",
            "in-progress": "connected",
            "completed": "completed",
            "no-answer": "no_answer",
            "busy": "busy",
            "rejected": "rejected",
            "failed": "failed",
            "canceled": "cancelled",
        }
        raw_status = str(payload.get("status") or "failed").lower()
        return ProviderWebhookEvent(
            provider_name=self.provider_name,
            event_id=str(payload.get("event_id") or uuid.uuid4().hex),
            provider_call_id=str(payload.get("provider_call_id") or ""),
            call_id=str(payload.get("call_id") or ""),
            status=status_map.get(raw_status, "failed"),
            duration_seconds=max(0, int(payload.get("duration_seconds") or 0)),
            raw_payload=payload,
        )
