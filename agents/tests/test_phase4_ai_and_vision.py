"""Phase 4 regression tests: Ollama vision, graceful 503 fallback, Storage emulator sync, and Supplier tool isolation."""
from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
import requests
from fastapi.testclient import TestClient

AGENTS_DIR = Path(__file__).resolve().parents[1]
if str(AGENTS_DIR) not in sys.path:
    sys.path.insert(0, str(AGENTS_DIR))


def test_ollama_local_vision_analysis_and_unavailable_503(monkeypatch):
    monkeypatch.setenv("PARTBRIDGE_SKIP_DOTENV", "1")
    monkeypatch.setenv("PARTBRIDGE_LLM_PROVIDER", "ollama")
    monkeypatch.setenv("FIREBASE_STORAGE_EMULATOR_HOST", "127.0.0.1:9199")
    monkeypatch.setenv("FIREBASE_PROJECT_ID", "partbridge-ai")

    import partbridge_agents.api as api_mod
    from partbridge_agents.local_llm import LocalLLMUnavailableError, OllamaLocalLLMProvider

    monkeypatch.setattr(
        api_mod.firebase_auth,
        "verify_id_token",
        lambda token, check_revoked=False: {"uid": token, "email": f"{token}@example.com", "email_verified": True},
    )
    monkeypatch.setattr(
        api_mod,
        "_call",
        lambda name, payload: (
            {"success": True, "profile": {"uid": "buyer-v", "role": "buyer", "status": "active", "preferredLanguage": "en-IN"}}
            if name == "getMyAccountProfile"
            else {
                "success": True,
                "downloadUrl": "http://127.0.0.1:9199/v0/b/partbridge-ai.firebasestorage.app/o/test.png?alt=media&token=t1",
                "contentType": "image/png",
                "sizeBytes": 24,
                "expiresInSeconds": 300,
            }
        ),
    )

    class _FakeImgResp:
        status_code = 200
        headers = {"Content-Type": "image/png", "Content-Length": "24"}

        def iter_content(self, chunk_size):
            yield b"\x89PNG\r\n\x1a\n" + b"\x00" * 16

        def close(self):
            pass

    monkeypatch.setattr(requests, "get", lambda *a, **k: _FakeImgResp())

    # 1. Success path with local Ollama multimodal JSON extraction preserving exact part/model codes
    monkeypatch.setattr(
        OllamaLocalLLMProvider,
        "analyze_image_bytes",
        lambda self, *, image_bytes, prompt: json.dumps({
            "visible_markings": ["SKF", "6205-2RS"],
            "possible_part_number": "6205-2RS",
            "possible_brand": "SKF",
            "part_category": "Ball Bearing",
            "physical_characteristics": "Sealed deep groove bearing",
            "possible_machine_models": ["HAAS-VF2"],
            "search_keywords": ["SKF", "6205-2RS"],
            "confidence": "high",
            "is_uncertain": False,
            "needs_buyer_confirmation": ["Confirm bore size"],
            "advisory_note": "Verify before ordering.",
        }),
    )
    client = TestClient(api_mod.app)
    res_ok = client.post(
        "/v1/analyze-image",
        headers={"Authorization": "Bearer buyer-v"},
        json={"enquiry_id": "a" * 32, "context": "HAAS-VF2"},
    )
    assert res_ok.status_code == 200, res_ok.text
    body = res_ok.json()
    assert body["information_source"] == "ollama_local_image_analysis"
    assert body["extracted"]["possible_part_number"] == "6205-2RS"
    assert "HAAS-VF2" in body["extracted"]["possible_machine_models"]

    # 2. Ollama vision unavailable -> clean 503 (never 500, never fake output)
    def _unavail(*a, **kw):
        raise LocalLLMUnavailableError("Ollama offline")

    monkeypatch.setattr(OllamaLocalLLMProvider, "analyze_image_bytes", _unavail)
    res_down = client.post(
        "/v1/analyze-image",
        headers={"Authorization": "Bearer buyer-v"},
        json={"enquiry_id": "a" * 32},
    )
    assert res_down.status_code == 503
    assert "unavailable" in res_down.json()["detail"].lower()


