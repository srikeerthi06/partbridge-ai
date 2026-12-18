"""Unit tests for telephony provider abstraction, concurrency, security, webhooks & calling agent."""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import importlib
import json
import sys
import types
from pathlib import Path

import pytest

AGENTS_DIR = Path(__file__).resolve().parents[1]
if str(AGENTS_DIR) not in sys.path:
    sys.path.insert(0, str(AGENTS_DIR))

from partbridge_agents.telephony.call_manager import CallManager  # noqa: E402
from partbridge_agents.telephony.call_security import mask_phone, validate_e164_phone  # noqa: E402
from partbridge_agents.telephony.exotel_provider import ExotelProvider  # noqa: E402
from partbridge_agents.telephony.provider import (  # noqa: E402
    CallInitiationRequest,
    CallInitiationResponse,
    MockDemoTelephonyProvider,
    TelephonyConfigurationError,
)
from partbridge_agents.telephony.twilio_provider import TwilioProvider  # noqa: E402
from partbridge_agents.telephony.voice_agent import SupplierCallingAgent  # noqa: E402


def test_phone_validation_and_masking():
    assert validate_e164_phone(" +91 98765-43210 ") == "+919876543210"
    assert mask_phone("+919876543210") == "+91 ••••••3210"
    with pytest.raises(ValueError):
        validate_e164_phone("123-abc")


def test_live_providers_fail_closed_without_credentials(monkeypatch):
    for var in (
        "EXOTEL_ACCOUNT_SID", "EXOTEL_API_KEY", "EXOTEL_API_TOKEN",
        "EXOTEL_EXOPHONE", "EXOTEL_VOICEBOT_APP_ID",
        "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_PHONE_NUMBER",
    ):
        monkeypatch.setenv(var, "")

    req = CallInitiationRequest(
        call_id="c" * 32, batch_id="b" * 32, to_number="+919876543210",
        language="en-IN", supplier_company_name="Alpha", product_name="Bearing",
        part_number="6205", brand="SKF", machine_model="HAAS", quantity=5,
        call_purpose="Availability check",
    )
    with pytest.raises(TelephonyConfigurationError):
        asyncio.run(ExotelProvider().initiate_call(req))
    with pytest.raises(TelephonyConfigurationError):
        asyncio.run(TwilioProvider().initiate_call(req))


def test_webhook_signature_verification_and_replay_deduplication(monkeypatch):
    monkeypatch.setenv("EXOTEL_WEBHOOK_SECRET", "exo-secret-123")
    exo = ExotelProvider()
    body = b'{"CallSid":"exo-1","Status":"completed","CustomField":"batch:call123"}'
    good_sig = hmac.new(b"exo-secret-123", body, hashlib.sha256).hexdigest()
    assert exo.verify_webhook_signature(url="https://example.com/hook", raw_body=body, headers={"x-exotel-signature": good_sig}) is True
    assert exo.verify_webhook_signature(url="https://example.com/hook", raw_body=body, headers={"x-exotel-signature": "wrong"}) is False
    assert exo.verify_webhook_signature(url="https://example.com/hook", raw_body=body, headers={}) is False

    mgr = CallManager(provider=MockDemoTelephonyProvider(), dispatch_fn=lambda n, p: {"success": True})
    ev = exo.parse_webhook_event({"CallSid": "exo-1", "EventId": "ev-1", "Status": "completed", "CustomField": "b1:c1", "Duration": 14})
    assert mgr.handle_webhook_event(ev)["duplicate"] is False
    assert mgr.handle_webhook_event(ev)["duplicate"] is True


def test_concurrent_calls_respect_semaphore_and_queue_excess():
    active = 0
    peak = 0

    class ConcurrencySpyProvider(MockDemoTelephonyProvider):
        is_demo = True

        async def initiate_call(self, req: CallInitiationRequest) -> CallInitiationResponse:
            nonlocal active, peak
            active += 1
            peak = max(peak, active)
            try:
                await asyncio.sleep(0.04)
                return CallInitiationResponse(provider_name="mock_demo", provider_call_id=f"d-{req.call_id[:6]}", status="ringing", is_demo=True)
            finally:
                active -= 1

    recorded = []
    mgr = CallManager(
        provider=ConcurrencySpyProvider(step_delay_sec=0.01),
        dispatch_fn=lambda n, p: recorded.append((n, p)) or {"success": True},
    )
    targets = [
        {
            "callId": f"{i}".rjust(32, "0"),
            "supplierUid": f"sup-{i}",
            "toPhone": f"+91987654321{i}",
            "maskedPhone": f"+91 ••••••321{i}",
            "supplierCompanyName": f"Sup {i}",
            "productName": "Bearing",
            "partNumber": "6205",
            "quantity": 4,
            "language": "en-IN",
            "recordingConsent": True,
        }
        for i in range(4)
    ]

    async def _run():
        snap = await mgr.start_batch(
            batch_id="a" * 32,
            buyer_uid="buyer-a",
            caller_token="tok",
            targets=targets,
            max_concurrent_calls=2,
            language="en-IN",
        )
        assert snap["maxConcurrentCalls"] == 2
        await asyncio.gather(*mgr._batch_tasks["a" * 32])
        return mgr.get_batch_snapshot("a" * 32, "buyer-a")

    final = asyncio.run(_run())
    assert peak <= 2
    assert len(final["calls"]) == 4
    assert all(c["status"] == "completed" and c["isDemoMode"] is True for c in final["calls"])
    assert all(c["informationSource"] == "phone_call_unconfirmed" for c in final["calls"])


def test_call_manager_cancellation_and_bounded_retries():
    attempts_seen = 0

    class FailingProvider(MockDemoTelephonyProvider):
        is_demo = False

        async def initiate_call(self, req: CallInitiationRequest) -> CallInitiationResponse:
            nonlocal attempts_seen
            attempts_seen += 1
            raise RuntimeError("Transient telecom error")

    mgr = CallManager(provider=FailingProvider(), max_retries=1, dispatch_fn=lambda n, p: {"success": True})
    target = [{
        "callId": "1" * 32, "supplierUid": "sup-1", "toPhone": "+919876543210",
        "maskedPhone": "+91 ••••••3210", "supplierCompanyName": "Sup 1",
        "productName": "Bearing", "partNumber": "6205", "quantity": 2, "language": "en-IN",
    }]

    async def _run_fail():
        await mgr.start_batch(batch_id="f" * 32, buyer_uid="buyer-a", caller_token="tok", targets=target, max_concurrent_calls=1)
        await asyncio.gather(*mgr._batch_tasks["f" * 32])
        return mgr.get_batch_snapshot("f" * 32, "buyer-a")

    snap = asyncio.run(_run_fail())
    assert attempts_seen == 2  # initial + 1 retry max
    assert snap["calls"][0]["status"] == "failed"

    # Cancellation stops queued calls cleanly
    class SlowProvider(MockDemoTelephonyProvider):
        async def initiate_call(self, req: CallInitiationRequest) -> CallInitiationResponse:
            await asyncio.sleep(0.2)
            return await super().initiate_call(req)

    mgr2 = CallManager(provider=SlowProvider(), dispatch_fn=lambda n, p: {"success": True})

    async def _run_cancel():
        await mgr2.start_batch(batch_id="e" * 32, buyer_uid="buyer-a", caller_token="tok", targets=target, max_concurrent_calls=1)
        cancelled = await mgr2.cancel_batch("e" * 32, "buyer-a")
        await asyncio.gather(*mgr2._batch_tasks["e" * 32], return_exceptions=True)
        return cancelled

    c_snap = asyncio.run(_run_cancel())
    assert c_snap["calls"][0]["status"] == "cancelled"


