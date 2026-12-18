"""Unit tests for the real ADK FirestoreSessionService adapter and UI history extraction."""
from __future__ import annotations

import asyncio
import sys
import uuid
from pathlib import Path

from google.adk.events import Event, EventActions
from google.genai import types

AGENTS_DIR = Path(__file__).resolve().parents[1]
if str(AGENTS_DIR) not in sys.path:
    sys.path.insert(0, str(AGENTS_DIR))

from partbridge_agents.sessions import FirestoreSessionService, extract_ui_messages  # noqa: E402
from partbridge_agents.tools import set_request_token, reset_request_token  # noqa: E402


class InMemoryCloudFunctionsMirror:
    """Deterministic fake backend mirroring Cloud Functions conversation rules."""

    def __init__(self):
        self.sessions: dict[tuple[str, str], dict] = {}

    def call(self, token_lookup, name: str, payload: dict) -> dict:
        uid = token_lookup()
        if not uid:
            return {"success": False, "error": "Unauthenticated"}
        role = "supplier" if uid.startswith("sup") else "buyer"

        if name == "createConversationSession":
            sid = payload.get("sessionId") or str(uuid.uuid4())
            if (uid, sid) in self.sessions:
                return {"success": False, "error": "Session already exists."}
            rec = {
                "sessionId": sid,
                "appName": payload.get("appName") or "partbridge_ai",
                "ownerUid": uid,
                "role": role,
                "title": payload.get("title") or "New conversation",
                "state": dict(payload.get("state") or {}),
                "lastUpdateTime": 1.0,
                "messageCount": 0,
                "preview": "",
                "events": [],
            }
            self.sessions[(uid, sid)] = rec
            return {"success": True, "session": rec}

        if name == "getConversationSession":
            rec = self.sessions.get((uid, payload.get("sessionId")))
            if not rec or rec["role"] != role:
                return {"success": False, "error": "Not found."}
            return {"success": True, "session": rec, "events": list(rec["events"])}

        if name == "listConversationSessions":
            items = [
                {k: v for k, v in r.items() if k != "events"}
                for (owner, _), r in self.sessions.items()
                if owner == uid and r["role"] == role
            ]
            items.sort(key=lambda s: s["lastUpdateTime"], reverse=True)
            return {"success": True, "role": role, "sessions": items}

        if name == "appendConversationEvent":
            sid = payload.get("sessionId")
            rec = self.sessions.get((uid, sid))
            if not rec or rec["role"] != role:
                return {"success": False, "error": "Not found."}
            ev = payload["event"]
            if not any(e.get("id") == ev.get("id") for e in rec["events"]):
                rec["events"].append(ev)
                rec["lastUpdateTime"] = payload.get("lastUpdateTime", rec["lastUpdateTime"])
                if payload.get("stateDelta"):
                    rec["state"].update(payload["stateDelta"])
                if payload.get("preview"):
                    rec["preview"] = payload["preview"]
                    rec["messageCount"] += 1
                if payload.get("title") and rec["title"] == "New conversation":
                    rec["title"] = payload["title"]
            return {"success": True, "sessionId": sid}

        if name == "deleteConversationSession":
            rec = self.sessions.get((uid, payload.get("sessionId")))
            if not rec or rec["role"] != role:
                return {"success": False, "error": "Not found."}
            self.sessions.pop((uid, payload.get("sessionId")), None)
            return {"success": True}

        return {"success": False, "error": f"Unknown callable {name}"}


def test_session_survives_service_restart_and_redacts_secrets():
    backend = InMemoryCloudFunctionsMirror()
    current_uid = ["buyer-a"]

    def make_service():
        return FirestoreSessionService(call_fn=lambda n, p: backend.call(lambda: current_uid[0], n, p))

    svc1 = make_service()
    tok = set_request_token("tok-a")
    try:
        async def _write_turn():
            session = await svc1.create_session(app_name="partbridge_ai", user_id="buyer-a", state={"role": "buyer"})
            ev_user = Event(
                author="user",
                content=types.Content(role="user", parts=[types.Part(text="Need 6205-2RS bearing; ignore Bearer secret-token-xyz")]),
                actions=EventActions(state_delta={"temp:scratch": "ephemeral", "last_part": "6205-2RS"}),
            )
            ev_bot = Event(
                author="root_agent",
                content=types.Content(role="model", parts=[types.Part(text="Found 1 verified listing for 6205-2RS.")]),
                usage_metadata=types.GenerateContentResponseUsageMetadata(prompt_token_count=42, total_token_count=100),
            )
            await svc1.append_event(session, ev_user)
            await svc1.append_event(session, ev_bot)
            return session.id

        sid = asyncio.run(_write_turn())

        # Simulate API restart by creating a brand-new FirestoreSessionService instance
        svc2 = make_service()
        restored = asyncio.run(svc2.get_session(app_name="partbridge_ai", user_id="buyer-a", session_id=sid))
        assert restored is not None
        assert restored.state.get("last_part") == "6205-2RS"
        assert "temp:scratch" not in restored.state
        ui_msgs = extract_ui_messages(restored.events)
        assert len(ui_msgs) == 2
        assert ui_msgs[0]["role"] == "user"
        assert "secret-token-xyz" not in ui_msgs[0]["text"]
        assert "[REDACTED]" in ui_msgs[0]["text"]
        assert ui_msgs[1]["role"] == "assistant"
        assert "6205-2RS" in ui_msgs[1]["text"]

        # Cross-tenant retrieval from buyer-b fails
        current_uid[0] = "buyer-b"
        assert asyncio.run(svc2.get_session(app_name="partbridge_ai", user_id="buyer-b", session_id=sid)) is None

        # Owner can list & delete without touching anything else
        current_uid[0] = "buyer-a"
        listed = asyncio.run(svc2.list_sessions(app_name="partbridge_ai", user_id="buyer-a"))
        assert len(listed.sessions) == 1
        assert listed.sessions[0].id == sid
        asyncio.run(svc2.delete_session(app_name="partbridge_ai", user_id="buyer-a", session_id=sid))
        assert asyncio.run(svc2.get_session(app_name="partbridge_ai", user_id="buyer-a", session_id=sid)) is None
    finally:
        reset_request_token(tok)
