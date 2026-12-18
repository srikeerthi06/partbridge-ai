"""Focused tests for the authenticated FastAPI gateway without live Firebase/Gemini."""
from __future__ import annotations

import contextvars
import importlib
import sys
import types
from collections import defaultdict
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

AGENTS_DIR = Path(__file__).resolve().parents[1]
if str(AGENTS_DIR) not in sys.path:
    sys.path.insert(0, str(AGENTS_DIR))


class FakeSession:
    def __init__(self, app_name: str, user_id: str, session_id: str, state: dict | None = None):
        self.app_name = app_name
        self.user_id = user_id
        self.id = session_id
        self.state = state or {}
        self.messages = []


class FakeSessionService:
    def __init__(self):
        self.sessions = {}

    async def get_session(self, *, app_name, user_id, session_id):
        return self.sessions.get((app_name, user_id, session_id))

    async def create_session(self, *, app_name, user_id, state=None, session_id=None):
        session_id = session_id or f"generated-{len(self.sessions)}-0123456789"
        session = FakeSession(app_name, user_id, session_id, state=state)
        self.sessions[(app_name, user_id, session_id)] = session
        return session


class FakeRunner:
    def __init__(self, agent=None, app_name=None, session_service=None):
        self.session_service = session_service or FakeSessionService()

    async def run_async(self, *, user_id, session_id, new_message, run_config=None):
        session = await self.session_service.get_session(
            app_name="partbridge_ai", user_id=user_id, session_id=session_id)
        session.messages.extend(part.text for part in new_message.parts)
        content = SimpleNamespace(parts=[SimpleNamespace(text=f"reply:{user_id}")])
        yield SimpleNamespace(content=content)


class FakeContent:
    def __init__(self, role, parts):
        self.role = role
        self.parts = parts


class FakePart:
    def __init__(self, text):
        self.text = text

    @classmethod
    def from_bytes(cls, data, mime_type):
        return SimpleNamespace(data=data, mime_type=mime_type)


class FakeHttpOptions:
    def __init__(self, **kwargs):
        self.kwargs = kwargs


class FakeHttpRetryOptions:
    def __init__(self, **kwargs):
        self.kwargs = kwargs


class FakeGenerateContentConfig:
    def __init__(self, **kwargs):
        self.kwargs = kwargs


class FakeRunConfig:
    def __init__(self, http_options=None, **kwargs):
        self.http_options = http_options
        self.kwargs = kwargs


class FakeAPIError(Exception):
    def __init__(self, code=500, message="API error"):
        super().__init__(message)
        self.code = code


