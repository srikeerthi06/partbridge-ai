"""Persistent ADK BaseSessionService backed by authenticated Cloud Functions & Firestore."""
from __future__ import annotations

import asyncio
import re
from typing import Any, Callable, Optional

from google.adk.events import Event
from google.adk.sessions import BaseSessionService, Session
from google.adk.sessions.base_session_service import (
    GetSessionConfig,
    ListSessionsResponse,
)

from . import tools as _tools_mod

SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{16,128}$")
_SECRET_RE = re.compile(r"(Bearer\s+[A-Za-z0-9\-._~+/]+=*|AIza[0-9A-Za-z\-_]{20,})")


_SECRET_KEY_RE = re.compile(r"^(?:.*_)?(?:id_?token|access_?token|refresh_?token|auth_?token|bearer_?token|secret|password|api_?key)$", re.I)


def _redact_secrets(value: Any) -> Any:
    """Recursively strip accidental bearer tokens or API keys before persistence."""
    if isinstance(value, str):
        return _SECRET_RE.sub("[REDACTED]", value)
    if isinstance(value, list):
        return [_redact_secrets(v) for v in value]
    if isinstance(value, dict):
        return {
            k: ("[REDACTED]" if isinstance(v, str) and _SECRET_KEY_RE.match(str(k)) else _redact_secrets(v))
            for k, v in value.items()
            if not str(k).startswith("temp:")
        }
    return value


def extract_event_text(event: Event) -> str:
    """Return user-visible text from an ADK Event, ignoring pure tool-call parts."""
    if not event.content or not event.content.parts:
        return ""
    texts = [getattr(part, "text", None) for part in event.content.parts]
    return "\n".join(t.strip() for t in texts if isinstance(t, str) and t.strip()).strip()


def extract_ui_messages(events: list[Event]) -> list[dict[str, Any]]:
    """Convert persisted ADK events into clean chat bubbles for the web UI."""
    messages: list[dict[str, Any]] = []
    for event in events:
        text = extract_event_text(event)
        if not text:
            continue
        role = "user" if event.author == "user" else "assistant"
        messages.append({
            "role": role,
            "text": text,
            "timestamp_ms": int((event.timestamp or 0) * 1000),
        })
    return messages


class FirestoreSessionService(BaseSessionService):
    """Stores ADK sessions and events per tenant through verified Firebase callables."""

    def __init__(self, call_fn: Optional[Callable[[str, dict[str, Any]], dict[str, Any]]] = None) -> None:
        self._call_fn = call_fn

    def _invoke(self, name: str, payload: dict[str, Any]) -> dict[str, Any]:
        fn = self._call_fn or _tools_mod._call
        return fn(name, payload)

    async def create_session(
        self,
        *,
        app_name: str,
        user_id: str,
        state: Optional[dict[str, Any]] = None,
        session_id: Optional[str] = None,
    ) -> Session:
        clean_state = {
            k: v for k, v in (state or {}).items()
            if not str(k).startswith("temp:")
        }
        payload: dict[str, Any] = {"appName": app_name, "state": clean_state}
        if session_id is not None:
            clean_id = session_id.strip()
            if not SESSION_ID_RE.match(clean_id):
                raise ValueError("Invalid conversation session ID.")
            payload["sessionId"] = clean_id

        res = await asyncio.to_thread(self._invoke, "createConversationSession", payload)
        if not isinstance(res, dict) or not res.get("success") or not isinstance(res.get("session"), dict):
            raise RuntimeError(res.get("error", "Unable to create conversation session.") if isinstance(res, dict) else "Unable to create conversation session.")
        s = res["session"]
        return Session(
            id=s["sessionId"],
            app_name=s.get("appName") or app_name,
            user_id=user_id,
            state=s.get("state") or {},
            events=[],
            last_update_time=float(s.get("lastUpdateTime") or 0.0),
        )

    async def get_session(
        self,
        *,
        app_name: str,
        user_id: str,
        session_id: str,
        config: Optional[GetSessionConfig] = None,
    ) -> Optional[Session]:
        clean_id = (session_id or "").strip()
        if not SESSION_ID_RE.match(clean_id):
            return None
        res = await asyncio.to_thread(self._invoke, "getConversationSession", {"sessionId": clean_id})
        if not isinstance(res, dict) or not res.get("success") or not isinstance(res.get("session"), dict):
            return None

        s = res["session"]
        raw_events = res.get("events") or []
        events: list[Event] = []
        for item in raw_events:
            if isinstance(item, dict):
                try:
                    events.append(Event.model_validate(item))
                except Exception:
                    continue

        if config is not None:
            if config.after_timestamp is not None:
                events = [ev for ev in events if (ev.timestamp or 0) >= config.after_timestamp]
            if config.num_recent_events is not None and config.num_recent_events >= 0:
                events = events[-config.num_recent_events:] if config.num_recent_events else []

        return Session(
            id=s["sessionId"],
            app_name=s.get("appName") or app_name,
            user_id=user_id,
            state=s.get("state") or {},
            events=events,
            last_update_time=float(s.get("lastUpdateTime") or 0.0),
        )

    async def list_sessions(
        self,
        *,
        app_name: str,
        user_id: Optional[str] = None,
    ) -> ListSessionsResponse:
        res = await asyncio.to_thread(self._invoke, "listConversationSessions", {"limit": 50})
        if not isinstance(res, dict) or not res.get("success"):
            return ListSessionsResponse(sessions=[])
        sessions = [
            Session(
                id=s["sessionId"],
                app_name=app_name,
                user_id=user_id or "",
                state={"role": s.get("role", "")},
                events=[],
                last_update_time=float(s.get("lastUpdateTime") or 0.0),
            )
            for s in (res.get("sessions") or [])
            if isinstance(s, dict) and s.get("sessionId")
        ]
        return ListSessionsResponse(sessions=sessions)

    async def delete_session(
        self,
        *,
        app_name: str,
        user_id: str,
        session_id: str,
    ) -> None:
        clean_id = (session_id or "").strip()
        if not SESSION_ID_RE.match(clean_id):
            return
        await asyncio.to_thread(self._invoke, "deleteConversationSession", {"sessionId": clean_id})

    async def append_event(self, session: Session, event: Event) -> Event:
        if event.partial:
            return event

        raw_delta = (
            dict(event.actions.state_delta)
            if event.actions and event.actions.state_delta
            else {}
        )
        # Apply state delta + strip temp: keys via BaseSessionService
        event = await super().append_event(session=session, event=event)
        session.last_update_time = event.timestamp

        persistent_delta = {
            k: v for k, v in raw_delta.items()
            if not str(k).startswith("temp:")
        }
        event_dict = _redact_secrets(event.model_dump(mode="json", exclude_none=True))
        visible_text = _redact_secrets(extract_event_text(event))
        preview = visible_text[:175] if visible_text else ""
        title = visible_text[:60] if (event.author == "user" and visible_text) else ""

        payload: dict[str, Any] = {
            "sessionId": session.id,
            "event": event_dict,
            "lastUpdateTime": float(event.timestamp or 0.0),
        }
        if persistent_delta:
            payload["stateDelta"] = _redact_secrets(persistent_delta)
        if preview:
            payload["preview"] = preview
        if title:
            payload["title"] = title

        res = await asyncio.to_thread(self._invoke, "appendConversationEvent", payload)
        if not isinstance(res, dict) or not res.get("success"):
            raise RuntimeError(res.get("error", "Unable to persist conversation event.") if isinstance(res, dict) else "Unable to persist conversation event.")
        return event