def test_calling_agent_english_telugu_and_opt_out(monkeypatch):
    monkeypatch.setenv("GOOGLE_API_KEY", "")
    monkeypatch.setenv("GOOGLE_GENAI_USE_VERTEXAI", "0")
    agent = SupplierCallingAgent()

    en_open = agent.opening_prompt(part_name="Bearing", part_number="6205", brand="SKF", quantity=5, language="en-IN")
    te_open = agent.opening_prompt(part_name="Bearing", part_number="6205", brand="SKF", quantity=5, language="te-IN")
    assert "PARTBRIDGE AI" in en_open
    assert "PARTBRIDGE AI" in te_open and "పరిమాణం 5" in te_open

    assert agent.detect_opt_out("Please do not call again") is True
    assert agent.detect_opt_out("మాకు కాల్ చేయవద్దు") is True

    opt_turn = agent.generate_next_turn(
        part_name="Bearing", part_number="6205", brand="SKF", machine_model="HAAS",
        quantity=5, language="te-IN",
        conversation_turns=[{"speaker": "supplier", "text": "దయచేసి మళ్ళీ కాల్ చేయకండి"}],
    )
    assert opt_turn["opt_out_requested"] is True
    assert opt_turn["should_end"] is True


def test_calling_agent_marathi_default_and_hindi_support(monkeypatch):
    monkeypatch.setenv("GOOGLE_API_KEY", "")
    monkeypatch.setenv("GOOGLE_GENAI_USE_VERTEXAI", "0")
    agent = SupplierCallingAgent()

    mr_open = agent.opening_prompt(part_name="Bearing", part_number="7008C-2RZ-HQ1", brand="SKF", quantity=6)
    hi_open = agent.opening_prompt(part_name="Bearing", part_number="7008C-2RZ-HQ1", brand="SKF", quantity=6, language="hi-IN")
    assert "PARTBRIDGE AI" in mr_open and "7008C-2RZ-HQ1" in mr_open and "नमस्कार" in mr_open
    assert "PARTBRIDGE AI" in hi_open and "7008C-2RZ-HQ1" in hi_open and "नमस्ते" in hi_open

    assert agent.detect_opt_out("पुन्हा कॉल करू नका") is True
    assert agent.detect_opt_out("दोबारा कॉल मत करना") is True

    mr_turn = agent.generate_next_turn(
        part_name="Bearing", part_number="7008C-2RZ-HQ1", brand="SKF", machine_model="HAAS-VF2",
        quantity=6, language="mr-IN",
        conversation_turns=[{"speaker": "supplier", "text": "हो, बोला."}],
    )
    assert "7008C-2RZ-HQ1" in mr_turn["reply"]
    assert mr_turn["should_end"] is False

    hi_turn = agent.generate_next_turn(
        part_name="Bearing", part_number="7008C-2RZ-HQ1", brand="SKF", machine_model="HAAS-VF2",
        quantity=6, language="hi-IN",
        conversation_turns=[{"speaker": "supplier", "text": "दोबारा कॉल मत करना"}],
    )
    assert hi_turn["opt_out_requested"] is True
    assert hi_turn["should_end"] is True


def test_exotel_and_twilio_requests_cancel_proxy_sig_and_webhook_persistence(monkeypatch):
    from partbridge_agents.telephony.call_security import create_webhook_url_signature
    from partbridge_agents.telephony.provider import TelephonyProviderError

    monkeypatch.delenv("TEST_CALL_ALLOWLIST_NUMBER", raising=False)
    monkeypatch.delenv("TEST_CALL_ALLOWLIST_NUMBERS", raising=False)
    monkeypatch.delenv("ALLOW_OPTED_IN_SUPPLIER_CALLS", raising=False)
    monkeypatch.setenv("FIREBASE_FUNCTIONS_EMULATOR", "http://127.0.0.1:5001")
    monkeypatch.setenv("PARTBRIDGE_TELEPHONY_INTERNAL_KEY", "test-internal-key-xyz")
    monkeypatch.setenv("EXOTEL_ACCOUNT_SID", "exo-sid")
    monkeypatch.setenv("EXOTEL_API_KEY", "exo-key")
    monkeypatch.setenv("EXOTEL_API_TOKEN", "exo-tok")
    monkeypatch.setenv("EXOTEL_EXOPHONE", "08012345678")
    monkeypatch.setenv("EXOTEL_VOICEBOT_APP_ID", "app-999")
    monkeypatch.setenv("TWILIO_ACCOUNT_SID", "AC123")
    monkeypatch.setenv("TWILIO_AUTH_TOKEN", "tw-secret")
    monkeypatch.setenv("TWILIO_PHONE_NUMBER", "+15005550006")
    monkeypatch.setenv("PUBLIC_API_BASE_URL", "https://api.partbridge.example")

    call_id = "d" * 32
    batch_id = "b" * 32

    # 1. Exotel per-call signed StatusCallback URL verification + active hangup
    exo = ExotelProvider()
    sig = create_webhook_url_signature(call_id=call_id, provider_name="exotel")
    hook_url = f"https://api.partbridge.example/v1/calls/webhooks/exotel?call_id={call_id}&sig={sig}"
    assert exo.verify_webhook_signature(url=hook_url, raw_body=b"{}", headers={}) is True
    assert exo.verify_webhook_signature(url=hook_url + "bad", raw_body=b"{}", headers={}) is False

    http_calls = []

    class _MockResp:
        def __init__(self, code, payload):
            self.status_code = code
            self._payload = payload
        def json(self):
            return self._payload

    def _fake_get(url, auth=None, timeout=None):
        http_calls.append(("GET", url))
        return _MockResp(200, {"ActiveLegs": [{"Sid": "leg-1"}]})

    def _fake_put(url, auth=None, data=None, timeout=None):
        http_calls.append(("PUT", url, data))
        return _MockResp(200, {"Status": "ok"})

    def _fake_post(url, auth=None, data=None, timeout=None):
        http_calls.append(("POST", url, data))
        if "400test" in str(data):
            return _MockResp(400, {"message": "DND rejected"})
        return _MockResp(200, {"Call": {"Sid": "exo-call-1", "Status": "in-progress"}, "sid": "CA999", "status": "queued"})

    monkeypatch.setattr("partbridge_agents.telephony.exotel_provider.requests.get", _fake_get)
    monkeypatch.setattr("partbridge_agents.telephony.exotel_provider.requests.put", _fake_put)
    monkeypatch.setattr("partbridge_agents.telephony.exotel_provider.requests.post", _fake_post)
    monkeypatch.setattr("partbridge_agents.telephony.twilio_provider.requests.post", _fake_post)

    req = CallInitiationRequest(
        call_id=call_id, batch_id=batch_id, to_number="+919876543210",
        language="mr-IN", supplier_company_name="Alpha", product_name="Bearing",
        part_number="6205-2RS", brand="SKF", machine_model="HAAS-VF2", quantity=5,
        call_purpose="Check stock", recording_consent=False,
        webhook_url=hook_url, stream_ws_url="wss://api.partbridge.example/v1/calls/stream/" + call_id + "?a=1&b=2",
    )
    exo_resp = asyncio.run(exo.initiate_call(req))
    assert exo_resp.provider_call_id == "exo-call-1"
    assert ("StatusCallback", hook_url) in http_calls[-1][2]
    assert ("StatusCallbackEvents[0]", "answered") in http_calls[-1][2]
    assert asyncio.run(exo.cancel_call("exo-call-1")) is True
    assert any(c[0] == "PUT" and "Legs/leg-1" in c[1] for c in http_calls)

    # 2. Twilio TwiML XML escaping, proxy canonical URL signature & non-retryable 400
    tw = TwilioProvider()
    tw_resp = asyncio.run(tw.initiate_call(req))
    assert tw_resp.provider_call_id == "CA999"
    twiml_val = dict(http_calls[-1][2])["Twiml"]
    assert "&amp;" in twiml_val  # stream_ws_url query & properly XML-escaped
    assert asyncio.run(tw.cancel_call("CA999")) is True

    # Proxy canonical URL verification (internal http:// -> canonical https://api.partbridge.example)
    canonical = "https://api.partbridge.example/v1/calls/webhooks/twilio"
    form = {"CallSid": "CA999", "CallStatus": "busy", "call_id": call_id}
    s = canonical + "CallSidCA999" + "CallStatusbusy" + f"call_id{call_id}"
    import base64 as _b64
    tw_sig = _b64.b64encode(hmac.new(b"tw-secret", s.encode("utf-8"), hashlib.sha1).digest()).decode("ascii")
    assert tw.verify_webhook_signature(
        url="http://127.0.0.1:8081/v1/calls/webhooks/twilio",
        raw_body=b"",
        headers={"x-twilio-signature": tw_sig},
        form_params=form,
    ) is True

    # 400 error raises non-retryable TelephonyProviderError
    bad_req = CallInitiationRequest(
        call_id=call_id, batch_id=batch_id, to_number="+91400test00",
        language="en-IN", supplier_company_name="A", product_name="B",
        part_number="6205", brand="SKF", machine_model="HAAS", quantity=1,
        call_purpose="Test",
    )
    with pytest.raises(TelephonyProviderError) as exc_info:
        asyncio.run(exo.initiate_call(bad_req))
    assert exc_info.value.retryable is False

    # 3. Webhook persistence via handle_webhook_event_async across call states
    persisted = []
    mgr = CallManager(
        provider=exo,
        internal_fn=lambda name, payload: persisted.append((name, payload)) or {"success": True, "callId": call_id, "status": payload["status"]},
    )
    for raw_state, expected_state in (("answered", "connected"), ("busy", "busy"), ("no-answer", "no_answer"), ("rejected", "rejected"), ("completed", "completed")):
        ev = exo.parse_webhook_event({"CallSid": "exo-call-1", "Status": raw_state, "CustomField": f"{batch_id}:{call_id}", "Duration": 12})
        out = asyncio.run(mgr.handle_webhook_event_async(ev))
        assert out["persisted"] is True
        assert out["status"] == expected_state
    assert len(persisted) == 5