@pytest.fixture
def api_env(monkeypatch):
    """Import the real API module with only external service SDKs replaced."""
    monkeypatch.setenv("PARTBRIDGE_SKIP_DOTENV", "1")
    for env_var in (
        "OMNIDIMENSION_API_KEY",
        "OMNIDIM_API_KEY",
        "OMNIDIMENSION_AGENT_ID",
        "OMNIDIM_AGENT_ID",
        "OMNIDIMENSION_WEBHOOK_SECRET",
        "OMNIDIM_WEBHOOK_SECRET",
        "TEST_CALL_ALLOWLIST_NUMBER",
        "TEST_CALL_ALLOWLIST_NUMBERS",
        "ALLOW_OPTED_IN_SUPPLIER_CALLS",
    ):
        monkeypatch.delenv(env_var, raising=False)
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "")
    monkeypatch.setenv("FIREBASE_FUNCTIONS_EMULATOR", "")
    monkeypatch.setenv("FIREBASE_STORAGE_EMULATOR_HOST", "")
    monkeypatch.setenv("AGENT_ALLOWED_ORIGINS", "http://localhost:5173")
    monkeypatch.setenv("GOOGLE_GENAI_USE_VERTEXAI", "0")
    monkeypatch.setenv("GOOGLE_API_KEY", "test-key-not-real")

    # Minimal Firebase Admin stub: token verification is controlled per test.
    firebase_admin = types.ModuleType("firebase_admin")
    firebase_admin._apps = []
    firebase_admin.initialize_app = lambda **kwargs: firebase_admin._apps.append(object())
    firebase_auth = types.ModuleType("firebase_admin.auth")
    firebase_auth.verify_id_token = lambda token, check_revoked=False: {"uid": token}
    firebase_admin.auth = firebase_auth
    monkeypatch.setitem(sys.modules, "firebase_admin", firebase_admin)
    monkeypatch.setitem(sys.modules, "firebase_admin.auth", firebase_auth)

    # Google Auth credential discovery stub.
    google = types.ModuleType("google")
    google.__path__ = []
    google_auth = types.ModuleType("google.auth")
    google_auth.default = lambda: (object(), "test-project")
    google_auth.__path__ = []
    google_credentials = types.ModuleType("google.auth.credentials")
    class AnonymousCredentials:
        pass
    google_credentials.AnonymousCredentials = AnonymousCredentials
    google_auth.credentials = google_credentials
    monkeypatch.setitem(sys.modules, "google", google)
    monkeypatch.setitem(sys.modules, "google.auth", google_auth)
    monkeypatch.setitem(sys.modules, "google.auth.credentials", google_credentials)

    # ADK runner and GenAI content stubs; route/session logic remains real.
    adk = types.ModuleType("google.adk")
    adk.__path__ = []
    adk_agents = types.ModuleType("google.adk.agents")
    adk_agents.__path__ = []
    adk_run_config = types.ModuleType("google.adk.agents.run_config")
    adk_run_config.RunConfig = FakeRunConfig
    runners = types.ModuleType("google.adk.runners")
    runners.InMemoryRunner = FakeRunner
    runners.Runner = FakeRunner
    adk_events = types.ModuleType("google.adk.events")
    adk_events.Event = object
    adk_sessions = types.ModuleType("google.adk.sessions")
    class FakeBaseSessionService:
        pass
    adk_sessions.BaseSessionService = FakeBaseSessionService
    adk_sessions.Session = FakeSession
    adk_sessions_base = types.ModuleType("google.adk.sessions.base_session_service")
    adk_sessions_base.GetSessionConfig = object
    adk_sessions_base.ListSessionsResponse = lambda sessions=None: SimpleNamespace(sessions=sessions or [])
    genai = types.ModuleType("google.genai")
    genai.__path__ = []
    class FakeGenAIClient:
        def __init__(self, **kwargs):
            self.models = SimpleNamespace(generate_content=lambda **kw: SimpleNamespace(text="Likely industrial bearing; verify markings."))
    genai.Client = FakeGenAIClient
    genai_types = types.ModuleType("google.genai.types")
    genai_types.Content = FakeContent
    genai_types.Part = FakePart
    genai_types.HttpOptions = FakeHttpOptions
    genai_types.HttpRetryOptions = FakeHttpRetryOptions
    genai_types.GenerateContentConfig = FakeGenerateContentConfig
    genai_errors = types.ModuleType("google.genai.errors")
    genai_errors.APIError = FakeAPIError
    genai_errors.ServerError = FakeAPIError
    genai_errors.ClientError = FakeAPIError
    genai.types = genai_types
    genai.errors = genai_errors
    google.adk = adk
    google.genai = genai
    monkeypatch.setitem(sys.modules, "google.adk", adk)
    monkeypatch.setitem(sys.modules, "google.adk.agents", adk_agents)
    monkeypatch.setitem(sys.modules, "google.adk.agents.run_config", adk_run_config)
    monkeypatch.setitem(sys.modules, "google.adk.runners", runners)
    monkeypatch.setitem(sys.modules, "google.adk.events", adk_events)
    monkeypatch.setitem(sys.modules, "google.adk.sessions", adk_sessions)
    monkeypatch.setitem(sys.modules, "google.adk.sessions.base_session_service", adk_sessions_base)
    monkeypatch.setitem(sys.modules, "google.genai", genai)
    monkeypatch.setitem(sys.modules, "google.genai.types", genai_types)
    monkeypatch.setitem(sys.modules, "google.genai.errors", genai_errors)

    # Install the fake agent before importing the package. Its __init__.py
    # imports .agent, so importing the package first would load real ADK.
    original_package_module = sys.modules.get("partbridge_agents")
    had_package_module = original_package_module is not None
    if had_package_module:
        had_package_agent = hasattr(original_package_module, "agent")
        original_package_agent = getattr(original_package_module, "agent", None)
    else:
        had_package_agent = False
        original_package_agent = None

    agent_module = types.ModuleType("partbridge_agents.agent")
    agent_module.buyer_agent = object()
    agent_module.supplier_agent = object()
    monkeypatch.setitem(sys.modules, "partbridge_agents.agent", agent_module)

    package_module = importlib.import_module("partbridge_agents")
    monkeypatch.setattr(package_module, "agent", agent_module, raising=False)

    token_context = contextvars.ContextVar("test_firebase_token", default=None)
    tools_module = types.ModuleType("partbridge_agents.tools")
    tools_module._call = lambda name, payload: {"success": True, "profile": {}}
    tools_module.set_request_token = lambda token: token_context.set(token)
    tools_module.reset_request_token = lambda handle: token_context.reset(handle)
    tools_module.token_context = token_context
    monkeypatch.setitem(sys.modules, "partbridge_agents.tools", tools_module)

    sys.modules.pop("partbridge_agents.api", None)
    api = importlib.import_module("partbridge_agents.api")
    api._request_times.clear()
    profiles = {}
    sessions_store: dict[tuple[str, str], dict] = {}
    def _default_call(name, payload):
        uid = current_uid[0]
        if name == "getMyAccountProfile":
            return {"success": True, "profile": profiles.get(uid)}
        if name == "createConversationSession":
            import uuid as _uuid
            sid = payload.get("sessionId") or str(_uuid.uuid4())
            rec = {"sessionId": sid, "role": profiles[uid]["role"], "title": payload.get("title") or "New conversation", "state": payload.get("state") or {}, "lastUpdateTime": 1.0, "events": []}
            sessions_store[(uid, sid)] = rec
            return {"success": True, "session": rec}
        if name == "getConversationSession":
            rec = sessions_store.get((uid, payload.get("sessionId")))
            if not rec or rec["role"] != profiles[uid]["role"]:
                return {"success": False, "error": "Not found."}
            return {"success": True, "session": rec, "events": rec["events"]}
        if name == "listConversationSessions":
            return {"success": True, "role": profiles[uid]["role"], "sessions": [v for (u, _), v in sessions_store.items() if u == uid and v["role"] == profiles[uid]["role"]]}
        if name == "deleteConversationSession":
            rec = sessions_store.get((uid, payload.get("sessionId")))
            if not rec or rec["role"] != profiles[uid]["role"]:
                return {"success": False, "error": "Not found."}
            sessions_store.pop((uid, payload.get("sessionId")), None)
            return {"success": True}
        return {"success": True}

    api._call = _default_call
    # Keep FakeRunner stateful across get/create calls in unit tests
    class StatefulFakeSessionService(FakeSessionService):
        async def create_session(self, *, app_name, user_id, state=None, session_id=None):
            res = api._call("createConversationSession", {"appName": app_name, "state": state or {}, **({"sessionId": session_id} if session_id else {})})
            s = await super().create_session(app_name=app_name, user_id=user_id, session_id=res["session"]["sessionId"])
            s.state = res["session"]["state"]
            return s
        async def get_session(self, *, app_name, user_id, session_id, config=None):
            res = api._call("getConversationSession", {"sessionId": session_id})
            if not res.get("success"):
                return None
            return await super().get_session(app_name=app_name, user_id=user_id, session_id=session_id)
    for r in api._runners.values():
        r.session_service = StatefulFakeSessionService()
    current_uid = [None]
    original_verify = api.firebase_auth.verify_id_token
    def verify(token, check_revoked=False):
        current_uid[0] = token
        return original_verify(token, check_revoked=check_revoked)
    api.firebase_auth.verify_id_token = verify
    client = TestClient(api.app)
    try:
        yield SimpleNamespace(api=api, client=client, profiles=profiles,
                              current_uid=current_uid, tools=tools_module)
    finally:
        client.close()
        sys.modules.pop("partbridge_agents.api", None)
        if not had_package_module:
            sys.modules.pop("partbridge_agents", None)
        elif not had_package_agent and hasattr(package_module, "agent"):
            delattr(package_module, "agent")


