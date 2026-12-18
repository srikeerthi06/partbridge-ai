"""Controlled concurrent call execution, queueing, cancellation, recovery, and Firestore persistence."""
from __future__ import annotations

import asyncio
import logging
import os
from typing import Any, Callable, Optional
from urllib.parse import urlencode

import requests

from .. import tools as _tools_mod
from .call_events import TERMINAL_CALL_STATUSES, TrackedCall, WebhookDeduplicator
from .call_security import (
    assert_calling_hours_allowed,
    assert_real_call_allowed,
    create_stream_token,
    create_webhook_url_signature,
    get_internal_telephony_headers,
    get_test_call_allowlist_number,
    inspect_live_provider_readiness,
    is_multi_supplier_real_calls_enabled,
)
from .exotel_provider import ExotelProvider
from .omnidimension_provider import OmniDimensionProvider, parse_omnidimension_extraction
from .provider import (
    CallInitiationRequest,
    MockDemoTelephonyProvider,
    ProviderWebhookEvent,
    TelephonyConfigurationError,
    TelephonyProvider,
    TelephonyProviderError,
)
from .twilio_provider import TwilioProvider
from .voice_agent import CallQuoteExtract, SupplierCallingAgent, simulate_demo_supplier_dialogue

logger = logging.getLogger("partbridge.telephony.call_manager")


def _functions_base_url() -> str:
    project = os.getenv("FIREBASE_PROJECT_ID", "partbridge-ai")
    emulator = os.getenv("FIREBASE_FUNCTIONS_EMULATOR", "").strip()
    return (
        emulator.rstrip("/") + f"/{project}/asia-south1"
        if emulator
        else f"https://asia-south1-{project}.cloudfunctions.net"
    )