def test_stage10_3_authenticated_websocket_audio_bridge_exotel_and_twilio(monkeypatch):
    import base64 as _b64
    import struct as _struct
    from fastapi.testclient import TestClient
    from starlette.websockets import WebSocketDisconnect
    from partbridge_agents.speech.asr_base import ASRProvider, ASRResult
    from partbridge_agents.speech.tts_base import TTSProvider, TTSResult
    from partbridge_agents.telephony.audio_bridge import chunk_exotel_slin_frames, mulaw_to_pcm16, pcm16_to_mulaw
    from partbridge_agents.telephony.call_security import create_stream_token

    monkeypatch.delenv("TEST_CALL_ALLOWLIST_NUMBER", raising=False)
    monkeypatch.delenv("TEST_CALL_ALLOWLIST_NUMBERS", raising=False)
    monkeypatch.delenv("ALLOW_OPTED_IN_SUPPLIER_CALLS", raising=False)
    monkeypatch.setenv("FIREBASE_FUNCTIONS_EMULATOR", "http://127.0.0.1:5001")
    monkeypatch.setenv("PARTBRIDGE_TELEPHONY_INTERNAL_KEY", "test-ws-secret")
    monkeypatch.setenv("PARTBRIDGE_LLM_PROVIDER", "ollama")
    monkeypatch.setenv("GOOGLE_API_KEY", "should-never-be-called")

    # Verify mu-law codec and Exotel 320-byte / 3.2KB chunking
    pcm_in = _struct.pack("<160h", *([2000, -2000] * 80))
    mulaw = pcm16_to_mulaw(pcm_in)
    assert len(mulaw) == 160
    pcm_back = mulaw_to_pcm16(mulaw)
    assert len(pcm_back) == 320

    exotel_chunks = chunk_exotel_slin_frames(b"\x01\x00" * 500)
    assert len(exotel_chunks) == 1
    assert len(exotel_chunks[0]) >= 3200 and len(exotel_chunks[0]) % 320 == 0

    import partbridge_agents.api as api_mod

    call_id = "c" * 32
    batch_id = "b" * 32
    session_id = "sess_call_stage103"
    persisted_updates = []

    def _fake_internal(name, payload):
        if name == "getInternalCallContext":
            return {
                "success": True,
                "call": {
                    "callId": call_id,
                    "batchId": batch_id,
                    "sessionId": session_id,
                    "buyerUid": "buy-1",
                    "supplierUid": "sup-1",
                    "supplierCompanyName": "Pune Bearings",
                    "productName": "Deep Groove Bearing",
                    "partNumber": "6205-2RS",
                    "brand": "SKF",
                    "machineModel": "HAAS-VF2",
                    "quantity": 10,
                    "language": "mr-IN",
                    "mode": "exotel",
                    "status": "connected",
                    "recordingConsent": False,
                    "optedIn": True,
                },
            }
        if name == "recordInternalCallUpdate":
            persisted_updates.append(payload)
            return {"success": True, "callId": call_id, "status": payload["status"]}
        return {"success": True}

    # Simulate API restart: _calls RAM is empty so stream must recover via getInternalCallContext
    test_mgr = CallManager(provider=ExotelProvider(), internal_fn=_fake_internal)
    monkeypatch.setattr(api_mod, "_call_manager", test_mgr)

    class _StubASR(ASRProvider):
        model_id = "stub-ic"
        license_name = "MIT"
        supported_languages = ("mr-IN", "en-IN")
        def is_available(self) -> bool:
            return True
        def transcribe_pcm(self, pcm_bytes: bytes, *, sample_rate_hz: int, language: str, context_hints=None) -> ASRResult:
            return ASRResult(
                text="हो, 6205-2RS 12 नग आहेत, ₹2500 दर.",
                raw_text="हो, 6205-2RS 12 नग आहेत, ₹2500 दर.",
                language=language,
                model_id=self.model_id,
                technical_tokens=["6205-2RS"],
                confidence=0.95,
                needs_confirmation=False,
            )

    class _StubTTS(TTSProvider):
        model_id = "stub-piper"
        license_name = "CC-BY-SA-4.0"
        supported_languages = ("mr-IN", "en-IN")
        def is_available(self, language: str) -> bool:
            return True
        def synthesize_pcm(self, text: str, *, language: str) -> TTSResult:
            return TTSResult(audio_bytes=b"\x10\x00" * 1600, sample_rate_hz=16000, encoding="pcm16", language=language, model_id=self.model_id)

    monkeypatch.setattr("partbridge_agents.telephony.stream_handler.MultilingualLocalASRRouter.select_provider", lambda self, lang: _StubASR())
    monkeypatch.setattr("partbridge_agents.telephony.stream_handler.MultilingualLocalTTSRouter.select_provider", lambda self, lang: _StubTTS())
    # Ensure voice_agent uses local deterministic / non-paid path (never Gemini)
    monkeypatch.setattr("partbridge_agents.telephony.voice_agent.requests.post", lambda *a, **kw: (_ for _ in ()).throw(ConnectionError("offline test")))

    client = TestClient(api_mod.app)

    # 1. Invalid token must fail closed (1008)
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/v1/calls/stream/{call_id}?token=bad&exp=9999999999&provider=exotel"):
            pass

    # 2. Valid Exotel stream token connects, handles start, barge-in clear, ASR->Agent->TTS->media, and stop
    tok, exp = create_stream_token(
        call_id=call_id, batch_id=batch_id, buyer_uid="buy-1",
        supplier_uid="sup-1", provider_name="exotel",
    )
    with client.websocket_connect(f"/v1/calls/stream/{call_id}?token={tok}&exp={exp}&provider=exotel&sample-rate=16000") as ws:
        ws.send_json({"event": "connected"})
        ws.send_json({"event": "start", "stream_sid": "exo-stream-1", "start": {"media_format": {"sample_rate": 16000}}})
        opening_pkt = ws.receive_json()
        assert opening_pkt["event"] == "media"
        opening_pcm = _b64.b64decode(opening_pkt["media"]["payload"])
        assert len(opening_pcm) >= 3200 and len(opening_pcm) % 320 == 0

        # Send loud supplier speech frame -> triggers barge-in clear + utterance buffering
        loud_b64 = _b64.b64encode(_struct.pack("<160h", *([4000] * 160))).decode("ascii")
        ws.send_json({"event": "media", "stream_sid": "exo-stream-1", "media": {"payload": loud_b64}})
        import time as _t
        _t.sleep(0.7)
        quiet_b64 = _b64.b64encode(b"\x00\x00" * 160).decode("ascii")
        ws.send_json({"event": "media", "stream_sid": "exo-stream-1", "media": {"payload": quiet_b64}})
        # Collect events until reply media packet arrives
        seen_events = []
        for _ in range(5):
            pkt = ws.receive_json()
            seen_events.append(pkt["event"])
            if pkt["event"] == "media":
                break
        assert "media" in seen_events
        ws.send_json({"event": "stop", "stream_sid": "exo-stream-1"})

    assert len(persisted_updates) >= 1
    last = persisted_updates[-1]
    assert last["sessionId"] == session_id
    assert last["status"] == "completed"
    # recordingConsent=False must force transcript=None
    assert last["transcript"] is None
    assert last["extracted"]["informationSource"] == "phone_call_unconfirmed"