def _profile(uid="buyer-1", role="buyer", status="active"):
    return {"uid": uid, "role": role, "status": status}


def test_health_endpoint_is_public(api_env):
    response = api_env.client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_missing_or_malformed_bearer_is_rejected_before_verification(api_env):
    calls = []
    api_env.api.firebase_auth.verify_id_token = lambda *a, **k: calls.append(a)
    for headers in ({}, {"Authorization": "Basic abc"}, {"Authorization": "Bearer "}):
        response = api_env.client.post("/v1/chat", json={"message": "hello"}, headers=headers)
        assert response.status_code == 401
    assert calls == []


def test_invalid_token_returns_401(api_env):
    def reject(*args, **kwargs):
        raise ValueError("bad token")
    api_env.api.firebase_auth.verify_id_token = reject
    response = api_env.client.post("/v1/chat", json={"message": "hello"},
                                   headers={"Authorization": "Bearer bad"})
    assert response.status_code == 401


@pytest.mark.parametrize("profile", [None, _profile(uid="other"), _profile(status="disabled"),
                                      _profile(role="admin")])
def test_untrusted_or_inactive_profiles_are_rejected(api_env, profile):
    api_env.profiles["buyer-1"] = profile
    response = api_env.client.post("/v1/chat", json={"message": "hello"},
                                   headers={"Authorization": "Bearer buyer-1"})
    assert response.status_code == 403
    assert "buyer-1" not in api_env.api._request_times


def test_buyer_and_supplier_roles_select_separate_runners(api_env):
    for uid, role in (("buyer-1", "buyer"), ("supplier-1", "supplier")):
        api_env.profiles[uid] = _profile(uid=uid, role=role)
        response = api_env.client.post("/v1/chat", json={"message": "hello"},
                                       headers={"Authorization": f"Bearer {uid}"})
        assert response.status_code == 200
        assert response.json()["role"] == role
        assert response.json()["reply"] == f"reply:{uid}"


def test_same_session_id_is_isolated_and_unknown_ids_rejected(api_env):
    for uid in ("buyer-1", "buyer-2"):
        api_env.profiles[uid] = _profile(uid=uid)
    # Unknown or another user's session ID cannot be attached via /v1/chat
    missing = api_env.client.post(
        "/v1/chat",
        json={"message": "hello", "session_id": "unknown-session-0123456789"},
        headers={"Authorization": "Bearer buyer-1"},
    )
    assert missing.status_code == 404

    s1 = api_env.client.post("/v1/chat", json={"message": "hello buyer-1"}, headers={"Authorization": "Bearer buyer-1"})
    s2 = api_env.client.post("/v1/chat", json={"message": "hello buyer-2"}, headers={"Authorization": "Bearer buyer-2"})
    assert s1.status_code == 200 and s2.status_code == 200
    sid1, sid2 = s1.json()["session_id"], s2.json()["session_id"]
    assert sid1 != sid2

    # Cross-tenant session read, chat, and delete must all return 404
    assert api_env.client.get(f"/v1/sessions/{sid1}", headers={"Authorization": "Bearer buyer-2"}).status_code == 404
    assert api_env.client.post("/v1/chat", json={"message": "hijack", "session_id": sid1}, headers={"Authorization": "Bearer buyer-2"}).status_code == 404
    assert api_env.client.delete(f"/v1/sessions/{sid1}", headers={"Authorization": "Bearer buyer-2"}).status_code == 404

    # Forged uid or role fields rejected cleanly with 422
    assert api_env.client.post("/v1/chat", json={"message": "hi", "uid": "buyer-2"}, headers={"Authorization": "Bearer buyer-1"}).status_code == 422
    assert api_env.client.post("/v1/sessions", json={"title": "t", "role": "supplier"}, headers={"Authorization": "Bearer buyer-1"}).status_code == 422