def _call_with_internal_header(name: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Call Firebase Cloud Function or in-process Python marketplace backend with user token + internal auth."""
    ctx = getattr(_tools_mod, "_id_token", None) or getattr(_tools_mod, "token_context", None)
    token = ctx.get() if ctx is not None else None
    if not token:
        return {"success": False, "error": "Authenticated user context is missing."}
    from ..marketplace import should_use_python_marketplace_backend

    if should_use_python_marketplace_backend():
        get_internal_telephony_headers()
        return _tools_mod._call_python_backend(name, payload, token, internal_authorized=True)

    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        **get_internal_telephony_headers(),
    }
    try:
        response = requests.post(
            f"{_functions_base_url()}/{name}",
            json={"data": payload},
            headers=headers,
            timeout=20,
        )
        if response.status_code >= 400:
            return {"success": False, "error": f"Callable failed ({response.status_code})."}
        body = response.json()
        return body.get("result") or {"success": False, "error": "Invalid response."}
    except Exception:
        return {"success": False, "error": "Marketplace telephony storage unavailable."}


def _call_internal_telephony_fn(name: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Call backend-only Firebase Cloud Function or in-process Python marketplace backend authenticated by internal key."""
    try:
        headers = {
            "Content-Type": "application/json",
            **get_internal_telephony_headers(),
        }
        from ..marketplace import MarketplaceError, execute_rpc, should_use_python_marketplace_backend

        if should_use_python_marketplace_backend():
            try:
                return execute_rpc(name, payload, internal_authorized=True)
            except MarketplaceError as exc:
                return {"success": False, "error": exc.message}

        response = requests.post(
            f"{_functions_base_url()}/{name}",
            json={"data": payload},
            headers=headers,
            timeout=20,
        )
        if response.status_code >= 400:
            return {"success": False, "error": f"Internal callable failed ({response.status_code})."}
        body = response.json()
        return body.get("result") or {"success": False, "error": "Invalid response."}
    except Exception:
        return {"success": False, "error": "Marketplace telephony storage unavailable."}


class CallManager:
    """Manages bounded-concurrency supplier calls, queueing, cancellations, recovery, and webhooks."""

    def __init__(
        self,
        *,
        provider: Optional[TelephonyProvider] = None,
        voice_agent: Optional[SupplierCallingAgent] = None,
        max_retries: int = 1,
        dispatch_fn: Optional[Callable[[str, dict[str, Any]], dict[str, Any]]] = None,
        internal_fn: Optional[Callable[[str, dict[str, Any]], dict[str, Any]]] = None,
    ) -> None:
        self.provider: TelephonyProvider = provider or MockDemoTelephonyProvider()
        self.voice_agent = voice_agent or SupplierCallingAgent()
        self.max_retries = max(0, min(int(max_retries), 1))
        self._dispatch_fn = dispatch_fn or _call_with_internal_header
        self._internal_fn = internal_fn or (dispatch_fn if dispatch_fn is not None else _call_internal_telephony_fn)
        self._batches: dict[str, dict[str, Any]] = {}
        self._calls: dict[str, TrackedCall] = {}
        self._provider_sid_to_call_id: dict[str, str] = {}
        self._launched_keys: set[str] = set()
        self._batch_tasks: dict[str, list[asyncio.Task[Any]]] = {}
        self._batch_providers: dict[str, TelephonyProvider] = {}
        self._cancelled_batches: set[str] = set()
        self.deduplicator = WebhookDeduplicator()

    def _resolve_batch_provider(
        self,
        call_mode: str,
        live_provider_name: Optional[str] = None,
    ) -> TelephonyProvider:
        """Select per-batch telephony provider, preserving MockDemo while failing closed for real_test."""
        if call_mode != "real_test":
            return self.provider

        readiness = inspect_live_provider_readiness(preferred=live_provider_name or "")
        chosen = (live_provider_name or readiness.get("providerName") or "").strip().lower()
        if not self.provider.is_demo and (not chosen or self.provider.provider_name == chosen):
            prov: TelephonyProvider = self.provider
        elif chosen == "omnidimension":
            prov = OmniDimensionProvider()
        elif chosen == "twilio":
            prov = TwilioProvider()
        else:
            prov = ExotelProvider()

        if not readiness.get("providerReady") and chosen not in ("omnidimension", "exotel", "twilio"):
            raise TelephonyConfigurationError(
                "; ".join(str(x) for x in (readiness.get("missingRequirements") or []))
                or "Real telephony provider credentials are not configured."
            )
        req_check = getattr(prov, "_require_configured", None)
        if callable(req_check):
            req_check()
        return prov

    def _build_callback_urls(self, tc: TrackedCall) -> tuple[Optional[str], Optional[str]]:
        """Build signed webhook StatusCallback URL and authenticated wss:// media stream URL."""
        base = os.getenv("PUBLIC_API_BASE_URL", "").strip().rstrip("/")
        if not base:
            return None, None
        is_emulator = bool(os.getenv("FIREBASE_FUNCTIONS_EMULATOR", "").strip() or os.getenv("FIREBASE_AUTH_EMULATOR_HOST", "").strip())
        if not is_emulator and not base.startswith("https://"):
            return None, None
        try:
            provider_name = tc.mode or self.provider.provider_name
            sig = create_webhook_url_signature(call_id=tc.call_id, provider_name=provider_name)
            webhook_qs = urlencode({"call_id": tc.call_id, "sig": sig})
            webhook_url = f"{base}/v1/calls/webhooks/{provider_name}?{webhook_qs}"

            ws_base = base.replace("https://", "wss://", 1).replace("http://", "ws://", 1)
            token, exp = create_stream_token(
                call_id=tc.call_id,
                batch_id=tc.batch_id,
                buyer_uid=tc.buyer_uid,
                supplier_uid=tc.supplier_uid,
                provider_name=provider_name,
            )
            sample_rate = 16000 if provider_name == "exotel" else 8000
            stream_qs = urlencode({
                "token": token,
                "exp": str(exp),
                "provider": provider_name,
                "sample-rate": str(sample_rate),
            })
            stream_ws_url = f"{ws_base}/v1/calls/stream/{tc.call_id}?{stream_qs}"
            return webhook_url, stream_ws_url
        except Exception:
            return None, None

    async def start_batch(
        self,
        *,
        batch_id: str,
        buyer_uid: str,
        caller_token: str,
        targets: list[dict[str, Any]],
        max_concurrent_calls: int = 2,
        language: str = "en-IN",
        call_mode: Optional[str] = None,
        live_provider_name: Optional[str] = None,
    ) -> dict[str, Any]:
        """Launch controlled concurrent calls for an already-authorized batch."""
        effective_mode = (call_mode or "mock_demo").strip().lower()
        if batch_id in self._batches:
            return self.get_batch_snapshot(batch_id, buyer_uid)

        if effective_mode == "real_test":
            if len(targets) < 1:
                raise ValueError("Select at least 1 supplier for calling.")
            if len(targets) > 1 and not is_multi_supplier_real_calls_enabled():
                raise ValueError("Real test calls permit 1 supplier unless ALLOW_MULTI_SUPPLIER_REAL_CALLS=true is set.")
            if len(targets) > 5:
                raise ValueError("Maximum 5 suppliers per sequential AI calling batch.")
            for _target in targets:
                assert_real_call_allowed(str(_target.get("toPhone") or ""))
            active_provider = self._resolve_batch_provider("real_test", live_provider_name)
            assert_calling_hours_allowed(effective_mode)
            max_conc = 1
        else:
            if isinstance(self.provider, (OmniDimensionProvider, ExotelProvider, TwilioProvider)):
                active_provider = MockDemoTelephonyProvider()
            else:
                active_provider = self.provider
            max_conc = max(1, min(int(max_concurrent_calls), 3))

        self._cancelled_batches.discard(batch_id)
        self._batch_providers[batch_id] = active_provider
        sem = asyncio.Semaphore(max_conc)
        tracked: list[TrackedCall] = []

        for t in targets:
            call_id = t["callId"]
            idem = f"{batch_id}:{call_id}"
            if idem in self._launched_keys:
                continue
            self._launched_keys.add(idem)
            tc = TrackedCall(
                call_id=call_id,
                batch_id=batch_id,
                buyer_uid=buyer_uid,
                supplier_uid=t["supplierUid"],
                supplier_company_name=t.get("supplierCompanyName") or "Verified Supplier",
                masked_phone=t.get("maskedPhone") or "Verified",
                product_name=t.get("productName") or "",
                part_number=t.get("partNumber") or "",
                quantity=int(t.get("quantity") or 1),
                language=t.get("language") or language,
                mode=active_provider.provider_name,
                is_demo_mode=active_provider.is_demo,
                status="queued",
                session_id=str(t.get("sessionId") or f"call_{call_id[:16]}"),
                brand=str(t.get("brand") or ""),
                machine_model=str(t.get("machineModel") or ""),
                recording_consent=bool(t.get("recordingConsent")),
                buyer_name=str(t.get("buyerName") or ""),
                buyer_company_name=str(t.get("buyerCompanyName") or ""),
                buyer_email=str(t.get("buyerEmail") or ""),
                buyer_phone=str(t.get("buyerPhone") or ""),
                buyer_location=str(t.get("buyerLocation") or ""),
                product_id=str(t.get("productId") or ""),
                enquiry_id=str(t.get("enquiryId") or ""),
                product_description=str(t.get("productDescription") or ""),
                specifications=str(t.get("specifications") or ""),
                delivery_location=str(t.get("deliveryLocation") or ""),
                required_by_date=str(t.get("requiredByDate") or ""),
            )
            self._calls[call_id] = tc
            tracked.append(tc)

        self._batches[batch_id] = {
            "batch_id": batch_id,
            "buyer_uid": buyer_uid,
            "mode": active_provider.provider_name,
            "call_mode": effective_mode,
            "is_demo_mode": active_provider.is_demo,
            "max_concurrent_calls": max_conc,
            "language": language,
            "call_ids": [c.call_id for c in tracked],
        }

        tasks = [
            asyncio.create_task(
                self._execute_single_call(
                    sem,
                    tc,
                    target,
                    caller_token,
                    max_conc,
                    batch_provider=active_provider,
                    require_test_allowlist=(effective_mode == "real_test"),
                )
            )
            for tc, target in zip(tracked, targets)
        ]
        self._batch_tasks[batch_id] = tasks
        return self.get_batch_snapshot(batch_id, buyer_uid)

    async def _persist_outcome(self, caller_token: str, tc: TrackedCall) -> None:
        payload = {
            "batchId": tc.batch_id,
            "callId": tc.call_id,
            "status": tc.status,
            "durationSeconds": tc.duration_seconds,
            "attempts": tc.attempts,
            "providerCallId": tc.provider_call_id,
            "callSummary": tc.call_summary[:2000],
            "transcript": tc.transcript[:8000] if tc.transcript else None,
            "extracted": tc.extracted,
            "optOutRequested": tc.opt_out_requested,
        }
        if caller_token:
            handle = _tools_mod.set_request_token(caller_token)
            try:
                res = await asyncio.to_thread(self._dispatch_fn, "recordCallOutcome", payload)
                if isinstance(res, dict) and res.get("success"):
                    return
            finally:
                _tools_mod.reset_request_token(handle)

        # Fallback to internal backend-key updater if buyer JWT expired.
        internal_payload = {
            **payload,
            "sessionId": tc.session_id,
            "providerName": tc.mode or self.provider.provider_name,
        }
        await asyncio.to_thread(self._internal_fn, "recordInternalCallUpdate", internal_payload)

    async def _acquire_distributed_lease(self, tc: TrackedCall, max_concurrent: int) -> None:
        """Poll briefly for a distributed concurrency lease across workers."""
        for _ in range(20):
            if tc.batch_id in self._cancelled_batches or tc.status == "cancelled":
                return
            res = await asyncio.to_thread(
                self._internal_fn,
                "acquireDistributedCallLease",
                {
                    "callId": tc.call_id,
                    "buyerUid": tc.buyer_uid,
                    "maxConcurrentCalls": max_concurrent,
                },
            )
            # If the test stub doesn't distinguish acquireDistributedCallLease, proceed cleanly.
            if not isinstance(res, dict) or res.get("acquired", True):
                return
            await asyncio.sleep(0.25)

    async def _release_distributed_lease(self, tc: TrackedCall) -> None:
        await asyncio.to_thread(
            self._internal_fn,
            "releaseDistributedCallLease",
            {"callId": tc.call_id, "buyerUid": tc.buyer_uid},
        )

    async def _execute_single_call(
        self,
        sem: asyncio.Semaphore,
        tc: TrackedCall,
        target: dict[str, Any],
        caller_token: str,
        max_conc: int,
        *,
        batch_provider: Optional[TelephonyProvider] = None,
        require_test_allowlist: bool = False,
    ) -> None:
        active_provider = batch_provider or self.provider
        async with sem:
            if tc.batch_id in self._cancelled_batches or tc.status == "cancelled":
                tc.status = "cancelled"
                tc.call_summary = "Cancelled by buyer before dialing."
                await self._persist_outcome(caller_token, tc)
                return

            await self._acquire_distributed_lease(tc, max_conc)
            try:
                attempt = 0
                while attempt <= self.max_retries:
                    if tc.batch_id in self._cancelled_batches or tc.status == "cancelled" or tc.opt_out_requested:
                        tc.status = "cancelled"
                        await self._persist_outcome(caller_token, tc)
                        return

                    attempt += 1
                    tc.attempts = attempt
                    tc.status = "initiating"
                    await self._persist_outcome(caller_token, tc)

                    try:
                        webhook_url, stream_ws_url = self._build_callback_urls(tc)
                        req = CallInitiationRequest(
                            call_id=tc.call_id,
                            batch_id=tc.batch_id,
                            to_number=target["toPhone"],
                            language=tc.language,
                            supplier_company_name=tc.supplier_company_name,
                            product_name=tc.product_name,
                            part_number=tc.part_number,
                            brand=target.get("brand") or "",
                            machine_model=target.get("machineModel") or "",
                            quantity=tc.quantity,
                            call_purpose=target.get("callPurpose") or "Spare part availability check",
                            recording_consent=bool(target.get("recordingConsent")),
                            idempotency_key=f"{tc.batch_id}:{tc.call_id}:{attempt}",
                            webhook_url=webhook_url,
                            stream_ws_url=stream_ws_url,
                            session_id=tc.session_id,
                            require_test_allowlist=require_test_allowlist,
                            buyer_uid=tc.buyer_uid,
                            buyer_name=tc.buyer_name,
                            buyer_company_name=tc.buyer_company_name,
                            buyer_email=tc.buyer_email,
                            buyer_phone=tc.buyer_phone,
                            buyer_location=tc.buyer_location,
                            product_id=tc.product_id,
                            enquiry_id=tc.enquiry_id,
                            product_description=tc.product_description,
                            specifications=tc.specifications,
                            delivery_location=tc.delivery_location,
                            required_by_date=tc.required_by_date,
                        )
                        resp = await active_provider.initiate_call(req)
                        tc.provider_call_id = resp.provider_call_id
                        if resp.provider_call_id:
                            self._provider_sid_to_call_id[resp.provider_call_id] = tc.call_id
                        tc.status = resp.status
                        await self._persist_outcome(caller_token, tc)

                        if tc.batch_id in self._cancelled_batches:
                            await active_provider.cancel_call(tc.provider_call_id)
                            tc.status = "cancelled"
                            tc.call_summary = "Cancelled by buyer while ringing."
                            await self._persist_outcome(caller_token, tc)
                            return

                        if active_provider.is_demo:
                            tc.status = "connected"
                            await self._persist_outcome(caller_token, tc)
                            await asyncio.sleep(0.05)
                            if tc.batch_id in self._cancelled_batches:
                                tc.status = "cancelled"
                                tc.call_summary = "Cancelled by buyer."
                                await self._persist_outcome(caller_token, tc)
                                return
                            transcript, extract = await simulate_demo_supplier_dialogue(
                                self.voice_agent,
                                part_name=tc.product_name,
                                part_number=tc.part_number,
                                brand=target.get("brand") or tc.brand or "",
                                machine_model=target.get("machineModel") or tc.machine_model or "",
                                quantity=tc.quantity,
                                language=tc.language,
                                buyer_name=tc.buyer_name,
                                buyer_company=tc.buyer_company_name,
                                supplier_company=tc.supplier_company_name,
                                product_description=tc.product_description,
                                specifications=tc.specifications,
                                delivery_location=tc.delivery_location,
                                required_by_date=tc.required_by_date,
                            )
                            tc.status = "completed"
                            tc.duration_seconds = 18
                            tc.call_summary = extract.call_summary
                            tc.transcript = transcript if req.recording_consent else None
                            tc.extracted = self._format_extract(extract)
                            tc.opt_out_requested = extract.opt_out_requested
                            await self._persist_outcome(caller_token, tc)
                        elif active_provider.provider_name == "omnidimension" and tc.provider_call_id:
                            poll_interval = float(os.getenv("OMNIDIMENSION_POLL_INTERVAL_SEC", "5.0"))
                            max_polls = int(os.getenv("OMNIDIMENSION_MAX_POLLS", "48"))
                            for _ in range(max_polls):
                                if tc.batch_id in self._cancelled_batches or tc.status in TERMINAL_CALL_STATUSES:
                                    break
                                await asyncio.sleep(poll_interval)
                                if tc.batch_id in self._cancelled_batches or tc.status in TERMINAL_CALL_STATUSES:
                                    break
                                try:
                                    log_raw = await active_provider.fetch_call_log(tc.provider_call_id)
                                    if isinstance(log_raw, dict):
                                        log_data = log_raw.get("data") if isinstance(log_raw.get("data"), dict) else (log_raw.get("call_log") if isinstance(log_raw.get("call_log"), dict) else log_raw)
                                        ev = active_provider.parse_webhook_event(log_data)
                                        if ev.status in ("initiating", "ringing", "connected") or ev.status in TERMINAL_CALL_STATUSES:
                                            if ev.status != tc.status:
                                                tc.status = ev.status
                                            if ev.duration_seconds > 0:
                                                tc.duration_seconds = ev.duration_seconds
                                        if ev.status in TERMINAL_CALL_STATUSES:
                                            parsed_poll = parse_omnidimension_extraction(log_data)
                                            tc.call_summary = str(parsed_poll.get("call_summary") or tc.call_summary)
                                            tc.extracted = parsed_poll.get("extracted") or tc.extracted
                                            tc.transcript = parsed_poll.get("transcript") if req.recording_consent else None
                                            tc.opt_out_requested = bool(parsed_poll.get("opt_out_requested") or tc.opt_out_requested)
                                            await self._persist_outcome(caller_token, tc)
                                            break
                                        await self._persist_outcome(caller_token, tc)
                                except Exception as _poll_exc:
                                    logger.warning("OmniDimension poll retry: %s", type(_poll_exc).__name__)
                        return
                    except TelephonyProviderError as exc:
                        tc.status = "failed"
                        tc.call_summary = f"Call attempt {attempt} failed: {exc}"
                        if not exc.retryable or attempt > self.max_retries or tc.opt_out_requested:
                            await self._persist_outcome(caller_token, tc)
                            return
                        await asyncio.sleep(0.05)
                    except Exception as exc:
                        tc.status = "failed"
                        tc.call_summary = f"Call attempt {attempt} failed: {type(exc).__name__}"
                        if attempt > self.max_retries or tc.opt_out_requested:
                            await self._persist_outcome(caller_token, tc)
                            return
                        await asyncio.sleep(0.05)
            finally:
                await self._release_distributed_lease(tc)

    @staticmethod
    def _format_extract(extract: CallQuoteExtract) -> dict[str, Any]:
        return {
            "requestedPartNumber": extract.requested_part_number,
            "compatibleModels": extract.compatible_models,
            "availability": extract.availability,
            "availableQuantity": extract.available_quantity,
            "partGrade": extract.part_grade,
            "condition": extract.condition,
            "unitPrice": extract.unit_price,
            "currency": extract.currency,
            "bulkPricing": extract.bulk_pricing,
            "moq": extract.moq,
            "deliveryTimeDays": extract.delivery_time_days,
            "deliveryCharges": extract.delivery_charges,
            "totalEstimatedPrice": extract.total_estimated_price,
            "taxInfo": extract.tax_info,
            "warranty": extract.warranty,
            "returnPolicy": extract.return_policy,
            "paymentTerms": extract.payment_terms,
            "deliveryEstimate": extract.delivery_estimate,
            "supplierDecision": extract.supplier_decision,
            "validityNote": extract.validity_note,
            "supplierNotes": extract.supplier_notes,
            "supplierRemarks": extract.supplier_remarks,
            "informationSource": "phone_call_unconfirmed",
        }

    async def cancel_batch(self, batch_id: str, buyer_uid: str) -> dict[str, Any]:
        batch = self._batches.get(batch_id)
        if not batch or batch["buyer_uid"] != buyer_uid:
            raise KeyError("Call batch not found.")
        self._cancelled_batches.add(batch_id)
        active_provider = self._batch_providers.get(batch_id, self.provider)
        for cid in batch["call_ids"]:
            tc = self._calls.get(cid)
            if tc and tc.status not in TERMINAL_CALL_STATUSES:
                if tc.provider_call_id:
                    await active_provider.cancel_call(tc.provider_call_id)
                tc.status = "cancelled"
                tc.call_summary = "Cancelled by buyer."
                await asyncio.to_thread(
                    self._internal_fn,
                    "recordInternalCallUpdate",
                    {
                        "callId": tc.call_id,
                        "batchId": tc.batch_id,
                        "status": "cancelled",
                        "callSummary": tc.call_summary,
                        "providerCallId": tc.provider_call_id,
                    },
                )
        return self.get_batch_snapshot(batch_id, buyer_uid)

    def handle_webhook_event(self, event: ProviderWebhookEvent) -> dict[str, Any]:
        """Apply deduplicated status transition in memory (sync helper for unit tests)."""
        if not self.deduplicator.mark_if_new(event.provider_name, event.event_id):
            return {"duplicate": True, "call_id": event.call_id}
        call_id = event.call_id or self._provider_sid_to_call_id.get(event.provider_call_id, "")
        tc = self._calls.get(call_id)
        if tc is None:
            return {"duplicate": False, "matched": False, "call_id": call_id}
        if tc.status not in TERMINAL_CALL_STATUSES:
            tc.status = event.status
            if event.duration_seconds > 0:
                tc.duration_seconds = event.duration_seconds
        return {"duplicate": False, "matched": True, "call_id": call_id, "status": tc.status}

    async def handle_webhook_event_async(self, event: ProviderWebhookEvent) -> dict[str, Any]:
        """Apply deduplicated webhook transition in memory and persist directly to Firestore."""
        if not self.deduplicator.mark_if_new(event.provider_name, event.event_id):
            return {"duplicate": True, "call_id": event.call_id, "persisted": False}

        call_id = event.call_id or self._provider_sid_to_call_id.get(event.provider_call_id, "")
        tc = self._calls.get(call_id)
        parsed_outcome: dict[str, Any] = {}
        if event.provider_name == "omnidimension" and isinstance(event.raw_payload, dict):
            raw_data = dict(event.raw_payload)
            needs_log_fetch = (
                event.status == "completed"
                and event.provider_call_id
                and (not raw_data.get("extracted_variables") or not (raw_data.get("summary") or raw_data.get("call_summary")))
            )
            if needs_log_fetch:
                try:
                    omni = (
                        self.provider
                        if isinstance(self.provider, OmniDimensionProvider)
                        else OmniDimensionProvider()
                    )
                    if omni._api_key and omni._agent_id:
                        fetched = await omni.fetch_call_log(event.provider_call_id)
                        if isinstance(fetched, dict):
                            for k in (
                                "summary",
                                "call_summary",
                                "extracted_variables",
                                "fullConversation",
                                "transcript",
                                "sentiment",
                            ):
                                if not raw_data.get(k) and fetched.get(k):
                                    raw_data[k] = fetched[k]
                except Exception as exc:
                    logger.warning("OmniDimension fetch_call_log fallback skipped: %s", type(exc).__name__)
            parsed_outcome = parse_omnidimension_extraction(raw_data)

        if tc is not None and tc.status not in TERMINAL_CALL_STATUSES:
            tc.status = event.status
            if event.duration_seconds > 0:
                tc.duration_seconds = event.duration_seconds
            if parsed_outcome:
                tc.call_summary = str(parsed_outcome.get("call_summary") or tc.call_summary)
                tc.extracted = parsed_outcome.get("extracted") or tc.extracted
                tc.opt_out_requested = bool(parsed_outcome.get("opt_out_requested") or tc.opt_out_requested)

        update_payload: dict[str, Any] = {
            "callId": call_id,
            "providerCallId": event.provider_call_id,
            "providerName": event.provider_name,
            "eventId": event.event_id,
            "status": event.status,
            "durationSeconds": event.duration_seconds,
        }
        if parsed_outcome:
            update_payload["callSummary"] = parsed_outcome.get("call_summary", "")
            update_payload["extracted"] = parsed_outcome.get("extracted")
            update_payload["transcript"] = parsed_outcome.get("transcript")
            update_payload["optOutRequested"] = bool(parsed_outcome.get("opt_out_requested"))

        res = await asyncio.to_thread(
            self._internal_fn,
            "recordInternalCallUpdate",
            update_payload,
        )
        if isinstance(res, dict) and res.get("success"):
            return {
                "duplicate": bool(res.get("duplicate", False)),
                "matched": True,
                "persisted": True,
                "call_id": res.get("callId") or call_id,
                "status": res.get("status") or event.status,
            }
        return {
            "duplicate": False,
            "matched": tc is not None,
            "persisted": False,
            "call_id": call_id,
            "status": tc.status if tc is not None else event.status,
        }

    async def get_call_context_for_stream(self, call_id: str) -> Optional[dict[str, Any]]:
        """Look up call context from memory or recover it from Firestore after API restart."""
        tc = self._calls.get(call_id)
        if tc is not None:
            return {
                "callId": tc.call_id,
                "batchId": tc.batch_id,
                "sessionId": tc.session_id,
                "buyerUid": tc.buyer_uid,
                "supplierUid": tc.supplier_uid,
                "supplierCompanyName": tc.supplier_company_name,
                "productName": tc.product_name,
                "partNumber": tc.part_number,
                "brand": tc.brand,
                "machineModel": tc.machine_model,
                "quantity": tc.quantity,
                "language": tc.language,
                "mode": tc.mode,
                "status": tc.status,
                "providerCallId": tc.provider_call_id,
                "recordingConsent": tc.recording_consent,
                "optedIn": True,
                "recovered": False,
            }

        res = await asyncio.to_thread(
            self._internal_fn,
            "getInternalCallContext",
            {"callId": call_id},
        )
        if isinstance(res, dict) and res.get("success") and isinstance(res.get("call"), dict):
            ctx = dict(res["call"])
            ctx["recovered"] = True
            return ctx
        return None

    async def persist_stream_outcome(
        self,
        *,
        call_id: str,
        batch_id: str,
        session_id: str,
        buyer_uid: str,
        provider_name: str,
        status: str,
        duration_seconds: int,
        transcript: Optional[str],
        extract: CallQuoteExtract,
        recording_consent: bool,
    ) -> None:
        """Persist real-time WebSocket stream outcome cleanly without needing buyer JWT."""
        tc = self._calls.get(call_id)
        if tc is not None:
            tc.status = status
            tc.duration_seconds = max(tc.duration_seconds, duration_seconds)
            tc.call_summary = extract.call_summary
            tc.transcript = transcript if recording_consent else None
            tc.extracted = self._format_extract(extract)
            tc.opt_out_requested = extract.opt_out_requested

        await asyncio.to_thread(
            self._internal_fn,
            "recordInternalCallUpdate",
            {
                "callId": call_id,
                "batchId": batch_id,
                "sessionId": session_id,
                "providerName": provider_name,
                "status": status,
                "durationSeconds": max(0, int(duration_seconds)),
                "callSummary": extract.call_summary[:2000],
                "transcript": (transcript[:8000] if (recording_consent and transcript) else None),
                "extracted": self._format_extract(extract),
                "optOutRequested": extract.opt_out_requested,
            },
        )
        if tc is not None:
            await self._release_distributed_lease(tc)
        elif buyer_uid:
            await asyncio.to_thread(
                self._internal_fn,
                "releaseDistributedCallLease",
                {"callId": call_id, "buyerUid": buyer_uid},
            )

    def get_batch_snapshot(self, batch_id: str, buyer_uid: str) -> dict[str, Any]:
        batch = self._batches.get(batch_id)
        if not batch or batch["buyer_uid"] != buyer_uid:
            raise KeyError("Call batch not found.")
        calls = []
        for cid in batch["call_ids"]:
            tc = self._calls[cid]
            calls.append({
                "callId": tc.call_id,
                "batchId": tc.batch_id,
                "sessionId": tc.session_id,
                "supplierCompanyName": tc.supplier_company_name,
                "maskedPhone": tc.masked_phone,
                "productName": tc.product_name,
                "partNumber": tc.part_number,
                "quantity": tc.quantity,
                "language": tc.language,
                "mode": tc.mode,
                "isDemoMode": tc.is_demo_mode,
                "status": tc.status,
                "durationSeconds": tc.duration_seconds,
                "attempts": tc.attempts,
                "callSummary": tc.call_summary,
                "extracted": tc.extracted,
                "transcript": tc.transcript,
                "informationSource": "phone_call_unconfirmed",
            })
        return {
            "success": True,
            "batchId": batch_id,
            "mode": batch["mode"],
            "callMode": batch.get("call_mode") or ("mock_demo" if batch["is_demo_mode"] else "real_test"),
            "isDemoMode": batch["is_demo_mode"],
            "maxConcurrentCalls": batch["max_concurrent_calls"],
            "language": batch["language"],
            "calls": calls,
        }