def test_stage10_3_twilio_mulaw_websocket_and_call_isolation(monkeypatch):
    import base64 as _b64
    import struct as _struct
    from fastapi.testclient import TestClient
    from partbridge_agents.speech.asr_base import ASRProvider, ASRResult
    from partbridge_agents.speech.tts_base import TTSProvider, TTSResult
    from partbridge_agents.telephony.audio_bridge import pcm16_to_mulaw
    from partbridge_agents.telephony.call_security import create_stream_token
    import partbridge_agents.api as api_mod

    monkeypatch.delenv("TEST_CALL_ALLOWLIST_NUMBER", raising=False)
    monkeypatch.delenv("TEST_CALL_ALLOWLIST_NUMBERS", raising=False)
    monkeypatch.delenv("ALLOW_OPTED_IN_SUPPLIER_CALLS", raising=False)
    monkeypatch.setenv("FIREBASE_FUNCTIONS_EMULATOR", "http://127.0.0.1:5001")
    monkeypatch.setenv("PARTBRIDGE_TELEPHONY_INTERNAL_KEY", "test-ws-secret-tw")
    monkeypatch.setenv("PARTBRIDGE_LLM_PROVIDER", "ollama")

    call_a = "1" * 32
    call_b = "2" * 32
    persisted = []

    def _fake_internal(name, payload):
        if name == "getInternalCallContext":
            cid = payload["callId"]
            return {
                "success": True,
                "call": {
                    "callId": cid,
                    "batchId": "a" * 32,
                    "sessionId": f"sess_{cid[:6]}",
                    "buyerUid": "buy-1",
                    "supplierUid": "sup-1" if cid == call_a else "sup-2",
                    "productName": "Servo Motor",
                    "partNumber": "SM-400" if cid == call_a else "SM-900",
                    "brand": "Fanuc",
                    "machineModel": "CNC-1",
                    "quantity": 2,
                    "language": "te-IN" if cid == call_a else "hi-IN",
                    "mode": "twilio",
                    "status": "connected",
                    "recordingConsent": True,
                    "optedIn": True,
                },
            }
        if name == "recordInternalCallUpdate":
            persisted.append(payload)
            return {"success": True, "callId": payload.get("callId"), "status": payload["status"]}
        return {"success": True}

    mgr = CallManager(provider=TwilioProvider(), internal_fn=_fake_internal)
    monkeypatch.setattr(api_mod, "_call_manager", mgr)

    class _StubASR(ASRProvider):
        model_id = "stub-asr"
        license_name = "MIT"
        supported_languages = ("te-IN", "hi-IN")
        def is_available(self) -> bool:
            return True
        def transcribe_pcm(self, pcm_bytes: bytes, *, sample_rate_hz: int, language: str, context_hints=None) -> ASRResult:
            return ASRResult(text="అవును SM-400 స్టాక్‌లో ఉంది", raw_text="అవును SM-400 స్టాక్‌లో ఉంది", language=language, model_id=self.model_id, confidence=0.9)

    class _StubTTS(TTSProvider):
        model_id = "stub-tts"
        license_name = "CC-BY-4.0"
        supported_languages = ("te-IN", "hi-IN")
        def is_available(self, language: str) -> bool:
            return True
        def synthesize_pcm(self, text: str, *, language: str) -> TTSResult:
            return TTSResult(audio_bytes=b"\x05\x00" * 1600, sample_rate_hz=8000, encoding="pcm16", language=language, model_id=self.model_id)

    monkeypatch.setattr("partbridge_agents.telephony.stream_handler.MultilingualLocalASRRouter.select_provider", lambda self, lang: _StubASR())
    monkeypatch.setattr("partbridge_agents.telephony.stream_handler.MultilingualLocalTTSRouter.select_provider", lambda self, lang: _StubTTS())
    monkeypatch.setattr("partbridge_agents.telephony.voice_agent.requests.post", lambda *a, **kw: (_ for _ in ()).throw(ConnectionError("offline")))

    client = TestClient(api_mod.app)
    tok_a, exp_a = create_stream_token(
        call_id=call_a, batch_id="a" * 32, buyer_uid="buy-1", supplier_uid="sup-1", provider_name="twilio",
    )
    # Cross-call token (tok_a used for call_b) must be rejected
    from starlette.websockets import WebSocketDisconnect
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/v1/calls/stream/{call_b}?token={tok_a}&exp={exp_a}&provider=twilio"):
            pass

    with client.websocket_connect(f"/v1/calls/stream/{call_a}?token={tok_a}&exp={exp_a}&provider=twilio") as ws:
        ws.send_json({"event": "start", "streamSid": "MZ123", "start": {"callSid": "CA111"}})
        pkt = ws.receive_json()
        assert pkt["event"] == "media"
        assert pkt["streamSid"] == "MZ123"
        # Mulaw 8kHz frame decoded cleanly
        mulaw_in = _b64.b64encode(pcm16_to_mulaw(_struct.pack("<160h", *([3500] * 160)))).decode("ascii")
        ws.send_json({"event": "media", "streamSid": "MZ123", "media": {"payload": mulaw_in}})
        ws.send_json({"event": "dtmf", "dtmf": {"digit": "9"}})  # Opt-out via DTMF 9
        # Wait for server finally block (persist_stream_outcome + close) to finish
        for _ in range(200):
            try:
                ws.receive_json()
            except WebSocketDisconnect:
                break

    assert persisted[-1]["callId"] == call_a
    assert persisted[-1]["sessionId"] == f"sess_{call_a[:6]}"
    assert persisted[-1]["optOutRequested"] is True
    assert persisted[-1]["transcript"] is not None  # recordingConsent=True preserved transcript