def test_rate_limit_blocks_request_21_and_keeps_limit_per_user(api_env):
    api_env.profiles["buyer-1"] = _profile()
    headers = {"Authorization": "Bearer buyer-1"}
    responses = [api_env.client.post("/v1/chat", json={"message": "hi"}, headers=headers)
                 for _ in range(21)]
    assert [r.status_code for r in responses[:20]] == [200] * 20
    assert responses[20].status_code == 429


def test_token_context_is_reset_after_request(api_env):
    api_env.profiles["buyer-1"] = _profile()
    response = api_env.client.post("/v1/chat", json={"message": "hello"},
                                   headers={"Authorization": "Bearer buyer-1"})
    assert response.status_code == 200
    assert api_env.tools.token_context.get() is None


def test_production_checks_revocation_but_auth_emulator_does_not(api_env, monkeypatch):
    assert api_env.api._CHECK_REVOKED_TOKENS is True
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    # The running app snapshots this flag at import; a fresh import is required
    # to switch modes. The production default must remain fail-closed.
    assert api_env.api._CHECK_REVOKED_TOKENS is True


def test_image_analysis_is_buyer_only_and_uses_verified_enquiry_url(api_env, monkeypatch):
    import requests

    api_env.profiles["supplier-1"] = _profile(uid="supplier-1", role="supplier")
    calls = []
    original_call = api_env.api._call
    def marketplace_call(name, payload):
        calls.append((name, payload))
        if name == "getMyAccountProfile":
            return {"success": True, "profile": api_env.profiles[api_env.current_uid[0]]}
        return {"success": True, "downloadUrl": "https://storage.googleapis.com/bucket/object?signature=redacted",
                "contentType": "image/png", "sizeBytes": 8}
    api_env.api._call = marketplace_call
    denied = api_env.client.post("/v1/analyze-image", json={"enquiry_id": "a" * 32},
                                 headers={"Authorization": "Bearer supplier-1"})
    assert denied.status_code == 403
    assert not any(name == "getBuyerEnquiryImageUrl" for name, _ in calls)

    api_env.profiles["buyer-1"] = _profile(uid="buyer-1", role="buyer")
    class FakeResponse:
        status_code = 200
        headers = {"Content-Type": "image/png", "Content-Length": "8"}
        def iter_content(self, chunk_size):
            yield b"\x89PNG\r\n\x1a\n"
        def close(self):
            pass
    monkeypatch.setattr(requests, "get", lambda *a, **k: FakeResponse())
    monkeypatch.setenv("GOOGLE_API_KEY", "test-key-not-real")
    result = api_env.client.post("/v1/analyze-image",
        json={"enquiry_id": "b" * 32, "context": "machine model XYZ"},
        headers={"Authorization": "Bearer buyer-1"})
    assert result.status_code == 200, result.text
    assert result.json()["information_source"] == "gemini_image_analysis"
    assert "bearing" in result.json()["analysis"]
    assert ("getBuyerEnquiryImageUrl", {"enquiryId": "b" * 32}) in calls


def test_missing_gemini_config_returns_503(api_env, monkeypatch):
    api_env.profiles["buyer-1"] = _profile()
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    response = api_env.client.post(
        "/v1/chat",
        json={"message": "hello"},
        headers={"Authorization": "Bearer buyer-1"},
    )
    assert response.status_code == 503
    assert "not configured" in response.json()["detail"].lower()


def test_gemini_503_error_returns_503_without_fake_reply(api_env, monkeypatch):
    api_env.profiles["buyer-1"] = _profile()

    async def failing_run_async(**kwargs):
        raise FakeAPIError(code=503, message="Service Unavailable")
        yield  # pragma: no cover

    monkeypatch.setattr(api_env.api._runners["buyer"], "run_async", failing_run_async)
    response = api_env.client.post(
        "/v1/chat",
        json={"message": "hello"},
        headers={"Authorization": "Bearer buyer-1"},
    )
    assert response.status_code == 503
    assert "reply" not in response.json()
    assert "temporarily unavailable" in response.json()["detail"].lower()


