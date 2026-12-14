"""Authenticated HTTP gateway for PARTBRIDGE ADK agents.

Run with: uvicorn partbridge_agents.api:app --host 127.0.0.1 --port 8081
The API verifies Firebase ID tokens, asks the Node callable for the trusted role,
and only then selects a role-specific ADK agent. It never reads Firestore.
"""
from __future__ import annotations

import os
import uuid
import time
from collections import deque
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
load_dotenv(Path(__file__).with_name(".env"))

import firebase_admin
from firebase_admin import auth as firebase_auth
from google.auth import default as google_auth_default
from google.auth.credentials import AnonymousCredentials
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from google.adk.runners import InMemoryRunner
from google.genai import types

from .agent import buyer_agent, supplier_agent
from .tools import _call, set_request_token, reset_request_token

PROJECT_ID = os.getenv("FIREBASE_PROJECT_ID", "partbridge-ai")
try:
    _credential, _ = google_auth_default()
except Exception:
    # Local development/emulator can verify signed ID tokens without Admin API access.
    _credential = AnonymousCredentials()
_CHECK_REVOKED_TOKENS = not isinstance(_credential, AnonymousCredentials)
if not firebase_admin._apps:
    firebase_admin.initialize_app(credential=_credential, options={"projectId": PROJECT_ID})

app = FastAPI(title="PARTBRIDGE AI Agent API", version="1.0.0")
_request_times: dict[str, deque[float]] = {}
_runners = {
    "buyer": InMemoryRunner(agent=buyer_agent, app_name="partbridge_ai"),
    "supplier": InMemoryRunner(agent=supplier_agent, app_name="partbridge_ai"),
}
allowed_origins = [x.strip() for x in os.getenv("AGENT_ALLOWED_ORIGINS", "http://localhost:5173").split(",") if x.strip()]
app.add_middleware(
    CORSMiddleware, allow_origins=allowed_origins, allow_credentials=True,
    allow_methods=["POST", "GET"], allow_headers=["Authorization", "Content-Type"],
)

class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    session_id: Optional[str] = Field(default=None, max_length=128)

@app.get("/health")
async def health():
    return {"status": "ok", "service": "partbridge-agent-api"}

@app.post("/v1/chat")
async def chat(body: ChatRequest, authorization: str | None = Header(default=None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Sign-in is required.")
    token = authorization[7:].strip()
    if not token or len(token) > 8192:
        raise HTTPException(status_code=401, detail="Invalid sign-in token.")
    try:
        decoded = firebase_auth.verify_id_token(token, check_revoked=_CHECK_REVOKED_TOKENS)
        uid = decoded.get("uid")
        if not uid:
            raise ValueError("missing uid")
    except Exception:
        raise HTTPException(status_code=401, detail="Your sign-in session is invalid or expired.")

    handle = set_request_token(token)
    try:
        identity = _call("getMyAccountProfile", {})
        profile = identity.get("profile") if identity.get("success") else None
        if not isinstance(profile, dict) or profile.get("uid") != uid or profile.get("status") != "active":
            raise HTTPException(status_code=403, detail="Your PARTBRIDGE account is not active.")
        role = profile.get("role")
        now = time.monotonic()
        recent = _request_times.setdefault(uid, deque())
        while recent and now - recent[0] > 60:
            recent.popleft()
        if len(recent) >= 20:
            raise HTTPException(status_code=429, detail="Too many agent requests. Please wait a minute.")
        recent.append(now)
        if role not in ("buyer", "supplier"):
            raise HTTPException(status_code=403, detail="This account role is not supported.")

        runner = _runners[role]
        session_id = body.session_id or str(uuid.uuid4())
        session = await runner.session_service.get_session(
            app_name="partbridge_ai", user_id=uid, session_id=session_id,
        )
        if session is None:
            session = await runner.session_service.create_session(
                app_name="partbridge_ai", user_id=uid, session_id=session_id,
            )
        content = types.Content(role="user", parts=[types.Part(text=body.message)])
        answer_parts: list[str] = []
        async for event in runner.run_async(user_id=uid, session_id=session.id, new_message=content):
            if event.content and event.content.parts:
                for part in event.content.parts:
                    if part.text:
                        answer_parts.append(part.text)
        return {
            "success": True, "role": role, "session_id": session.id,
            "reply": "\n".join(answer_parts).strip() or "I could not generate a response. Please try again.",
        }
    finally:
        reset_request_token(handle)