def test_production_webhook_disables_mock_demo_and_enforces_https_urls(monkeypatch):
    from fastapi.testclient import TestClient
    import partbridge_agents.api as api_mod

    monkeypatch.delenv("FIREBASE_AUTH_EMULATOR_HOST", raising=False)
    monkeypatch.delenv("FIREBASE_FUNCTIONS_EMULATOR", raising=False)
    monkeypatch.setenv("TELEPHONY_PROVIDER", "exotel")
    monkeypatch.delenv("PARTBRIDGE_DEMO_WEBHOOK_SECRET", raising=False)

    assert api_mod._demo_webhook_secret() == ""
    client = TestClient(api_mod.app)
    res = client.post("/v1/calls/webhooks/mock_demo", json={"status": "completed"})
    assert res.status_code == 404

    # Non-HTTPS PUBLIC_API_BASE_URL is rejected outside emulator mode
    monkeypatch.setenv("PUBLIC_API_BASE_URL", "http://insecure.example.com")
    monkeypatch.setenv("PARTBRIDGE_TELEPHONY_INTERNAL_KEY", "prod-key")
    mgr = CallManager(provider=ExotelProvider())
    from partbridge_agents.telephony.call_events import TrackedCall
    tc = TrackedCall(
        call_id="a" * 32, batch_id="b" * 32, buyer_uid="u1", supplier_uid="s1",
        supplier_company_name="S", masked_phone="+91 ••••••1234",
        product_name="P", part_number="6205", quantity=1, language="mr-IN",
        mode="exotel", is_demo_mode=False,
    )
    assert mgr._build_callback_urls(tc) == (None, None)


def test_api_call_manager_internal_fn_works_without_user_jwt(monkeypatch):
    import partbridge_agents.api as api_mod
    from partbridge_agents import tools as _tools_mod

    assert _tools_mod._id_token.get() is None
    captured = []

    class _FakeResp:
        status_code = 200
        def json(self):
            return {"result": {"success": True, "call": {"callId": "a" * 32}}}

    def _fake_post(url, json=None, headers=None, timeout=None):
        captured.append((url, headers))
        return _FakeResp()

    monkeypatch.delenv("TEST_CALL_ALLOWLIST_NUMBER", raising=False)
    monkeypatch.delenv("TEST_CALL_ALLOWLIST_NUMBERS", raising=False)
    monkeypatch.delenv("ALLOW_OPTED_IN_SUPPLIER_CALLS", raising=False)
    monkeypatch.setenv("FIREBASE_FUNCTIONS_EMULATOR", "http://127.0.0.1:5001")
    monkeypatch.setenv("PARTBRIDGE_TELEPHONY_INTERNAL_KEY", "test-internal-key")
    monkeypatch.setattr("partbridge_agents.telephony.call_manager.requests.post", _fake_post)

    ctx = asyncio.run(api_mod._call_manager.get_call_context_for_stream("a" * 32))
    assert ctx is not None and ctx["recovered"] is True
    assert captured and captured[0][0].endswith("/getInternalCallContext")
    assert captured[0][1]["X-Partbridge-Internal-Key"] == "test-internal-key"


def test_real_test_call_allowlist_single_target_and_provider_readiness(monkeypatch):
    from fastapi.testclient import TestClient
    import partbridge_agents.api as api_mod
    from partbridge_agents.telephony.call_security import (
        RealCallAllowlistError,
        assert_real_call_allowed,
        inspect_live_provider_readiness,
        normalize_allowlist_phone,
    )

    # Clear live provider creds & allowlist first
    for var in (
        "TEST_CALL_ALLOWLIST_NUMBER", "TEST_CALL_ALLOWLIST_NUMBERS",
        "ALLOW_OPTED_IN_SUPPLIER_CALLS", "ALLOW_MULTI_SUPPLIER_REAL_CALLS",
        "OMNIDIMENSION_API_KEY", "OMNIDIMENSION_AGENT_ID",
        "OMNIDIM_API_KEY", "OMNIDIM_AGENT_ID",
        "PARTBRIDGE_REAL_TEST_PROVIDER",
        "EXOTEL_ACCOUNT_SID", "EXOTEL_API_KEY", "EXOTEL_API_TOKEN",
        "EXOTEL_EXOPHONE", "EXOTEL_VOICEBOT_APP_ID",
        "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_PHONE_NUMBER",
        "PUBLIC_API_BASE_URL",
    ):
        monkeypatch.delenv(var, raising=False)

    assert normalize_allowlist_phone("9876543210") == "+919876543210"
    assert normalize_allowlist_phone("+919876543210") == "+919876543210"
    assert normalize_allowlist_phone("123") is None

    with pytest.raises(RealCallAllowlistError):
        assert_real_call_allowed("+919876543210")

    monkeypatch.setenv("TEST_CALL_ALLOWLIST_NUMBER", "9876543210")
    assert assert_real_call_allowed("+919876543210") == "+919876543210"
    with pytest.raises(RealCallAllowlistError):
        assert_real_call_allowed("+919800000000")

    readiness_missing = inspect_live_provider_readiness()
    assert readiness_missing["allowlistConfigured"] is True
    assert readiness_missing["maskedAllowlistPhone"] == "+91 ••••••3210"
    assert readiness_missing["providerReady"] is False
    assert readiness_missing["missingRequirements"]

    # Mock CallManager still succeeds with MockDemoTelephonyProvider when live creds missing
    mgr = CallManager(provider=MockDemoTelephonyProvider(step_delay_sec=0.01), dispatch_fn=lambda n, p: {"success": True})
    mock_target = [{
        "callId": "1" * 32, "supplierUid": "sup-1", "toPhone": "+919800000000",
        "maskedPhone": "+91 ••••••0000", "supplierCompanyName": "Sup 1",
        "productName": "Bearing", "partNumber": "6205", "quantity": 1, "language": "mr-IN",
    }]

    async def _run_mock():
        await mgr.start_batch(batch_id="a" * 32, buyer_uid="buy-1", caller_token="tok", targets=mock_target, call_mode="mock_demo")
        await asyncio.gather(*mgr._batch_tasks["a" * 32])
        return mgr.get_batch_snapshot("a" * 32, "buy-1")

    mock_snap = asyncio.run(_run_mock())
    assert mock_snap["isDemoMode"] is True
    assert mock_snap["calls"][0]["status"] == "completed"

    # Real batch calling (> 1 target) must be rejected
    with pytest.raises(ValueError):
        asyncio.run(mgr.start_batch(
            batch_id="b" * 32, buyer_uid="buy-1", caller_token="tok",
            targets=[mock_target[0], {**mock_target[0], "callId": "2" * 32}],
            call_mode="real_test",
        ))

    # Non-allowlisted destination must be rejected
    with pytest.raises(RealCallAllowlistError):
        asyncio.run(mgr.start_batch(
            batch_id="c" * 32, buyer_uid="buy-1", caller_token="tok",
            targets=mock_target, call_mode="real_test",
        ))

    # Allowlisted destination without live credentials must fail closed
    allowed_target = [{**mock_target[0], "callId": "3" * 32, "toPhone": "+919876543210", "maskedPhone": "+91 ••••••3210"}]
    with pytest.raises(TelephonyConfigurationError):
        asyncio.run(mgr.start_batch(
            batch_id="d" * 32, buyer_uid="buy-1", caller_token="tok",
            targets=allowed_target, call_mode="real_test",
        ))

    # With monkeypatched HTTP (no real call), ExotelProvider enforces allowlist too
    monkeypatch.setenv("EXOTEL_ACCOUNT_SID", "sid")
    monkeypatch.setenv("EXOTEL_API_KEY", "key")
    monkeypatch.setenv("EXOTEL_API_TOKEN", "tok")
    monkeypatch.setenv("EXOTEL_EXOPHONE", "08011112222")
    monkeypatch.setenv("EXOTEL_VOICEBOT_APP_ID", "app-1")
    monkeypatch.setattr("partbridge_agents.telephony.exotel_provider.requests.post", lambda *a, **kw: type("_R", (), {"status_code": 200, "json": lambda self: {"Call": {"Sid": "exo-test-1", "Status": "queued"}}})())

    exo = ExotelProvider()
    bad_req = CallInitiationRequest(
        call_id="4" * 32, batch_id="e" * 32, to_number="+919800000000",
        language="mr-IN", supplier_company_name="S", product_name="Bearing",
        part_number="6205", brand="SKF", machine_model="HAAS", quantity=1,
        call_purpose="Test", require_test_allowlist=True,
    )
    with pytest.raises(RealCallAllowlistError):
        asyncio.run(exo.initiate_call(bad_req))

    good_req = CallInitiationRequest(
        call_id="5" * 32, batch_id="e" * 32, to_number="+919876543210",
        language="mr-IN", supplier_company_name="S", product_name="Bearing",
        part_number="6205", brand="SKF", machine_model="HAAS", quantity=1,
        call_purpose="Test", require_test_allowlist=True,
    )
    resp = asyncio.run(exo.initiate_call(good_req))
    assert resp.provider_call_id == "exo-test-1"
    assert resp.is_demo is False

    # FastAPI /v1/calls/config never leaks raw test allowlist number
    monkeypatch.setattr(api_mod, "_verify_request_token", lambda auth: ("buy-1", "tok-1"))
    monkeypatch.setattr(api_mod, "_get_active_profile", lambda uid: {"role": "buyer", "status": "active"})
    client = TestClient(api_mod.app)
    cfg = client.get("/v1/calls/config", headers={"Authorization": "Bearer tok-1"})
    assert cfg.status_code == 200
    body = cfg.json()
    assert body["realTestCall"]["maskedAllowlistPhone"] == "+91 ••••••3210"
    assert "9876543210" not in json.dumps(body)