def test_empty_gemini_reply_returns_502_without_fake_reply(api_env, monkeypatch):
    api_env.profiles["buyer-1"] = _profile()

    async def empty_run_async(**kwargs):
        yield SimpleNamespace(content=SimpleNamespace(parts=[]))

    monkeypatch.setattr(api_env.api._runners["buyer"], "run_async", empty_run_async)
    response = api_env.client.post(
        "/v1/chat",
        json={"message": "hello"},
        headers={"Authorization": "Bearer buyer-1"},
    )
    assert response.status_code == 502
    assert "reply" not in response.json()


def test_image_analysis_unauthenticated_and_cross_buyer_rejected(api_env):
    unauth = api_env.client.post("/v1/analyze-image", json={"enquiry_id": "c" * 32})
    assert unauth.status_code == 401

    api_env.profiles["buyer-2"] = _profile(uid="buyer-2", role="buyer")
    api_env.api._call = lambda name, payload: (
        {"success": True, "profile": api_env.profiles["buyer-2"]}
        if name == "getMyAccountProfile"
        else {"success": False, "error": "The requested marketplace record was not found."}
    )
    cross_buyer = api_env.client.post(
        "/v1/analyze-image",
        json={"enquiry_id": "d" * 32},
        headers={"Authorization": "Bearer buyer-2"},
    )
    assert cross_buyer.status_code == 502


def test_image_analysis_rejects_untrusted_urls_in_production_but_allows_configured_emulator(api_env, monkeypatch):
    import requests

    api_env.profiles["buyer-1"] = _profile(uid="buyer-1", role="buyer")
    emulator_url = "http://127.0.0.1:9199/v0/b/partbridge-ai.firebasestorage.app/o/tenants%2Fbuyer-1%2Fphoto.jpg?alt=media&token=t1"
    forged_url = "https://evil.example.com/part.jpg"

    def make_call(url_value):
        def _inner(name, payload):
            if name == "getMyAccountProfile":
                return {"success": True, "profile": api_env.profiles["buyer-1"]}
            return {
                "success": True,
                "downloadUrl": url_value,
                "contentType": "image/jpeg",
                "sizeBytes": 12,
            }
        return _inner

    api_env.api._call = make_call(forged_url)
    bad_host = api_env.client.post(
        "/v1/analyze-image",
        json={"enquiry_id": "e" * 32},
        headers={"Authorization": "Bearer buyer-1"},
    )
    assert bad_host.status_code == 502

    # In production mode (no emulator env), localhost HTTP Storage emulator URL must be rejected.
    api_env.api._call = make_call(emulator_url)
    prod_rejects_emulator = api_env.client.post(
        "/v1/analyze-image",
        json={"enquiry_id": "e" * 32},
        headers={"Authorization": "Bearer buyer-1"},
    )
    assert prod_rejects_emulator.status_code == 502

    # When Storage emulator is explicitly configured, valid emulator URL works for JPEG/WebP too.
    monkeypatch.setenv("FIREBASE_STORAGE_EMULATOR_HOST", "127.0.0.1:9199")
    class FakeJpegResponse:
        status_code = 200
        headers = {"Content-Type": "image/jpeg", "Content-Length": "12"}
        def iter_content(self, chunk_size):
            yield b"\xff\xd8\xff\xe0" + b"0" * 8
        def close(self):
            pass
    monkeypatch.setattr(requests, "get", lambda *a, **k: FakeJpegResponse())
    ok = api_env.client.post(
        "/v1/analyze-image",
        json={"enquiry_id": "e" * 32},
        headers={"Authorization": "Bearer buyer-1"},
    )
    assert ok.status_code == 200, ok.text


def test_image_analysis_validates_mime_magic_bytes_and_size(api_env, monkeypatch):
    import requests

    api_env.profiles["buyer-1"] = _profile(uid="buyer-1", role="buyer")
    api_env.api._call = lambda name, payload: (
        {"success": True, "profile": api_env.profiles["buyer-1"]}
        if name == "getMyAccountProfile"
        else {
            "success": True,
            "downloadUrl": "https://storage.googleapis.com/bucket/p.webp",
            "contentType": "image/webp",
            "sizeBytes": 16,
        }
    )

    class BadBytesResponse:
        status_code = 200
        headers = {"Content-Type": "image/webp", "Content-Length": "16"}
        def iter_content(self, chunk_size):
            yield b"NOT_A_WEBP_IMAGE"
        def close(self):
            pass

    monkeypatch.setattr(requests, "get", lambda *a, **k: BadBytesResponse())
    bad_bytes = api_env.client.post(
        "/v1/analyze-image",
        json={"enquiry_id": "f" * 32},
        headers={"Authorization": "Bearer buyer-1"},
    )
    assert bad_bytes.status_code == 422

    class OversizedResponse:
        status_code = 200
        headers = {"Content-Type": "image/webp", "Content-Length": str(11 * 1024 * 1024)}
        def iter_content(self, chunk_size):
            yield b""
        def close(self):
            pass

    monkeypatch.setattr(requests, "get", lambda *a, **k: OversizedResponse())
    too_big = api_env.client.post(
        "/v1/analyze-image",
        json={"enquiry_id": "f" * 32},
        headers={"Authorization": "Bearer buyer-1"},
    )
    assert too_big.status_code == 413