def test_ollama_chat_unavailable_503_and_supplier_tool_isolation(monkeypatch):
    monkeypatch.setenv("PARTBRIDGE_SKIP_DOTENV", "1")
    monkeypatch.setenv("PARTBRIDGE_LLM_PROVIDER", "ollama")

    import partbridge_agents.api as api_mod
    from partbridge_agents.local_llm import LocalLLMUnavailableError, OllamaLocalLLMProvider, _ollama_tool_schemas

    # Supplier schema includes private + incoming call tools and excludes buyer catalogue search
    sup_schemas, sup_fns = _ollama_tool_schemas("supplier")
    sup_names = {s["function"]["name"] for s in sup_schemas}
    assert "list_incoming_supplier_calls" in sup_names
    assert "search_own_inventory" in sup_names
    assert "search_catalogue" not in sup_names
    assert "list_incoming_supplier_calls" in sup_fns

    monkeypatch.setattr(
        api_mod.firebase_auth,
        "verify_id_token",
        lambda token, check_revoked=False: {"uid": token, "email": f"{token}@example.com", "email_verified": True},
    )
    monkeypatch.setattr(
        api_mod,
        "_call",
        lambda name, payload: (
            {"success": True, "profile": {"uid": "buyer-1", "role": "buyer", "status": "active", "preferredLanguage": "en-IN"}}
            if name == "getMyAccountProfile"
            else {"success": True, "session": {"sessionId": "s" * 24, "appName": "partbridge_ai", "state": {"role": "buyer"}, "lastUpdateTime": 1.0}}
        ),
    )
    monkeypatch.setattr(
        api_mod._runners["buyer"].session_service,
        "create_session",
        lambda **kw: _async_val(SimpleNamespace(id="s" * 24, app_name="partbridge_ai", user_id="buyer-1", state={"role": "buyer"}, events=[], last_update_time=1.0)),
    )
    monkeypatch.setattr(
        OllamaLocalLLMProvider,
        "generate_agent_reply",
        lambda *a, **kw: (_ for _ in ()).throw(LocalLLMUnavailableError("Ollama stopped")),
    )

    client = TestClient(api_mod.app)
    res = client.post(
        "/v1/chat",
        headers={"Authorization": "Bearer buyer-1"},
        json={"message": "Need SKF 6205-2RS for HAAS-VF2", "language": "en-IN"},
    )
    assert res.status_code == 503
    assert "unavailable" in res.json()["detail"].lower()


def test_supplier_inventory_tools_inject_unknown_warranty_when_missing(monkeypatch):
    from partbridge_agents import tools

    token = tools.set_request_token("sup-token")
    try:
        monkeypatch.setattr(
            tools,
            "_call",
            lambda name, payload: {
                "success": True,
                "records": [
                    {
                        "id": "inv-1",
                        "partNumber": "6205-2RS",
                        "grade": "oem",
                        "quantity": 15,
                        "unitPrice": 480,
                        "status": "active",
                    }
                ],
            },
        )
        searched = tools.search_own_inventory(part_number="6205-2RS")
        assert searched["records"][0]["grade"] == "oem"
        assert searched["records"][0]["warranty"] == "unknown"
        assert searched["records"][0]["moq"] == "unknown"

        listed = tools.list_own_inventory()
        assert listed["records"][0]["grade"] == "oem"
        assert listed["records"][0]["warranty"] == "unknown"
    finally:
        tools.reset_request_token(token)


def test_firebase_service_account_json_loader(monkeypatch):
    import firebase_admin.credentials as fb_creds
    import partbridge_agents.api as api_mod

    monkeypatch.setenv("FIREBASE_SERVICE_ACCOUNT_JSON", "not-json")
    with pytest.raises(RuntimeError, match="FIREBASE_SERVICE_ACCOUNT_JSON"):
        api_mod._load_firebase_credential()

    captured = {}

    def _fake_cert(payload):
        captured["payload"] = payload
        return "cert-ok"

    monkeypatch.setenv("FIREBASE_SERVICE_ACCOUNT_JSON", json.dumps({"type": "service_account", "project_id": "partbridge-ai"}))
    monkeypatch.setattr(fb_creds, "Certificate", _fake_cert)
    assert api_mod._load_firebase_credential() == "cert-ok"
    assert captured["payload"]["project_id"] == "partbridge-ai"


async def _async_val(v):
    return v