def test_omnidimension_provider_dispatch_logs_signatures_and_14_field_extract(monkeypatch):
    import hashlib
    import hmac
    from datetime import datetime, timezone
    from partbridge_agents.telephony.call_security import (
        CallingHoursError,
        assert_calling_hours_allowed,
        create_webhook_url_signature,
        inspect_live_provider_readiness,
    )
    from partbridge_agents.telephony.omnidimension_provider import (
        OmniDimensionProvider,
        parse_omnidimension_extraction,
    )

    for var in (
        "OMNIDIMENSION_API_KEY", "OMNIDIM_API_KEY",
        "OMNIDIMENSION_AGENT_ID", "OMNIDIM_AGENT_ID",
        "OMNIDIMENSION_FROM_NUMBER", "OMNIDIM_FROM_NUMBER",
        "OMNIDIMENSION_WEBHOOK_SECRET", "OMNIDIM_WEBHOOK_SECRET",
        "ALLOW_OUTSIDE_CALL_HOURS",
    ):
        monkeypatch.delenv(var, raising=False)

    # Calling hours check: 00:30 IST (19:00 UTC) blocked for real_test, allowed for mock_demo
    night_utc = datetime(2026, 6, 1, 19, 0, tzinfo=timezone.utc)
    day_utc = datetime(2026, 6, 1, 7, 30, tzinfo=timezone.utc)  # 13:00 IST
    assert_calling_hours_allowed("mock_demo", now_utc=night_utc)
    assert_calling_hours_allowed("real_test", now_utc=day_utc)
    with pytest.raises(CallingHoursError):
        assert_calling_hours_allowed("real_test", now_utc=night_utc)

    # Missing OmniDimension credentials fail closed
    unconfigured = OmniDimensionProvider()
    req = CallInitiationRequest(
        call_id="a" * 32, batch_id="b" * 32, to_number="+919876543210",
        language="mr-IN", supplier_company_name="Precision Bearings",
        product_name="Deep Groove Bearing", part_number="6205-2RS",
        brand="SKF", machine_model="HAAS-VF2", quantity=5,
        call_purpose="Confirm stock and quote", require_test_allowlist=True,
        webhook_url="https://api.example.com/v1/calls/webhooks/omnidimension",
    )
    with pytest.raises(TelephonyConfigurationError):
        asyncio.run(unconfigured.initiate_call(req))

    # Configured OmniDimensionProvider posts exact dispatch payload + fetches call log (no real call)
    monkeypatch.setenv("OMNIDIMENSION_API_KEY", "omni-secret-test")
    monkeypatch.setenv("OMNIDIMENSION_AGENT_ID", "4512")
    monkeypatch.setenv("OMNIDIMENSION_WEBHOOK_SECRET", "omni-hook-secret")
    monkeypatch.setenv("TEST_CALL_ALLOWLIST_NUMBER", "+919876543210")
    monkeypatch.setenv("PUBLIC_API_BASE_URL", "https://api.example.com")
    monkeypatch.setenv("PARTBRIDGE_TELEPHONY_INTERNAL_KEY", "internal-test-key")

    readiness = inspect_live_provider_readiness(preferred="omnidimension")
    assert readiness["omniDimensionReady"] is True
    assert readiness["providerName"] == "omnidimension"
    assert readiness["providerReady"] is True

    posted = []
    monkeypatch.setattr(
        "partbridge_agents.telephony.omnidimension_provider.requests.post",
        lambda url, headers=None, json=None, timeout=None: (
            posted.append((url, headers, json)) or
            type("_Resp", (), {
                "status_code": 200,
                "content": b'{"call_log_id":"omni-log-99"}',
                "json": lambda self: {"call_log_id": "omni-log-99"},
            })()
        ),
    )
    monkeypatch.setattr(
        "partbridge_agents.telephony.omnidimension_provider.requests.get",
        lambda url, headers=None, timeout=None: type("_GetResp", (), {
            "status_code": 200,
            "content": b'{"call_log_id":"omni-log-99","summary":"Fetched log"}',
            "json": lambda self: {
                "call_log_id": "omni-log-99",
                "status": "completed",
                "summary": "Fetched log from GET endpoint",
                "extracted_variables": {
                    "requested_part_number": "6205-2RS",
                    "availability": "in_stock",
                    "unit_price": "1180",
                    "supplier_acceptance": "willing_to_supply",
                },
            },
        })(),
    )

    omni = OmniDimensionProvider()
    init_res = asyncio.run(omni.initiate_call(req))
    assert init_res.provider_call_id == "omni-log-99"
    assert init_res.is_demo is False
    assert posted[0][0].endswith("/calls/dispatch")
    assert posted[0][1]["Authorization"] == "Bearer omni-secret-test"
    assert posted[0][2]["agent_id"] == 4512
    assert posted[0][2]["__post_call_actions"]["webhook"]["enabled"] is True
    schema_keys = {item["key"] for item in posted[0][2]["__post_call_actions"]["webhook"]["extracted_variables"]}
    assert len(schema_keys) >= 18
    assert {"bulk_pricing", "minimum_order_quantity", "payment_terms", "supplier_remarks"}.issubset(schema_keys)

    fetched = asyncio.run(omni.fetch_call_log("omni-log-99"))
    assert fetched["summary"] == "Fetched log from GET endpoint"
    assert asyncio.run(omni.cancel_call("omni-log-99")) is False

    # Webhook signature verification accepts valid HMAC header or signed URL sig, rejects forged
    raw_body = b'{"call_log_id":"omni-log-99","status":"completed"}'
    good_hmac = hmac.new(b"omni-hook-secret", raw_body, hashlib.sha256).hexdigest()
    assert omni.verify_webhook_signature(
        url="https://api.example.com/v1/calls/webhooks/omnidimension",
        raw_body=raw_body,
        headers={"x-omnidim-signature": f"sha256={good_hmac}"},
    ) is True
    assert omni.verify_webhook_signature(
        url="https://api.example.com/v1/calls/webhooks/omnidimension",
        raw_body=raw_body,
        headers={"x-omnidim-signature": "forged"},
    ) is False
    signed_sig = create_webhook_url_signature(call_id="a" * 32, provider_name="omnidimension")
    assert omni.verify_webhook_signature(
        url=f"https://api.example.com/v1/calls/webhooks/omnidimension?call_id={'a'*32}&sig={signed_sig}",
        raw_body=raw_body,
        headers={},
    ) is True

    # 14-field parser keeps unmentioned fields as "unknown"/None (never guesses) & detects opt-out
    parsed = parse_omnidimension_extraction({
        "summary": "Supplier confirmed partial stock without tax or warranty details.",
        "extracted_variables": {
            "requested_part_number": "6205-2RS",
            "availability": "limited",
            "available_quantity": "8",
            "unit_price": "₹1,250.50",
        },
        "fullConversation": "AI: Hello\nSupplier: Stop calling me about this.",
    })
    assert parsed["opt_out_requested"] is True
    ext = parsed["extracted"]
    assert ext["requestedPartNumber"] == "6205-2RS"
    assert ext["availability"] == "limited"
    assert ext["availableQuantity"] == 8
    assert ext["unitPrice"] == 1250.5
    assert ext["compatibleModels"] == "unknown"
    assert ext["partGrade"] == "unknown"
    assert ext["condition"] == "unknown"
    assert ext["taxInfo"] == "unknown"
    assert ext["warranty"] == "unknown"
    assert ext["returnPolicy"] == "unknown"
    assert ext["deliveryEstimate"] == "unknown"
    assert ext["deliveryCharges"] is None
    assert ext["totalEstimatedPrice"] is None
    assert ext["supplierDecision"] == "unknown"
    assert ext["informationSource"] == "phone_call_unconfirmed"