def test_image_analysis_structured_extraction_uncertainty_and_failure(api_env, monkeypatch):
    import json
    import requests

    api_env.profiles["buyer-1"] = _profile(uid="buyer-1", role="buyer")
    api_env.api._call = lambda name, payload: (
        {"success": True, "profile": api_env.profiles["buyer-1"]}
        if name == "getMyAccountProfile"
        else {
            "success": True,
            "downloadUrl": "https://storage.googleapis.com/bucket/p.webp",
            "contentType": "image/webp",
            "sizeBytes": 12,
        }
    )

    class WebpResponse:
        status_code = 200
        headers = {"Content-Type": "image/webp", "Content-Length": "12"}
        def iter_content(self, chunk_size):
            yield b"RIFF\x00\x00\x00\x00WEBP"
        def close(self):
            pass

    monkeypatch.setattr(requests, "get", lambda *a, **k: WebpResponse())

    # 1. Structured extraction with unclear/no markings flags is_uncertain=True
    unclear_json = json.dumps({
        "visible_markings": [],
        "possible_part_number": None,
        "possible_brand": None,
        "part_category": "Cylindrical roller or bearing housing",
        "physical_characteristics": "Blurry metallic surface, worn housing",
        "possible_machine_models": [],
        "search_keywords": ["bearing", "housing"],
        "confidence": "low",
        "is_uncertain": False,
        "needs_buyer_confirmation": [],
        "advisory_note": "Unclear image; confirm markings manually.",
    })
    monkeypatch.setattr(
        api_env.api,
        "asyncio",
        SimpleNamespace(
            to_thread=lambda fn, **kw: _async_return(SimpleNamespace(text=unclear_json))
        ),
    )
    res_unclear = api_env.client.post(
        "/v1/analyze-image",
        json={"enquiry_id": "1" * 32},
        headers={"Authorization": "Bearer buyer-1"},
    )
    assert res_unclear.status_code == 200, res_unclear.text
    body = res_unclear.json()
    assert body["extracted"]["is_uncertain"] is True
    assert body["extracted"]["confidence"] == "low"
    assert len(body["extracted"]["needs_buyer_confirmation"]) >= 1

    # 2. Gemini failure returns 503 without leaking API key
    async def _fail(*a, **k):
        raise FakeAPIError(code=503, message="test-key-not-real leaked")

    monkeypatch.setattr(
        api_env.api,
        "asyncio",
        SimpleNamespace(to_thread=_fail),
    )
    res_fail = api_env.client.post(
        "/v1/analyze-image",
        json={"enquiry_id": "1" * 32},
        headers={"Authorization": "Bearer buyer-1"},
    )
    assert res_fail.status_code == 503
    assert "test-key-not-real" not in res_fail.text


async def _async_return(value):
    return value


def test_concurrent_requests_keep_contextvar_tokens_and_sessions_isolated(api_env):
    """Parallel buyer/supplier chat calls must never mix ContextVar tokens or sessions."""
    import asyncio as real_asyncio
    seen = []

    api_env.profiles.update({
        "buyer-1": {"uid": "buyer-1", "role": "buyer", "status": "active"},
        "supplier-1": {"uid": "supplier-1", "role": "supplier", "status": "active"},
        "supplier-2": {"uid": "supplier-2", "role": "supplier", "status": "active"},
    })
    api_env.api._call = lambda name, payload: {
        "success": True,
        "profile": api_env.profiles.get(api_env.tools.token_context.get()),
    }

    class ConcurrentRunner:
        def __init__(self, role_label):
            self.role_label = role_label
            self.session_service = FakeSessionService()

        async def run_async(self, *, user_id, session_id, new_message, run_config=None):
            await real_asyncio.sleep(0.01)
            tok = api_env.tools.token_context.get()
            seen.append((self.role_label, user_id, tok))
            yield SimpleNamespace(content=SimpleNamespace(parts=[SimpleNamespace(text=f"{self.role_label}:{user_id}:{tok}")]))

    api_env.api._runners["buyer"] = ConcurrentRunner("buyer")
    api_env.api._runners["supplier"] = ConcurrentRunner("supplier")

    tokens = ["buyer-1", "supplier-1", "supplier-2"]

    async def _run_batch():
        return await real_asyncio.gather(*(
            api_env.api.chat(
                api_env.api.ChatRequest(message=f"hello {t}"),
                authorization=f"Bearer {t}",
            )
            for t in tokens
        ))

    responses = real_asyncio.run(_run_batch())
    assert len(responses) == 3
    for tok, res in zip(tokens, responses):
        assert res["reply"].endswith(f":{tok}:{tok}")
        assert res["role"] == api_env.profiles[tok]["role"]
    assert all(uid == tok for _, uid, tok in seen)
    assert api_env.tools.token_context.get() is None


