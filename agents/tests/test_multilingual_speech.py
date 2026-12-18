"""Stage 10.2 tests for zero-cost multilingual voice foundation, language manager, and agent isolation."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

AGENTS_DIR = Path(__file__).resolve().parents[1]
TESTS_DIR = Path(__file__).resolve().parent
for p in (str(AGENTS_DIR), str(TESTS_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from test_api_security import api_env  # noqa: E402, F401  (reused fixture)

from partbridge_agents.speech import (  # noqa: E402
    DEFAULT_LANGUAGE,
    SUPPORTED_LANGUAGES,
    MultilingualLocalASRRouter,
    MultilingualLocalTTSRouter,
    OpenSourceModelNotInstalledError,
    VERIFIED_MODEL_CATALOG,
    build_language_directive,
    detect_script_language,
    extract_technical_tokens,
    list_approved_commercial_models,
    normalize_language,
)


def test_marathi_is_primary_default_and_native_scripts_match():
    assert DEFAULT_LANGUAGE == "mr-IN"
    assert SUPPORTED_LANGUAGES["mr-IN"].is_primary is True
    assert SUPPORTED_LANGUAGES["mr-IN"].native_label == "मराठी"
    assert SUPPORTED_LANGUAGES["te-IN"].native_label == "తెలుగు"
    assert SUPPORTED_LANGUAGES["en-IN"].native_label == "English"
    assert SUPPORTED_LANGUAGES["hi-IN"].native_label == "हिन्दी"

    assert normalize_language(None) == "mr-IN"
    assert normalize_language("") == "mr-IN"
    assert normalize_language("mr") == "mr-IN"
    assert normalize_language("telugu") == "te-IN"
    assert normalize_language("hindi") == "hi-IN"
    assert normalize_language("en") == "en-IN"

    with pytest.raises(ValueError, match="Unsupported language"):
        normalize_language("fr-FR")


def test_script_detection_and_technical_token_preservation():
    mr_msg = "मला HAAS-VF2 मशीनसाठी SKF 6205-2RS बेअरिंग 10 नग पाहिजे."
    te_msg = "నాకు HAAS-VF2 కోసం 7008C-2RZ-HQ1 బేరింగ్ కావాలి."
    hi_msg = "मुझे CNC मशीन के लिए 6205-2RS बेयरिंग 5 पीस चाहिए।"
    en_msg = "Need SKF 7008C-2RZ-HQ1 bearing quotation in INR."
    mixed_msg = "HAAS-VF2 साठी 6205-2RS bearing price in INR सांगा"

    assert detect_script_language(mr_msg) == "mr-IN"
    assert detect_script_language(te_msg) == "te-IN"
    assert detect_script_language(hi_msg) == "hi-IN"
    assert detect_script_language(en_msg) == "en-IN"
    assert detect_script_language(mixed_msg) == "mr-IN"

    tokens = extract_technical_tokens(mr_msg)
    assert "HAAS-VF2" in tokens
    assert "6205-2RS" in tokens

    directive = build_language_directive("mr-IN")
    assert "mr-IN" in directive and "मराठी" in directive
    assert "verbatim" in directive


def test_open_source_model_catalog_rejects_non_commercial_licenses():
    approved_ids = {m.model_id for m in list_approved_commercial_models()}
    assert "ai4bharat/indic-conformer-600m-multilingual" in approved_ids
    assert "manasdutta04/indic-conformer-600m-multilingual-onnx" in approved_ids
    assert "Systran/faster-whisper-small" in approved_ids
    assert "csukuangfj/kokoro-int8-multi-lang-v1_0" in approved_ids
    assert "google/gemma-3-4b-it (gemma3:4b via Ollama)" in approved_ids
    assert "Qwen/Qwen3-4B (qwen3:4b via Ollama)" in approved_ids

    # Non-commercial models must stay rejected so zero paid/NC surprises occur
    assert "facebook/mms-tts" not in approved_ids
    assert "coqui/XTTS-v2" not in approved_ids
    assert "Qwen/Qwen2.5-3B-Instruct" not in approved_ids

    rejected = {m.model_id: m for m in VERIFIED_MODEL_CATALOG if not m.commercial_use_allowed}
    assert "CC-BY-NC-4.0" in rejected["facebook/mms-tts"].license_name
    assert "CPML" in rejected["coqui/XTTS-v2"].license_name
    assert "Non-Commercial" in rejected["Qwen/Qwen2.5-3B-Instruct"].license_name


def test_local_asr_and_tts_routers_fail_closed_without_paid_fallback(monkeypatch):
    monkeypatch.setenv("INDIC_CONFORMER_MODEL_DIR", "")
    monkeypatch.setenv("WHISPER_MODEL_DIR", "")
    monkeypatch.setenv("INDIC_PARLER_TTS_DIR", "")
    monkeypatch.setenv("KOKORO_TTS_DIR", "")
    monkeypatch.setenv("PIPER_MR_DIR", "")
    monkeypatch.setenv("PIPER_TE_DIR", "")
    monkeypatch.setenv("PIPER_EN_DIR", "")
    monkeypatch.setenv("PIPER_EN_ONNX", "")
    monkeypatch.setenv("PIPER_TE_ONNX", "")
    monkeypatch.setenv("PIPER_HI_ONNX", "")

    asr_router = MultilingualLocalASRRouter()
    tts_router = MultilingualLocalTTSRouter()

    assert asr_router.select_provider("mr-IN").model_id == "manasdutta04/indic-conformer-600m-multilingual-onnx"
    assert asr_router.select_provider("te-IN").model_id == "manasdutta04/indic-conformer-600m-multilingual-onnx"
    assert asr_router.select_provider("hi-IN").model_id == "manasdutta04/indic-conformer-600m-multilingual-onnx"
    assert asr_router.select_provider("en-IN").model_id == "Systran/faster-whisper-small"

    for lang in ("mr-IN", "te-IN", "hi-IN", "en-IN"):
        with pytest.raises(OpenSourceModelNotInstalledError):
            asr_router.select_provider(lang).transcribe_pcm(b"\x00\x00" * 160, sample_rate_hz=16000, language=lang)
        with pytest.raises(OpenSourceModelNotInstalledError):
            tts_router.select_provider(lang).synthesize_pcm("TEST 6205-2RS", language=lang)


def test_local_ollama_mode_and_realtime_audio_bridge_contract(api_env, monkeypatch):
    from partbridge_agents.local_llm import OllamaLocalLLMProvider, _ollama_tool_schemas
    from partbridge_agents.telephony.audio_bridge import RealtimeAudioBridge
    from partbridge_agents.speech.asr_base import ASRProvider, ASRResult
    from partbridge_agents.speech.tts_base import TTSProvider, TTSResult

    buyer_schemas, _ = _ollama_tool_schemas("buyer")
    supplier_schemas, _ = _ollama_tool_schemas("supplier")
    assert {s["function"]["name"] for s in buyer_schemas} == {"search_catalogue", "list_my_quotations_and_orders"}
    assert {s["function"]["name"] for s in supplier_schemas} == {
        "list_own_inventory", "search_own_inventory",
        "list_my_quotations_and_orders", "prepare_quotation_draft",
        "list_incoming_supplier_calls",
    }

    # In ollama mode with unreachable runtime, /v1/chat must fail closed (503) and NEVER fall back to Gemini.
    monkeypatch.setenv("PARTBRIDGE_LLM_PROVIDER", "ollama")
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://127.0.0.1:19999")
    api_env.profiles["buyer-ol"] = {"uid": "buyer-ol", "role": "buyer", "status": "active", "preferredLanguage": "mr-IN"}
    res_fail = api_env.client.post(
        "/v1/chat",
        headers={"Authorization": "Bearer buyer-ol"},
        json={"message": "मला 6205-2RS बियरिंग पाहिजे"},
    )
    assert res_fail.status_code == 503
    assert "Never falls back to paid APIs" in res_fail.json()["detail"]

    # Stage 10.3 Real-time PCM Audio Bridge contract check with stubbed ASR/TTS interfaces
    class StubASR(ASRProvider):
        model_id = "stub-asr"
        license_name = "MIT"
        supported_languages = ("mr-IN",)
        def is_available(self) -> bool:
            return True
        def transcribe_pcm(self, pcm_bytes: bytes, *, sample_rate_hz: int, language: str) -> ASRResult:
            return ASRResult(text="6205-2RS बियरिंग पाहिजे", language="mr-IN", model_id=self.model_id, technical_tokens=["6205-2RS"])

    class StubTTS(TTSProvider):
        model_id = "stub-tts"
        license_name = "MIT"
        supported_languages = ("mr-IN",)
        def is_available(self, language: str) -> bool:
            return True
        def synthesize_pcm(self, text: str, *, language: str) -> TTSResult:
            # 0.1s of 22050 Hz PCM16
            return TTSResult(audio_bytes=b"\x01\x00" * 2205, sample_rate_hz=22050, encoding="pcm16", language="mr-IN", model_id=self.model_id)

    bridge = RealtimeAudioBridge(
        call_id="c" * 32,
        asr_provider=StubASR(),
        tts_provider=StubTTS(),
        reply_fn=lambda txt, lang: f"उपलब्ध: {txt}",
        language="mr-IN",
        silence_hangover_sec=0.05,
        session_id="sess_stage103_test",
    )
    # Silence-only frames without prior speech must not invoke ASR/TTS
    quiet_frame = b"\x00\x00" * 160
    assert bridge.push_telephony_frame(quiet_frame) is None
    assert bridge.flush_utterance() is None

    # Barge-in resets _ai_speaking when loud user audio arrives, then silence hangover auto-flushes
    bridge._ai_speaking = True
    loud_frame = b"\xff\x0f" * 160
    assert bridge.push_telephony_frame(loud_frame) is None
    assert bridge._ai_speaking is False
    import time as _time
    _time.sleep(0.06)
    turn = bridge.push_telephony_frame(quiet_frame)
    assert turn is not None
    assert turn.session_id == "sess_stage103_test"
    assert "6205-2RS" in turn.recognized.text
    assert len(turn.telephony_frames_8k) >= 4
    assert all(len(f) <= 320 for f in turn.telephony_frames_8k)
    assert OllamaLocalLLMProvider(base_url="http://127.0.0.1:19999").is_available() is False

    # Prompt-based JSON tool-calling fallback works when Ollama returns 400 'does not support tools'
    class _FakeResp:
        def __init__(self, code, payload, text=""):
            self.status_code = code
            self._payload = payload
            self.text = text
        def json(self):
            return self._payload

    calls = []
    def _fake_post(url, json=None, timeout=None):
        if url.endswith("/api/chat"):
            if json and "tools" in json:
                return _FakeResp(400, {}, '{"error":"registry.ollama.ai/library/gemma3:4b does not support tools"}')
            calls.append(json)
            if len(calls) == 1:
                return _FakeResp(200, {"message": {"role": "assistant", "content": '```json\n{"tool": "search_catalogue", "arguments": {"part_number": "6205-2RS"}}\n```'}})
            return _FakeResp(200, {"message": {"role": "assistant", "content": "6205-2RS कॅटलॉगमध्ये उपलब्ध आहे."}})
        return _FakeResp(200, {"models": [{"name": "gemma3:4b"}]})

    monkeypatch.setattr("partbridge_agents.local_llm.requests.get", lambda url, timeout=3.0: _FakeResp(200, {"models": [{"name": "gemma3:4b"}]}))
    monkeypatch.setattr("partbridge_agents.local_llm.requests.post", _fake_post)
    monkeypatch.setattr("partbridge_agents.tools.search_catalogue", lambda part_number="", **kw: {"count": 1, "matches": [{"partNumber": part_number}]})
    llm = OllamaLocalLLMProvider(base_url="http://127.0.0.1:11434", model="gemma3:4b")
    res_llm = llm.generate_agent_reply(role="buyer", message="6205-2RS हवे आहे", language="mr-IN")
    assert res_llm.tool_calls_executed == ["search_catalogue"]
    assert "6205-2RS" in res_llm.reply
    assert res_llm.used_paid_api is False


def test_api_speech_models_and_multilingual_chat_isolation(api_env):
    api_env.profiles["buyer-mr"] = {"uid": "buyer-mr", "role": "buyer", "status": "active", "preferredLanguage": "mr-IN"}
    api_env.profiles["sup-a"] = {"uid": "sup-a", "role": "supplier", "status": "active", "preferredLanguage": "te-IN"}
    api_env.profiles["sup-b"] = {"uid": "sup-b", "role": "supplier", "status": "active", "preferredLanguage": "hi-IN"}

    # Unauthenticated speech status check must fail closed
    unauth = api_env.client.get("/v1/speech/models")
    assert unauth.status_code == 401

    # Authenticated user receives Marathi primary default & license catalog
    res_models = api_env.client.get("/v1/speech/models", headers={"Authorization": "Bearer buyer-mr"})
    assert res_models.status_code == 200
    payload = res_models.json()
    assert payload["defaultLanguage"] == "mr-IN"
    assert payload["userPreferredLanguage"] == "mr-IN"
    assert [l["code"] for l in payload["supportedLanguages"]] == ["mr-IN", "te-IN", "en-IN", "hi-IN"]

    # Buyer chat defaults to Marathi when language omitted, and preserves technical part numbers
    buyer_chat = api_env.client.post(
        "/v1/chat",
        headers={"Authorization": "Bearer buyer-mr"},
        json={"message": "मला HAAS-VF2 साठी 6205-2RS स्पेअर पार्ट पाहिजे."},
    )
    assert buyer_chat.status_code == 200
    buyer_json = buyer_chat.json()
    assert buyer_json["language"] == "mr-IN"
    buyer_sid = buyer_json["session_id"]

    buyer_session = api_env.api._runners["buyer"].session_service.sessions[("partbridge_ai", "buyer-mr", buyer_sid)]
    assert "mr-IN" in buyer_session.messages[0]
    assert "HAAS-VF2" in buyer_session.messages[0]
    assert "6205-2RS" in buyer_session.messages[0]

    # Language switch to Hindi/Telugu works while supplier A cannot touch buyer session or supplier B session
    sup_a_chat = api_env.client.post(
        "/v1/chat",
        headers={"Authorization": "Bearer sup-a"},
        json={"message": "నా స్టాక్ చూపించండి 7008C-2RZ-HQ1", "language": "te-IN"},
    )
    assert sup_a_chat.status_code == 200
    assert sup_a_chat.json()["language"] == "te-IN"
    sup_a_sid = sup_a_chat.json()["session_id"]

    sup_b_hijack = api_env.client.post(
        "/v1/chat",
        headers={"Authorization": "Bearer sup-b"},
        json={"message": "इन्वेंटरी दिखाएं", "session_id": sup_a_sid, "language": "hi-IN"},
    )
    assert sup_b_hijack.status_code == 404

    buyer_hijack_by_sup = api_env.client.get(
        f"/v1/sessions/{buyer_sid}",
        headers={"Authorization": "Bearer sup-a"},
    )
    assert buyer_hijack_by_sup.status_code == 404


def test_stage10_2_2_hindi_anchoring_and_safe_asr_normalization(monkeypatch):
    from partbridge_agents.local_llm import OllamaLocalLLMProvider
    from partbridge_agents.speech import (
        build_asr_confirmation_prompt,
        normalize_technical_transcript,
    )
    from partbridge_agents.speech.local_asr import _build_asr_result

    # Conservative formatting normalization preserves raw phrasing and never guesses ambiguous words
    norm, tokens = normalize_technical_transcript("I need a scare of 6,205-2 RS bearing for haas-vf2 qty 10")
    assert "6205-2RS" in norm
    assert "HAAS-VF2" in norm
    assert "scare of" in norm
    assert "6205-2RS" in tokens and "HAAS-VF2" in tokens

    # Low-confidence or candidate-divergent transcripts keep raw_text and require explicit confirmation
    res_low = _build_asr_result(
        res={
            "text": "मशीनसाठी बेअरिंग पाहिजे",
            "confidence": 0.58,
            "candidate_transcripts": {
                "indic_conformer": "मशीनसाठी बेअरिंग पाहिजे",
                "faster_whisper_en": "HAAS-VF2 6205-2RS bearing",
            },
        },
        language="mr-IN",
        model_id="indic_conformer",
    )
    assert res_low.raw_text == "मशीनसाठी बेअरिंग पाहिजे"
    assert res_low.needs_confirmation is True
    assert res_low.confirmation_prompt is not None and "6205-2RS" in res_low.confirmation_prompt
    assert build_asr_confirmation_prompt("hi-IN", candidate_tokens=["6205-2RS"]).startswith("सुने गए कोड")

    # Local LLM must anchor hi-IN to Hindi in both system prompt and post-tool prompt (no Marathi-default bleed)
    captured_payloads = []

    class _Resp:
        def __init__(self, payload):
            self.status_code = 200
            self._payload = payload
            self.text = ""

        def json(self):
            return self._payload

    def _fake_post(url, json=None, timeout=None):
        if url.endswith("/api/chat"):
            import copy as _copy
            captured_payloads.append(_copy.deepcopy(json))
            if len(captured_payloads) == 1:
                return _Resp({"message": {"role": "assistant", "content": '{"tool": "search_catalogue", "arguments": {"part_number": "6205-2RS"}}'}})
            return _Resp({"message": {"role": "assistant", "content": "HAAS-VF2 के लिए 6205-2RS उपलब्ध है।"}})
        return _Resp({"models": [{"name": "gemma3:4b"}]})

    monkeypatch.setattr("partbridge_agents.local_llm.requests.get", lambda url, timeout=3.0: _Resp({"models": [{"name": "gemma3:4b"}]}))
    monkeypatch.setattr("partbridge_agents.local_llm.requests.post", _fake_post)
    monkeypatch.setattr("partbridge_agents.tools.search_catalogue", lambda **kw: {"count": 1, "matches": [{"partNumber": "6205-2RS"}]})

    from partbridge_agents import agent as _agent_mod
    monkeypatch.setattr(
        _agent_mod,
        "BUYER_INSTRUCTIONS",
        "Support Marathi (mr-IN, primary and default language), Hindi (hi-IN). Always reply in the user's selected/requested language (defaulting to Marathi when unspecified).",
        raising=False,
    )
    out = OllamaLocalLLMProvider(model="gemma3:4b").generate_agent_reply(
        role="buyer", message="मुझे 6205-2RS चाहिए", language="hi-IN"
    )
    sys_msg = captured_payloads[0]["messages"][0]["content"]
    tool_followup = captured_payloads[1]["messages"][-1]["content"]
    assert "primary and default language" not in sys_msg
    assert "defaulting to Marathi when unspecified" not in sys_msg
    assert "केवल शुद्ध हिन्दी" in tool_followup
    assert "उपलब्ध है" in out.reply


def test_local_browser_speech_asr_and_tts_endpoints(api_env, monkeypatch):
    import base64
    from partbridge_agents.speech.asr_base import ASRResult
    from partbridge_agents.speech.tts_base import TTSResult

    api_env.profiles["buyer-v"] = {"uid": "buyer-v", "role": "buyer", "status": "active", "preferredLanguage": "mr-IN"}

    # Unauthenticated calls fail closed
    assert api_env.client.post("/v1/speech/asr", json={"audio_b64": "AAAA"}).status_code == 401
    assert api_env.client.post("/v1/speech/tts", json={"text": "नमस्कार"}).status_code == 401

    class _StubLocalASR:
        model_id = "stub-ic"
        def transcribe_pcm(self, pcm_bytes, *, sample_rate_hz, language, context_hints=None):
            assert sample_rate_hz == 16000
            return ASRResult(
                text="HAAS-VF2 6205-2RS बेअरिंग",
                raw_text="HAAS-VF2 6205-2RS बेअरिंग",
                language=language,
                model_id=self.model_id,
                technical_tokens=["HAAS-VF2", "6205-2RS"],
                confidence=0.92,
                needs_confirmation=False,
            )

    class _StubLocalTTS:
        model_id = "stub-piper"
        def synthesize_pcm(self, text, *, language):
            return TTSResult(
                audio_bytes=b"\x01\x00" * 400,
                sample_rate_hz=22050,
                encoding="pcm16",
                language=language,
                model_id=self.model_id,
            )

    monkeypatch.setattr("partbridge_agents.api.MultilingualLocalASRRouter.select_provider", lambda self, lang: _StubLocalASR())
    monkeypatch.setattr("partbridge_agents.api.MultilingualLocalTTSRouter.select_provider", lambda self, lang: _StubLocalTTS())

    pcm_b64 = base64.b64encode(b"\x02\x00" * 320).decode("ascii")
    asr_res = api_env.client.post(
        "/v1/speech/asr",
        headers={"Authorization": "Bearer buyer-v"},
        json={"audio_b64": pcm_b64, "sample_rate_hz": 16000, "language": "mr-IN"},
    )
    assert asr_res.status_code == 200
    asr_data = asr_res.json()
    assert asr_data["is_local"] is True
    assert "6205-2RS" in asr_data["text"]

    tts_res = api_env.client.post(
        "/v1/speech/tts",
        headers={"Authorization": "Bearer buyer-v"},
        json={"text": "**6205-2RS** उपलब्ध आहे.", "language": "mr-IN"},
    )
    assert tts_res.status_code == 200
    tts_data = tts_res.json()
    assert tts_data["mime_type"] == "audio/wav"
    assert base64.b64decode(tts_data["audio_b64"]).startswith(b"RIFF")

    # Unsupported language fails cleanly (422) without paid fallback
    bad_tts = api_env.client.post(
        "/v1/speech/tts",
        headers={"Authorization": "Bearer buyer-v"},
        json={"text": "Bonjour", "language": "fr-FR"},
    )
    assert bad_tts.status_code == 422


def test_ollama_chat_persists_valid_adk_events_to_firestore_session_service(api_env, monkeypatch):
    from types import SimpleNamespace
    import partbridge_agents.sessions as sessions_mod
    from partbridge_agents.local_llm import LocalLLMResult

    class _TestAdkEvent:
        def __init__(self, *, id="", invocation_id="", author="user", content=None, timestamp=0.0, partial=False, actions=None):
            self.id = id
            self.invocation_id = invocation_id
            self.author = author
            self.content = content
            self.timestamp = timestamp
            self.partial = partial
            self.actions = actions

        def model_dump(self, **kwargs):
            parts = [{"text": getattr(p, "text", "")} for p in (getattr(self.content, "parts", None) or [])]
            return {
                "id": self.id,
                "invocation_id": self.invocation_id,
                "author": self.author,
                "content": {"role": getattr(self.content, "role", "user"), "parts": parts},
                "timestamp": self.timestamp,
            }

        @classmethod
        def model_validate(cls, item):
            c = item.get("content") or {}
            parts = [SimpleNamespace(text=p.get("text", "")) for p in (c.get("parts") or [])]
            return cls(
                id=item.get("id", ""),
                invocation_id=item.get("invocation_id", ""),
                author=item.get("author", "user"),
                content=SimpleNamespace(role=c.get("role", "user"), parts=parts),
                timestamp=float(item.get("timestamp") or 0.0),
            )

    class _TestAdkSession:
        def __init__(self, *, id, app_name, user_id, state=None, events=None, last_update_time=0.0):
            self.id = id
            self.app_name = app_name
            self.user_id = user_id
            self.state = state or {}
            self.events = events or []
            self.last_update_time = last_update_time

    async def _base_append_event(self, *, session, event):
        session.events.append(event)
        return event

    monkeypatch.setattr(api_env.api, "Event", _TestAdkEvent)
    monkeypatch.setattr(sessions_mod, "Event", _TestAdkEvent)
    monkeypatch.setattr(sessions_mod, "Session", _TestAdkSession)
    monkeypatch.setattr(sessions_mod.BaseSessionService, "append_event", _base_append_event, raising=False)

    api_env.profiles["buyer-ol"] = {
        "uid": "buyer-ol",
        "role": "buyer",
        "status": "active",
        "preferredLanguage": "mr-IN",
    }

    stored_sessions: dict[str, dict] = {}
    stored_events: dict[str, list[dict]] = {}

    def _fake_fn(name, payload):
        if name == "createConversationSession":
            sid = "s" * 24
            stored_sessions[sid] = {
                "sessionId": sid,
                "appName": payload.get("appName", "partbridge_ai"),
                "state": payload.get("state") or {"role": "buyer"},
                "lastUpdateTime": 1.0,
            }
            stored_events[sid] = []
            return {"success": True, "session": stored_sessions[sid]}
        if name == "appendConversationEvent":
            sid = payload["sessionId"]
            assert isinstance(payload.get("event"), dict)
            assert "eventId" not in payload
            assert "id" in payload["event"] and "content" in payload["event"]
            stored_events[sid].append(payload["event"])
            stored_sessions[sid]["lastUpdateTime"] = float(payload.get("lastUpdateTime") or 2.0)
            return {"success": True}
        if name == "getConversationSession":
            sid = payload["sessionId"]
            if sid not in stored_sessions:
                return {"success": False}
            return {"success": True, "session": stored_sessions[sid], "events": stored_events[sid]}
        return {"success": True}

    fs_service = sessions_mod.FirestoreSessionService(call_fn=_fake_fn)
    orig_runner = api_env.api._runners["buyer"]

    class _ProxyRunner:
        def __init__(self, inner, service):
            self._inner = inner
            self.session_service = service

    monkeypatch.setitem(api_env.api._runners, "buyer", _ProxyRunner(orig_runner, fs_service))
    monkeypatch.setenv("PARTBRIDGE_LLM_PROVIDER", "ollama")
    monkeypatch.setattr(
        "partbridge_agents.api.OllamaLocalLLMProvider.generate_agent_reply",
        lambda self, **kw: LocalLLMResult(
            reply="6205-2RS उपलब्ध आहे.",
            model="gemma3:4b",
            device_used="local",
            latency_ms=12.5,
            tool_calls_executed=[],
        ),
    )

    chat_res = api_env.client.post(
        "/v1/chat",
        headers={"Authorization": "Bearer buyer-ol"},
        json={"message": "मला 6205-2RS पाहिजे", "language": "mr-IN"},
    )
    assert chat_res.status_code == 200
    sid = chat_res.json()["session_id"]

    hist_res = api_env.client.get(
        f"/v1/sessions/{sid}",
        headers={"Authorization": "Bearer buyer-ol"},
    )
    assert hist_res.status_code == 200
    msgs = hist_res.json()["messages"]
    assert len(msgs) == 2
    assert msgs[0]["role"] == "user" and "6205-2RS" in msgs[0]["text"]
    assert msgs[1]["role"] == "assistant" and "6205-2RS" in msgs[1]["text"]


def test_ollama_health_check_and_optional_qwen_fallback(api_env, monkeypatch):
    from partbridge_agents.local_llm import (
        LOCAL_DEFAULT_LLM_MODEL,
        LOCAL_FALLBACK_LLM_MODEL,
        LocalLLMUnavailableError,
        OllamaLocalLLMProvider,
    )

    assert LOCAL_DEFAULT_LLM_MODEL == "gemma3:4b"
    assert LOCAL_FALLBACK_LLM_MODEL == "qwen2.5:1.5b"

    class _FakeResp:
        def __init__(self, code, payload, text=""):
            self.status_code = code
            self._payload = payload
            self.text = text

        def json(self):
            return self._payload

    # 1. Degraded health when only qwen2.5:1.5b is installed -> fallback works cleanly
    monkeypatch.setattr(
        "partbridge_agents.local_llm.requests.get",
        lambda url, timeout=1.5: _FakeResp(200, {"models": [{"name": "qwen2.5:1.5b"}]}),
    )
    used_models = []

    def _fake_chat(url, json=None, timeout=None):
        used_models.append(json.get("model"))
        return _FakeResp(200, {"message": {"role": "assistant", "content": "6205-2RS साठी कृपया कॅटलॉग तपासा."}})

    monkeypatch.setattr("partbridge_agents.local_llm.requests.post", _fake_chat)
    prov = OllamaLocalLLMProvider(base_url="http://127.0.0.1:11434")
    h = prov.check_health()
    assert h["reachable"] is True
    assert h["status"] == "degraded"
    assert h["default_model"] == "gemma3:4b"
    assert h["default_model_available"] is False
    assert h["fallback_model"] == "qwen2.5:1.5b"
    assert h["fallback_model_available"] is True

    res = prov.generate_agent_reply(role="buyer", message="नमस्कार", language="mr-IN")
    assert res.model == "qwen2.5:1.5b"
    assert res.used_paid_api is False
    assert used_models == ["qwen2.5:1.5b"]

    # 2. Both gemma3:4b + qwen2.5:1.5b installed -> /health reports status=ok, ollama.status=ok
    monkeypatch.setattr(
        "partbridge_agents.local_llm.requests.get",
        lambda url, timeout=1.5: _FakeResp(200, {"models": [{"name": "gemma3:4b"}, {"name": "qwen2.5:1.5b"}]}),
    )
    monkeypatch.setenv("PARTBRIDGE_LLM_PROVIDER", "ollama")
    health_resp = api_env.client.get("/health")
    assert health_resp.status_code == 200
    hd = health_resp.json()
    assert hd["status"] == "ok"
    assert hd["llm_provider"] == "ollama"
    assert hd["ollama"]["reachable"] is True
    assert hd["ollama"]["status"] == "ok"
    assert hd["ollama"]["default_model"] == "gemma3:4b"
    assert hd["ollama"]["fallback_model"] == "qwen2.5:1.5b"

    # 3. Unreachable Ollama -> health reports unavailable and generate_agent_reply raises LocalLLMUnavailableError
    def _raise_conn(*a, **kw):
        import requests as _req
        raise _req.ConnectionError("refused")

    monkeypatch.setattr("partbridge_agents.local_llm.requests.get", _raise_conn)
    h_down = prov.check_health()
    assert h_down["reachable"] is False
    assert h_down["status"] == "unavailable"
    with pytest.raises(LocalLLMUnavailableError):
        prov.generate_agent_reply(role="supplier", message="स्टॉक दाखवा", language="mr-IN")


def test_spoken_part_code_normalization_and_asr_confirmation():
    from partbridge_agents.speech import normalize_spoken_part_codes, normalize_technical_transcript
    from partbridge_agents.speech.local_asr import _build_asr_result

    norm1, codes1, c1 = normalize_spoken_part_codes("Need R two five zero six quantity five")
    assert norm1 == "Need R2506 quantity 5"
    assert codes1 == ["R2506"]
    assert c1 is False

    norm2, codes2, _ = normalize_spoken_part_codes("Need SKF six two zero five for HAAS V F two")
    assert norm2 == "Need SKF 6205 for HAAS VF2"
    assert "6205" in codes2 and "VF2" in codes2

    norm3, codes3, c3 = normalize_spoken_part_codes("Part O two five zero six")
    assert norm3 == "Part O2506"
    assert codes3 == ["O2506"]
    assert c3 is True

    # raw_text preserved and confirmation flagged on O vs 0 ambiguity
    asr_res = _build_asr_result(
        res={"text": "Part O two five zero six", "confidence": 0.95},
        language="en-IN",
        model_id="faster_whisper",
    )
    assert asr_res.raw_text == "Part O two five zero six"
    assert asr_res.text == "Part O2506"
    assert asr_res.needs_confirmation is True

    tx, tokens = normalize_technical_transcript("Need R two five zero six and haas-vf2")
    assert "R2506" in tx and "HAAS-VF2" in tx
    assert "R2506" in tokens and "HAAS-VF2" in tokens