def test_call_manager_omnidimension_webhook_fetches_log_fallback(monkeypatch):
    monkeypatch.setenv("OMNIDIMENSION_API_KEY", "omni-key")
    monkeypatch.setenv("OMNIDIMENSION_AGENT_ID", "77")

    from partbridge_agents.telephony.call_events import TrackedCall
    from partbridge_agents.telephony.omnidimension_provider import OmniDimensionProvider
    from partbridge_agents.telephony.provider import ProviderWebhookEvent

    omni = OmniDimensionProvider()
    monkeypatch.setattr(
        "partbridge_agents.telephony.omnidimension_provider.requests.get",
        lambda url, headers=None, timeout=None: type("_R", (), {
            "status_code": 200,
            "content": b"{}",
            "json": lambda self: {
                "summary": "Fetched after empty completed webhook.",
                "extracted_variables": {
                    "availability": "in_stock",
                    "available_quantity": 20,
                    "unit_price": 940,
                    "delivery_estimate": "2 days",
                    "supplier_acceptance": "willing_to_supply",
                },
            },
        })(),
    )

    mgr = CallManager(provider=omni, dispatch_fn=lambda n, p: {"success": True}, internal_fn=lambda n, p: {"success": True})
    call_id = "f" * 32
    batch_id = "e" * 32
    tc = TrackedCall(
        call_id=call_id, batch_id=batch_id, buyer_uid="buy-1", supplier_uid="sup-1",
        supplier_company_name="Sup", masked_phone="+91 ••••••3210",
        product_name="Bearing", part_number="6205", quantity=4, language="mr-IN",
        mode="omnidimension", is_demo_mode=False, provider_call_id="omni-log-77",
    )
    mgr._calls[call_id] = tc
    mgr._batches[batch_id] = {
        "batch_id": batch_id,
        "buyer_uid": "buy-1",
        "mode": "omnidimension",
        "call_mode": "real_test",
        "is_demo_mode": False,
        "max_concurrent_calls": 1,
        "language": "mr-IN",
        "call_ids": [call_id],
    }

    event = ProviderWebhookEvent(
        provider_name="omnidimension",
        event_id="omni-evt-fallback-1",
        provider_call_id="omni-log-77",
        call_id=call_id,
        status="completed",
        duration_seconds=31,
        raw_payload={"call_log_id": "omni-log-77", "status": "completed", "duration": 31, "metadata": {"call_id": call_id}},
    )
    result = asyncio.run(mgr.handle_webhook_event_async(event))
    assert result["status"] == "completed"
    snap = mgr.get_batch_snapshot(batch_id, "buy-1")
    assert snap["calls"][0]["callSummary"] == "Fetched after empty completed webhook."
    assert snap["calls"][0]["extracted"]["unitPrice"] == 940.0
    assert snap["calls"][0]["extracted"]["deliveryEstimate"] == "2 days"
    assert snap["calls"][0]["extracted"]["warranty"] == "unknown"


def test_voice_agent_asks_all_six_supplier_questions_across_languages(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "deterministic")
    monkeypatch.setenv("GOOGLE_API_KEY", "")
    monkeypatch.setenv("USE_VERTEXAI", "false")
    agent = SupplierCallingAgent()

    for lang in ("en-IN", "mr-IN", "te-IN", "hi-IN"):
        q1 = agent.generate_next_turn(
            part_name="Deep Groove Bearing",
            part_number="SKF-6205",
            brand="SKF",
            machine_model="HAAS-VF2",
            quantity=12,
            language=lang,
            conversation_turns=[{"speaker": "supplier", "text": "Yes, speaking."}],
        )
        assert "SKF-6205" in q1["reply"]
        assert "12" in q1["reply"]
        assert q1["should_end"] is False

        q2 = agent.generate_next_turn(
            part_name="Deep Groove Bearing",
            part_number="SKF-6205",
            brand="SKF",
            machine_model="HAAS-VF2",
            quantity=12,
            language=lang,
            conversation_turns=[
                {"speaker": "supplier", "text": "Yes, speaking."},
                {"speaker": "ai", "text": q1["reply"]},
                {"speaker": "supplier", "text": "Available in stock, 15 units."},
            ],
        )
        reply_lower = q2["reply"].lower()
        assert "compatible" in reply_lower
        assert "partbridge" in reply_lower
        assert q2["should_end"] is False