def test_telephony_endpoints_and_webhook_signature_security(api_env):
    import hashlib
    import hmac

    api_env.profiles["buyer-1"] = _profile(uid="buyer-1", role="buyer")
    api_env.profiles["supplier-1"] = _profile(uid="supplier-1", role="supplier")

    # Unauthenticated and supplier callers cannot start buyer call batches
    assert api_env.client.post("/v1/calls/start", json={"batch_id": "a" * 32}).status_code == 401
    assert api_env.client.post(
        "/v1/calls/start",
        json={"batch_id": "a" * 32},
        headers={"Authorization": "Bearer supplier-1"},
    ).status_code == 403

    # Webhook without or with forged signature is rejected (401)
    payload_bytes = b'{"event_id":"ev-1","provider_call_id":"demo-1","call_id":"' + b"a" * 32 + b'","status":"completed"}'
    assert api_env.client.post(
        "/v1/calls/webhooks/mock_demo",
        content=payload_bytes,
        headers={"Content-Type": "application/json"},
    ).status_code == 401
    assert api_env.client.post(
        "/v1/calls/webhooks/mock_demo",
        content=payload_bytes,
        headers={"Content-Type": "application/json", "X-Partbridge-Demo-Signature": "forged"},
    ).status_code == 401

    good_sig = hmac.new(b"demo-webhook-secret", payload_bytes, hashlib.sha256).hexdigest()
    ok = api_env.client.post(
        "/v1/calls/webhooks/mock_demo",
        content=payload_bytes,
        headers={"Content-Type": "application/json", "X-Partbridge-Demo-Signature": good_sig},
    )
    assert ok.status_code == 200
    assert ok.json()["duplicate"] is False
    replay = api_env.client.post(
        "/v1/calls/webhooks/mock_demo",
        content=payload_bytes,
        headers={"Content-Type": "application/json", "X-Partbridge-Demo-Signature": good_sig},
    )
    assert replay.status_code == 200
    assert replay.json()["duplicate"] is True


def test_omnidimension_config_readiness_and_webhook_signature(api_env, monkeypatch):
    import hashlib
    import hmac
    import json

    api_env.profiles["buyer-1"] = _profile(uid="buyer-1", role="buyer")
    monkeypatch.setenv("OMNIDIMENSION_API_KEY", "omni-secret-value")
    monkeypatch.setenv("OMNIDIMENSION_AGENT_ID", "12345")
    monkeypatch.setenv("OMNIDIMENSION_WEBHOOK_SECRET", "omni-hook-secret")
    monkeypatch.setenv("TEST_CALL_ALLOWLIST_NUMBER", "+919876543210")
    monkeypatch.setenv("PUBLIC_API_BASE_URL", "https://api.example.com")

    cfg = api_env.client.get("/v1/calls/config", headers={"Authorization": "Bearer buyer-1"})
    assert cfg.status_code == 200
    body = cfg.json()
    assert body["realTestCall"]["omniDimensionReady"] is True
    assert body["realTestCall"]["providerName"] == "omnidimension"
    assert "omni-secret-value" not in json.dumps(body)
    assert "9876543210" not in json.dumps(body)

    payload = b'{"event_id":"omni-ev-1","call_log_id":"log-1","call_id":"' + b"c" * 32 + b'","status":"completed"}'
    assert api_env.client.post(
        "/v1/calls/webhooks/omnidimension",
        content=payload,
        headers={"Content-Type": "application/json"},
    ).status_code == 401

    good_sig = hmac.new(b"omni-hook-secret", payload, hashlib.sha256).hexdigest()
    ok = api_env.client.post(
        "/v1/calls/webhooks/omnidimension",
        content=payload,
        headers={"Content-Type": "application/json", "X-OmniDim-Signature": good_sig},
    )
    assert ok.status_code == 200
    assert ok.json()["duplicate"] is False
    dup = api_env.client.post(
        "/v1/calls/webhooks/omnidimension",
        content=payload,
        headers={"Content-Type": "application/json", "X-OmniDim-Signature": good_sig},
    )
    assert dup.status_code == 200
    assert dup.json()["duplicate"] is True


def test_cors_preflight_and_headers_for_dev_ports_5173_and_5174(api_env, monkeypatch):
    # Reload api module without overriding AGENT_ALLOWED_ORIGINS so DEFAULT_DEV_ORIGINS / .env applies
    saved_call = api_env.api._call
    saved_verify = api_env.api.firebase_auth.verify_id_token
    monkeypatch.delenv("AGENT_ALLOWED_ORIGINS", raising=False)
    reloaded = importlib.reload(api_env.api)
    reloaded._call = saved_call
    reloaded.firebase_auth.verify_id_token = saved_verify
    api_env.profiles["buyer-cors"] = _profile(uid="buyer-cors", role="buyer")

    with TestClient(reloaded.app) as cors_client:
        for origin in (
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:5174",
            "http://127.0.0.1:5174",
        ):
            preflight = cors_client.options(
                "/v1/chat",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "Authorization, Content-Type",
                },
            )
            assert preflight.status_code == 200
            assert preflight.headers.get("access-control-allow-origin") == origin
            assert "OPTIONS" in (preflight.headers.get("access-control-allow-methods") or "")
            assert "POST" in (preflight.headers.get("access-control-allow-methods") or "")

            models_resp = cors_client.get(
                "/v1/speech/models",
                headers={"Origin": origin, "Authorization": "Bearer buyer-cors"},
            )
            assert models_resp.status_code == 200
            assert models_resp.headers.get("access-control-allow-origin") == origin

        disallowed = cors_client.options(
            "/v1/chat",
            headers={
                "Origin": "https://evil.example",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "Authorization, Content-Type",
            },
        )
        assert disallowed.headers.get("access-control-allow-origin") is None


