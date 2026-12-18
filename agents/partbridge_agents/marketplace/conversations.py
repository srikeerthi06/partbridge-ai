"""Tenant-isolated persistent conversation sessions and events."""
from __future__ import annotations

import json
import re
import time
import uuid
from typing import Any

from . import core
from .core import (
    MarketplaceError,
    audit_denied,
    consume_rate_limit,
    int_in_range,
    is_number,
    now_ms,
    optional_string,
    require_permission,
    required_string,
    tenant_col,
    validate_object,
    validate_request_size,
    write_audit_log,
)

SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{16,128}$")
EVENT_ID_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,128}$")
_SECRET_KEY_RE = re.compile(r"token|secret|password|api_?key", re.I)


def _require_session_id(value: Any) -> str:
    if not isinstance(value, str) or not SESSION_ID_RE.match(value):
        raise MarketplaceError("invalid-argument", "Invalid conversation session.")
    return value


def _sanitize_state(raw: Any) -> dict[str, Any]:
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        raise MarketplaceError("invalid-argument", "Invalid session state.")
    encoded = json.dumps(raw, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    if len(encoded) > 8192:
        raise MarketplaceError("invalid-argument", "Session state exceeds limit.")
    return {
        k: v
        for k, v in raw.items()
        if not str(k).startswith("temp:") and not _SECRET_KEY_RE.search(str(k))
    }


def create_conversation_session(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "conversations:send")
    obj = data or {}
    validate_request_size(obj, 12000)
    validate_object(obj, ["appName", "sessionId", "title", "state"])
    if obj.get("appName") is not None and obj.get("appName") != "partbridge_ai":
        raise MarketplaceError("invalid-argument", "Invalid appName.")
    session_id = _require_session_id(obj.get("sessionId")) if obj.get("sessionId") is not None else str(uuid.uuid4())
    title = optional_string(obj.get("title"), "title", 100) or "New conversation"
    state = _sanitize_state(obj.get("state"))
    consume_rate_limit(user.uid, user.role, "conversation_manage")

    doc_ref = tenant_col(user.uid, "conversations").document(session_id)
    ts = now_ms()
    db = core.get_db()

    @core.transactional
    def _tx(tx):
        if doc_ref.get(transaction=tx).exists:
            raise MarketplaceError("already-exists", "Session already exists.")
        tx.create(doc_ref, {
            "sessionId": session_id,
            "tenantId": user.tenant_id,
            "ownerUid": user.uid,
            "role": user.role,
            "appName": "partbridge_ai",
            "title": title,
            "status": "active",
            "state": state,
            "messageCount": 0,
            "eventCount": 0,
            "preview": "",
            "lastUpdateTime": ts / 1000.0,
            "createdAtMs": ts,
            "createdAt": core.server_timestamp(),
            "updatedAt": core.server_timestamp(),
        })

    _tx(db.transaction())
    write_audit_log(user, action="conversation.created", resource_type="conversation", resource_id=session_id)
    return {
        "success": True,
        "session": {
            "sessionId": session_id,
            "appName": "partbridge_ai",
            "role": user.role,
            "title": title,
            "state": state,
            "lastUpdateTime": ts / 1000.0,
            "messageCount": 0,
            "preview": "",
        },
    }


def get_conversation_session(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "conversations:read")
    obj = data or {}
    validate_request_size(obj, 2000)
    validate_object(obj, ["sessionId"])
    session_id = _require_session_id(obj.get("sessionId"))
    consume_rate_limit(user.uid, user.role, "record_list")

    doc_ref = tenant_col(user.uid, "conversations").document(session_id)
    snap = doc_ref.get()
    if not snap.exists:
        audit_denied(user, "conversation", session_id)
        raise MarketplaceError("not-found", "Conversation session not found.")
    rec = snap.to_dict() or {}
    if rec.get("ownerUid") != user.uid or rec.get("role") != user.role or rec.get("status") != "active":
        audit_denied(user, "conversation", session_id)
        raise MarketplaceError("not-found", "Conversation session not found.")

    ev_snaps = list(doc_ref.collection("events").limit(200).stream())
    ev_docs = [d.to_dict() or {} for d in ev_snaps]
    ev_docs.sort(key=lambda e: int(e.get("seq") or 0))
    events = [e.get("event") for e in ev_docs if "event" in e]
    return {
        "success": True,
        "session": {
            "sessionId": rec.get("sessionId") or session_id,
            "appName": rec.get("appName") or "partbridge_ai",
            "role": rec.get("role"),
            "title": rec.get("title") or "Conversation",
            "state": rec.get("state") or {},
            "lastUpdateTime": rec.get("lastUpdateTime") or 0,
            "messageCount": rec.get("messageCount") or 0,
            "preview": rec.get("preview") or "",
        },
        "events": events,
    }


def list_conversation_sessions(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "conversations:read")
    obj = data or {}
    validate_request_size(obj, 1000)
    validate_object(obj, ["limit"])
    limit = 25 if obj.get("limit") is None else int_in_range(obj.get("limit"), "limit", 1, 50)
    consume_rate_limit(user.uid, user.role, "record_list")

    snaps = list(tenant_col(user.uid, "conversations").stream())
    sessions = []
    for d in snaps:
        r = d.to_dict() or {}
        if r.get("ownerUid") == user.uid and r.get("role") == user.role and r.get("status") == "active":
            sessions.append({
                "sessionId": r.get("sessionId") or d.id,
                "role": r.get("role"),
                "title": r.get("title") or "Conversation",
                "preview": r.get("preview") or "",
                "messageCount": r.get("messageCount") or 0,
                "lastUpdateTime": r.get("lastUpdateTime") or 0,
                "createdAtMs": r.get("createdAtMs") or 0,
            })
    sessions.sort(key=lambda s: float(s.get("lastUpdateTime") or 0), reverse=True)
    return {"success": True, "role": user.role, "sessions": sessions[:limit]}


def append_conversation_event(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "conversations:send")
    obj = data or {}
    validate_request_size(obj, 64000)
    validate_object(obj, ["sessionId", "event", "lastUpdateTime", "stateDelta", "title", "preview"])
    session_id = _require_session_id(obj.get("sessionId"))
    raw_event = obj.get("event")
    if not isinstance(raw_event, dict):
        raise MarketplaceError("invalid-argument", "Invalid conversation event.")
    raw_ev_id = raw_event.get("id")
    event_id = raw_ev_id if isinstance(raw_ev_id, str) and EVENT_ID_RE.match(raw_ev_id) else str(uuid.uuid4())
    title = optional_string(obj.get("title"), "title", 100)
    preview = optional_string(obj.get("preview"), "preview", 180)
    state_delta = _sanitize_state(obj.get("stateDelta")) if obj.get("stateDelta") is not None else None
    raw_lut = obj.get("lastUpdateTime")
    last_update_time = float(raw_lut) if is_number(raw_lut) and float(raw_lut) > 0 else time.time()
    event_payload = json.loads(json.dumps(raw_event, ensure_ascii=False))
    if len(json.dumps(event_payload, ensure_ascii=False).encode("utf-8")) > 48000:
        raise MarketplaceError("invalid-argument", "Event exceeds size limit.")
    consume_rate_limit(user.uid, user.role, "conversation_send")

    doc_ref = tenant_col(user.uid, "conversations").document(session_id)
    event_ref = doc_ref.collection("events").document(event_id)
    is_user_turn = raw_event.get("author") == "user"
    db = core.get_db()

    @core.transactional
    def _tx(tx):
        s_snap = doc_ref.get(transaction=tx)
        e_snap = event_ref.get(transaction=tx)
        if not s_snap.exists:
            audit_denied(user, "conversation", session_id)
            raise MarketplaceError("not-found", "Conversation session not found.")
        rec = s_snap.to_dict() or {}
        if rec.get("ownerUid") != user.uid or rec.get("role") != user.role or rec.get("status") != "active":
            audit_denied(user, "conversation", session_id)
            raise MarketplaceError("not-found", "Conversation session not found.")
        if e_snap.exists:
            return
        seq = int(rec.get("eventCount") or 0) + 1
        tx.create(event_ref, {
            "eventId": event_id,
            "seq": seq,
            "event": event_payload,
            "createdAt": core.server_timestamp(),
        })
        merged_state = dict(rec.get("state") or {})
        if state_delta:
            merged_state.update(state_delta)
        next_count = int(rec.get("messageCount") or 0) + (1 if preview else 0)
        patch: dict[str, Any] = {
            "eventCount": seq,
            "messageCount": next_count,
            "state": merged_state,
            "lastUpdateTime": last_update_time,
            "updatedAt": core.server_timestamp(),
        }
        if preview:
            patch["preview"] = preview
        if title and (not rec.get("title") or rec.get("title") == "New conversation"):
            patch["title"] = title
        tx.update(doc_ref, patch)

    _tx(db.transaction())
    if is_user_turn:
        write_audit_log(user, action="conversation.message_sent", resource_type="conversation", resource_id=session_id)
    return {"success": True, "sessionId": session_id, "eventId": event_id}


def delete_conversation_session(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "conversations:send")
    obj = data or {}
    validate_request_size(obj, 2000)
    validate_object(obj, ["sessionId"])
    session_id = _require_session_id(required_string(obj.get("sessionId"), "sessionId", 128))
    consume_rate_limit(user.uid, user.role, "conversation_manage")

    doc_ref = tenant_col(user.uid, "conversations").document(session_id)
    snap = doc_ref.get()
    rec = snap.to_dict() if snap.exists else {}
    if not snap.exists or rec.get("ownerUid") != user.uid or rec.get("role") != user.role:
        audit_denied(user, "conversation", session_id)
        raise MarketplaceError("not-found", "Conversation session not found.")

    db = core.get_db()
    ev_snaps = list(doc_ref.collection("events").limit(500).stream())
    for i in range(0, len(ev_snaps), 400):
        batch = db.batch()
        for ev in ev_snaps[i : i + 400]:
            batch.delete(ev.reference)
        batch.commit()
    doc_ref.delete()
    write_audit_log(user, action="conversation.deleted", resource_type="conversation", resource_id=session_id)
    return {"success": True, "sessionId": session_id}