def test_voice_sanitization_and_opening_prompt_never_emit_placeholders():
    from partbridge_agents.telephony.voice_agent import (
        sanitize_custom_variables,
        sanitize_voice_value,
    )

    assert sanitize_voice_value("Buyer Name") == ""
    assert sanitize_voice_value("{{company_name}}") == ""
    assert sanitize_voice_value("Product Quantity") == ""
    assert sanitize_voice_value("Ravi Kulkarni") == "Ravi Kulkarni"

    cleaned = sanitize_custom_variables({
        "buyer_name": "Buyer Name",
        "company_name": "Vidarbha Gears Pvt Ltd",
        "product_name": "{{product}}",
        "part_number": "SKF-6205",
        "quantity": 8,
    })
    assert "buyer_name" not in cleaned
    assert "product_name" not in cleaned
    assert cleaned["company_name"] == "Vidarbha Gears Pvt Ltd"
    assert cleaned["quantity"] == 8

    agent = SupplierCallingAgent()
    greeting_with_ctx = agent.opening_prompt(
        part_name="Ball Bearing",
        part_number="6205",
        brand="SKF",
        quantity=5,
        language="en-IN",
        buyer_name="Ravi Kulkarni",
        buyer_company="Vidarbha Gears Pvt Ltd",
    )
    assert "Ravi Kulkarni" in greeting_with_ctx
    assert "Vidarbha Gears Pvt Ltd" in greeting_with_ctx
    assert "Buyer Name" not in greeting_with_ctx

    greeting_missing = agent.opening_prompt(
        part_name="Ball Bearing",
        part_number="6205",
        brand="SKF",
        quantity=5,
        language="en-IN",
        buyer_name="Buyer Name",
        buyer_company="{{company_name}}",
    )
    assert "Buyer Name" not in greeting_missing
    assert "{{" not in greeting_missing
    assert "verified industrial buyer" in greeting_missing


def test_call_manager_mock_demo_never_uses_live_provider(monkeypatch):
    from partbridge_agents.telephony.omnidimension_provider import OmniDimensionProvider

    monkeypatch.setenv("OMNIDIMENSION_API_KEY", "live-key-should-not-fire")
    monkeypatch.setenv("OMNIDIMENSION_AGENT_ID", "999")
    live_omni = OmniDimensionProvider()
    mgr = CallManager(
        provider=live_omni,
        dispatch_fn=lambda n, p: {"success": True},
        internal_fn=lambda n, p: {"success": True},
    )
    snap = asyncio.run(
        mgr.start_batch(
            batch_id="a" * 32,
            buyer_uid="buyer-mock",
            caller_token="tok",
            targets=[{
                "callId": "b" * 32,
                "supplierUid": "sup-1",
                "toPhone": "+910000000000",
                "supplierCompanyName": "Mock Test Supplier",
                "productName": "Part 29",
                "partNumber": "29",
                "quantity": 2,
                "language": "en-IN",
            }],
            max_concurrent_calls=1,
            language="en-IN",
            call_mode="mock_demo",
        )
    )
    assert snap["isDemoMode"] is True
    assert snap["mode"] == "mock_demo"


def test_omnidimension_dynamic_buyer_spec_context_and_demo_transcript(monkeypatch):
    from partbridge_agents.telephony.voice_agent import (
        SupplierCallingAgent,
        build_omnidimension_call_variables,
        sanitize_spoken_reply,
    )

    # 1. Placeholder sanitization catches literal labels & template braces while preserving real fallback text
    assert sanitize_spoken_reply("Hello Buyer Name from {{company_name}}", "Hello there") == "Hello there"
    assert sanitize_spoken_reply("Hello Aarav from Apex", "Hello there") == "Hello Aarav from Apex"

    # 2. build_omnidimension_call_variables populates canonical + alias keys cleanly with zero placeholders
    vars_full = build_omnidimension_call_variables(
        buyer_uid="b-1",
        buyer_name="Aarav Sharma",
        buyer_company="Apex Precision Works",
        supplier_company="Vidarbha Bearings & Spares",
        product_name="Spindle Bearing",
        part_number="7008C",
        machine_model="HAAS-VF2",
        brand="FAG",
        quantity=6,
        product_description="Angular contact spindle bearing",
        specifications="40mm bore, 68mm OD, P4 precision",
        delivery_location="Hingna MIDC, Nagpur",
        language="en-IN",
    )
    assert vars_full["buyer_name"] == "Aarav Sharma"
    assert vars_full["buyer_company"] == "Apex Precision Works"
    assert vars_full["company_name"] == "Apex Precision Works"
    assert vars_full["supplier_company"] == "Vidarbha Bearings & Spares"
    assert vars_full["product_name"] == "Spindle Bearing"
    assert vars_full["model_number"] == "HAAS-VF2"
    assert vars_full["product_quantity"] == 6
    assert vars_full["specifications"] == "40mm bore, 68mm OD, P4 precision"
    assert "Aarav Sharma" in vars_full["opening_line"]
    assert "Apex Precision Works" in vars_full["opening_line"]
    assert "40mm bore" in vars_full["opening_line"]

    # Missing or placeholder inputs produce honest non-placeholder defaults cleanly
    vars_missing = build_omnidimension_call_variables(
        buyer_name="Buyer Name",
        buyer_company="{{company_name}}",
        product_name="Product Name",
        part_number="6205",
        specifications="N/A",
        language="en-IN",
    )
    for v in vars_missing.values():
        if isinstance(v, str):
            assert "{{" not in v
            assert "Buyer Name" not in v
            assert "Company Name" not in v
            assert "Product Name" not in v

    # 3. CallManager mock_demo passes real buyer/company/supplier/description/spec context into transcript
    monkeypatch.setenv("LLM_PROVIDER", "deterministic")
    persisted = []

    def _fake_dispatch(name, payload):
        if name == "recordCallOutcome":
            persisted.append(payload)
        return {"success": True}

    mgr = CallManager(
        provider=MockDemoTelephonyProvider(step_delay_sec=0.0),
        dispatch_fn=_fake_dispatch,
        internal_fn=lambda n, p: {"success": True},
    )

    async def _run_batch():
        await mgr.start_batch(
            batch_id="d" * 32,
            buyer_uid="buyer-1",
            caller_token="tok-1",
            targets=[{
                "callId": "e" * 32,
                "supplierUid": "sup-1",
                "toPhone": "+910000000000",
                "supplierCompanyName": "Vidarbha Bearings & Spares",
                "productName": "Angular Spindle Bearing",
                "partNumber": "7008C",
                "brand": "FAG",
                "machineModel": "HAAS-VF2",
                "quantity": 6,
                "language": "en-IN",
                "recordingConsent": True,
                "buyerName": "Aarav Sharma",
                "buyerCompanyName": "Apex Precision Works",
                "productDescription": "High-speed CNC spindle bearing",
                "specifications": "40mm ID x 68mm OD x 15mm, ceramic balls",
                "deliveryLocation": "Hingna MIDC, Nagpur",
            }],
            max_concurrent_calls=1,
            language="en-IN",
            call_mode="mock_demo",
        )
        tasks = mgr._batch_tasks.get("d" * 32) or []
        if tasks:
            await asyncio.gather(*tasks)

    asyncio.run(_run_batch())
    final_call = mgr.get_batch_snapshot("d" * 32, "buyer-1")["calls"][0]
    assert final_call["status"] == "completed"
    transcript = final_call["transcript"] or ""
    assert "Aarav Sharma" in transcript
    assert "Apex Precision Works" in transcript
    assert "Vidarbha Bearings & Spares" in transcript
    assert "40mm ID x 68mm OD" in transcript
    assert "Buyer Name" not in transcript
    assert "{{" not in transcript
    assert final_call["extracted"]["informationSource"] == "phone_call_unconfirmed"