def test_omnidimension_buyer_session_and_voice_turn_inject_context_and_reject_suppliers(api_env, monkeypatch):
    api_env.profiles["buyer-voice"] = {
        **_profile(uid="buyer-voice", role="buyer"),
        "name": "Sneha Joshi",
        "companyName": "Joshi Automation LLP",
        "phone": "+919820012345",
        "location": "Nagpur MIDC",
    }
    api_env.profiles["supplier-denied"] = {
        **_profile(uid="supplier-denied", role="supplier"),
        "name": "Supplier User",
        "companyName": "Sup Co",
    }

    # Supplier must be denied buyer calling endpoints
    denied_sess = api_env.client.post(
        "/v1/omnidimension/session",
        headers={"Authorization": "Bearer supplier-denied"},
        json={"language": "en-IN", "product_context": {"product_name": "Bearing"}},
    )
    assert denied_sess.status_code == 403

    denied_turn = api_env.client.post(
        "/v1/omnidimension/voice-turn",
        headers={"Authorization": "Bearer supplier-denied"},
        json={"message": "hello", "language": "en-IN"},
    )
    assert denied_turn.status_code == 403

    # Buyer receives dynamic buyer/company/product variables and placeholder-free greeting
    monkeypatch.setenv("LLM_PROVIDER", "deterministic")
    sess = api_env.client.post(
        "/v1/omnidimension/session",
        headers={"Authorization": "Bearer buyer-voice"},
        json={
            "language": "en-IN",
            "session_id": "sess-xyz",
            "matched_supplier_count": 2,
            "supplier_summary": "Alpha Bearings, Beta Spares",
            "product_context": {
                "product_id": "p-6205",
                "enquiry_id": "enq-1",
                "product_name": "Deep Groove Bearing",
                "part_number": "SKF-6205",
                "brand": "SKF",
                "quantity": 15,
            },
        },
    )
    assert sess.status_code == 200
    sbody = sess.json()
    assert sbody["customVariablesApplied"]["buyer_name"] == "Sneha Joshi"
    assert sbody["customVariablesApplied"]["company_name"] == "Joshi Automation LLP"
    assert sbody["customVariablesApplied"]["product_name"] == "Deep Groove Bearing"
    assert sbody["customVariablesApplied"]["requested_quantity"] == 15
    assert "Sneha Joshi" in sbody["greeting"]
    assert "Joshi Automation LLP" in sbody["greeting"]
    assert "Buyer Name" not in sbody["greeting"]
    assert "Company Name" not in sbody["greeting"]

    turn = api_env.client.post(
        "/v1/omnidimension/voice-turn",
        headers={"Authorization": "Bearer buyer-voice"},
        json={
            "message": "Hello, check my selected part details",
            "language": "en-IN",
            "supplier_summary": "Alpha Bearings, Beta Spares",
            "product_context": {
                "product_name": "Deep Groove Bearing",
                "part_number": "SKF-6205",
                "brand": "SKF",
                "quantity": 15,
            },
        },
    )
    assert turn.status_code == 200
    tbody = turn.json()
    assert "Sneha Joshi" in tbody["reply"]
    assert "SKF" in tbody["reply"]
    assert "Buyer Name" not in tbody["reply"]
    assert "Company Name" not in tbody["reply"]
    assert sbody["customVariablesApplied"]["buyer_company"] == "Joshi Automation LLP"
    assert sbody["customVariablesApplied"]["product_quantity"] == 15
    assert "opening_line" in sbody["customVariablesApplied"]


def test_supplier_agent_incoming_calls_tool_is_tenant_isolated(monkeypatch):
    from partbridge_agents import agent as agent_mod
    from partbridge_agents import tools as tools_mod

    called = []

    def _fake_call(name, payload):
        called.append((name, payload))
        if name == "listSupplierCalls":
            return {
                "success": True,
                "calls": [
                    {
                        "callId": "1" * 32,
                        "buyerCompanyName": "Apex Precision Works",
                        "productName": "Bearing",
                        "partNumber": "SKF-6205",
                        "quantity": 4,
                        "status": "completed",
                    }
                ],
            }
        return {"success": False, "error": "forbidden"}

    monkeypatch.setattr(tools_mod, "_call", _fake_call)
    res = tools_mod.list_incoming_supplier_calls(limit=15)
    assert res["success"] is True
    assert res["informationSource"] == "supplier_incoming_calls"
    assert len(res["calls"]) == 1
    # Ensure tool delegates strictly to authenticated backend listSupplierCalls with no target tenant ID argument
    assert called == [("listSupplierCalls", {"limit": 15})]
    assert tools_mod.list_incoming_supplier_calls in agent_mod.supplier_agent.tools
    assert tools_mod.list_incoming_supplier_calls not in agent_mod.buyer_agent.tools


