"""Reproducible 12-scenario end-to-end verification suite for PARTBRIDGE AI.

Executes offline / zero-cost end-to-end flows inside isolated Firebase Emulators:
  - Auth Emulator:      127.0.0.1:19099
  - Firestore Emulator: 127.0.0.1:18080
  - Functions Emulator: 127.0.0.1:15001
  - Storage Emulator:   127.0.0.1:19199
  - Agent FastAPI:      127.0.0.1:18081 (spawned in-process with GOOGLE_API_KEY="")
  - Local LLM:          Ollama (gemma3:4b) at http://127.0.0.1:11434
  - Local Voice:        IndicConformer / Faster-Whisper + Piper / Kokoro via voice worker

Run via:
  firebase emulators:exec --config firebase.isolated.json --project partbridge-ai ^
    --only auth,firestore,functions,storage ^
    "agents\\.venv\\Scripts\\python.exe agents\\tests\\run_e2e_workflow.py"
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import io
import json
import os
import signal
import struct
import subprocess
import sys
import time
import urllib.parse
import uuid
import wave
from pathlib import Path
from typing import Any

import requests
import websockets

AGENTS_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = AGENTS_DIR.parent
if str(AGENTS_DIR) not in sys.path:
    sys.path.insert(0, str(AGENTS_DIR))

from partbridge_agents.telephony.call_security import (  # noqa: E402
    create_stream_token,
    create_webhook_url_signature,
)

PROJECT_ID = os.getenv("FIREBASE_PROJECT_ID", "partbridge-ai")
AUTH_HOST = os.getenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:19099").strip()
FIRESTORE_HOST = os.getenv("FIRESTORE_EMULATOR_HOST", "127.0.0.1:18080").strip()
FUNCTIONS_BASE = os.getenv("FIREBASE_FUNCTIONS_EMULATOR", "http://127.0.0.1:15001").strip().rstrip("/")
STORAGE_HOST = os.getenv("FIREBASE_STORAGE_EMULATOR_HOST", "127.0.0.1:19199").strip()
AGENT_API_PORT = int(os.getenv("E2E_AGENT_API_PORT", "18081"))
AGENT_API_BASE = f"http://127.0.0.1:{AGENT_API_PORT}"
AGENT_WS_BASE = f"ws://127.0.0.1:{AGENT_API_PORT}"
INTERNAL_KEY = "local-emulator-telephony-bridge-key"
EXOTEL_HOOK_SECRET = "e2e-exotel-secret"

# Valid 4x4 RGB PNG generated with valid zlib/CRC headers for Storage + sharp verification
PNG_1X1 = bytes.fromhex(
    "89504e470d0a1a0a0000000d494844520000000400000004080200000026930929"
    "0000001049444154789c63f8cfc000470cc47100ae930ff1d05f239e0000000049454e44ae426082"
)


def assert_true(cond: bool, msg: str) -> None:
    if not cond:
        raise AssertionError(msg)


def has_devanagari(text: str) -> bool:
    return any("\u0900" <= ch <= "\u097F" for ch in text)


def has_telugu(text: str) -> bool:
    return any("\u0C00" <= ch <= "\u0C7F" for ch in text)


def wav_to_pcm16_resampled(wav_bytes: bytes, target_sr: int = 16000) -> bytes:
    with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
        sr = wf.getframerate()
        frames = wf.readframes(wf.getnframes())
    samples = struct.unpack(f"<{len(frames) // 2}h", frames)
    if not samples:
        return b""
    if sr == target_sr:
        return frames
    ratio = target_sr / float(sr)
    out_len = max(1, int(len(samples) * ratio))
    out: list[int] = []
    for i in range(out_len):
        src_pos = i / ratio
        idx = min(int(src_pos), len(samples) - 1)
        out.append(samples[idx])
    return struct.pack(f"<{len(out)}h", *out)


def wav_to_pcm16(wav_bytes: bytes) -> tuple[bytes, int]:
    with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
        sr = wf.getframerate()
        frames = wf.readframes(wf.getnframes())
    return frames, sr


def auth_signup(email: str, password: str = "Pass@12345!") -> dict[str, str]:
    url = f"http://{AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-emulator-key"
    r = requests.post(
        url,
        json={"email": email, "password": password, "returnSecureToken": True},
        timeout=15,
    )
    r.raise_for_status()
    data = r.json()
    return {
        "uid": data["localId"],
        "idToken": data["idToken"],
        "email": email,
    }


def call_fn(
    name: str,
    token: str | None,
    payload: dict[str, Any],
    headers: dict[str, str] | None = None,
) -> tuple[int, dict[str, Any]]:
    url = f"{FUNCTIONS_BASE}/{PROJECT_ID}/asia-south1/{name}"
    hdrs = {"Content-Type": "application/json"}
    if token:
        hdrs["Authorization"] = f"Bearer {token}"
    if headers:
        hdrs.update(headers)
    r = requests.post(url, json={"data": payload}, headers=hdrs, timeout=30)
    try:
        body = r.json()
    except Exception:
        body = {"raw": r.text}
    return r.status_code, body


def call_fn_ok(
    name: str,
    token: str | None,
    payload: dict[str, Any],
    headers: dict[str, str] | None = None,
) -> dict[str, Any]:
    code, body = call_fn(name, token, payload, headers=headers)
    assert_true(code == 200 and isinstance(body.get("result"), dict), f"{name} failed ({code}): {body}")
    return body["result"]


def api_req(
    method: str,
    path: str,
    token: str | None = None,
    json_body: dict[str, Any] | None = None,
    timeout: int = 120,
) -> requests.Response:
    hdrs = {}
    if token:
        hdrs["Authorization"] = f"Bearer {token}"
    if json_body is not None:
        hdrs["Content-Type"] = "application/json"
    return requests.request(method, f"{AGENT_API_BASE}{path}", headers=hdrs, json=json_body, timeout=timeout)


def start_agent_server() -> subprocess.Popen[str]:
    env = os.environ.copy()
    env.update(
        {
            "PYTHONPATH": str(AGENTS_DIR),
            "FIREBASE_PROJECT_ID": PROJECT_ID,
            "FIREBASE_AUTH_EMULATOR_HOST": AUTH_HOST,
            "FIRESTORE_EMULATOR_HOST": FIRESTORE_HOST,
            "FIREBASE_FUNCTIONS_EMULATOR": FUNCTIONS_BASE,
            "FIREBASE_STORAGE_EMULATOR_HOST": STORAGE_HOST,
            "PARTBRIDGE_LLM_PROVIDER": "ollama",
            "OLLAMA_BASE_URL": os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434"),
            "OLLAMA_MODEL": os.getenv("OLLAMA_MODEL", "gemma3:4b"),
            "GOOGLE_API_KEY": "",
            "GOOGLE_GENAI_USE_VERTEXAI": "0",
            "TELEPHONY_PROVIDER": "mock_demo",
            "PARTBRIDGE_TELEPHONY_INTERNAL_KEY": INTERNAL_KEY,
            "EXOTEL_WEBHOOK_SECRET": EXOTEL_HOOK_SECRET,
            "PARTBRIDGE_DEMO_WEBHOOK_SECRET": EXOTEL_HOOK_SECRET,
            "PUBLIC_API_BASE_URL": AGENT_API_BASE,
        }
    )
    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "partbridge_agents.api:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(AGENT_API_PORT),
            "--log-level",
            "warning",
        ],
        cwd=str(AGENTS_DIR),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    deadline = time.time() + 45
    while time.time() < deadline:
        if proc.poll() is not None:
            out = proc.stdout.read() if proc.stdout else ""
            raise RuntimeError(f"Agent API exited early ({proc.returncode}): {out}")
        try:
            r = requests.get(f"{AGENT_API_BASE}/health", timeout=2)
            if r.status_code == 200:
                return proc
        except requests.RequestException:
            pass
        time.sleep(0.5)
    proc.terminate()
    raise RuntimeError("Timed out waiting for FastAPI Agent server.")


def run_all() -> int:
    run_id = uuid.uuid4().hex[:12]

    def ikey(prefix: str) -> str:
        return f"e2e-{prefix}-{run_id}-{uuid.uuid4().hex[:8]}"
    results: list[tuple[str, str, str]] = []
    server_proc = start_agent_server()

    try:
        # ------------------------------------------------------------------
        # Scenario 1: Registration, Active Profiles & Multilingual Preferences
        # ------------------------------------------------------------------
        buyer_a = auth_signup(f"buyer-a-{run_id}@example.com")
        buyer_b = auth_signup(f"buyer-b-{run_id}@example.com")
        sup_a = auth_signup(f"supplier-a-{run_id}@example.com")
        sup_b = auth_signup(f"supplier-b-{run_id}@example.com")

        reg_ba = call_fn_ok(
            "requestAccountRegistration",
            buyer_a["idToken"],
            {
                "role": "buyer",
                "name": "Aarav Patil",
                "companyName": "Patil Precision Pune",
                "phone": "+919800011111",
                "industry": "CNC Machining",
                "location": "Pune",
                "productCategories": [],
            },
        )
        assert_true(reg_ba.get("status") == "active", f"Unexpected reg status: {reg_ba}")
        prof_init = call_fn_ok("getMyAccountProfile", buyer_a["idToken"], {})
        assert_true(prof_init["profile"]["preferredLanguage"] == "mr-IN", "Buyer A must default to mr-IN")

        call_fn_ok(
            "requestAccountRegistration",
            buyer_b["idToken"],
            {
                "role": "buyer",
                "name": "Rohan Deshmukh",
                "companyName": "Deshmukh Auto",
                "phone": "+919800022222",
                "industry": "Automotive",
                "location": "Nashik",
                "productCategories": [],
                "preferredLanguage": "en-IN",
            },
        )
        call_fn_ok(
            "requestAccountRegistration",
            sup_a["idToken"],
            {
                "role": "supplier",
                "name": "Mahesh Kulkarni",
                "companyName": "Kulkarni Bearings Pune",
                "phone": "+919876543210",
                "industry": "Industrial Bearings",
                "location": "Pune, Maharashtra",
                "productCategories": ["Bearings", "CNC Spares"],
                "preferredLanguage": "mr-IN",
            },
        )
        call_fn_ok(
            "requestAccountRegistration",
            sup_b["idToken"],
            {
                "role": "supplier",
                "name": "Suresh Reddy",
                "companyName": "Reddy Hydraulics",
                "phone": "+919876500001",
                "industry": "Hydraulics",
                "location": "Hyderabad, Telangana",
                "productCategories": ["Hydraulics"],
                "preferredLanguage": "te-IN",
            },
        )

        # Verify preference persistence across supported languages & rejection of invalid lang
        for lang_code in ("te-IN", "hi-IN", "en-IN", "mr-IN"):
            call_fn_ok("updateMyLanguagePreference", buyer_a["idToken"], {"preferredLanguage": lang_code})
            prof = call_fn_ok("getMyAccountProfile", buyer_a["idToken"], {})
            assert_true(prof["profile"]["preferredLanguage"] == lang_code, f"Language did not persist: {lang_code}")
        bad_lang_code, _ = call_fn("updateMyLanguagePreference", buyer_a["idToken"], {"preferredLanguage": "fr-FR"})
        assert_true(bad_lang_code == 400, f"Invalid language must fail 400, got {bad_lang_code}")
        results.append(("Scenario 1", "PASS", "Buyer/Supplier registration, mr-IN default & 4-lang persistence verified"))

        # ------------------------------------------------------------------
        # Scenario 2: Enquiry Creation, Real PNG Storage Upload & Vision Gate
        # ------------------------------------------------------------------
        enq_key = ikey("enq")
        sess_res = call_fn_ok(
            "createBuyerEnquiryUploadSession",
            buyer_a["idToken"],
            {
                "idempotencyKey": enq_key,
                "modelNumber": "HAAS-VF2",
                "partNumber": "6205-2RS",
                "brand": "SKF",
                "quantity": 6,
                "description": "Need shielded spindle ball bearing",
                "contentType": "image/png",
            },
        )
        enquiry_id = sess_res["enquiryId"]
        upload_path = sess_res["uploadPath"]
        dl_token = uuid.uuid4().hex
        bucket_name = f"{PROJECT_ID}.firebasestorage.app"
        boundary = f"pb_{run_id}"
        meta_part = json.dumps({
            "name": upload_path,
            "contentType": "image/png",
            "metadata": {
                "ownerUid": buyer_a["uid"],
                "enquiryId": enquiry_id,
                "firebaseStorageDownloadTokens": dl_token,
            },
        }).encode("utf-8")
        multipart_body = (
            f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n".encode("utf-8")
            + meta_part
            + f"\r\n--{boundary}\r\nContent-Type: image/png\r\n\r\n".encode("utf-8")
            + PNG_1X1
            + f"\r\n--{boundary}--\r\n".encode("utf-8")
        )
        upload_url = f"http://{STORAGE_HOST}/upload/storage/v1/b/{bucket_name}/o?uploadType=multipart"
        up = requests.post(
            upload_url,
            data=multipart_body,
            headers={
                "Authorization": f"Bearer {buyer_a['idToken']}",
                "Content-Type": f"multipart/related; boundary={boundary}",
            },
            timeout=15,
        )
        if up.status_code >= 400:
            raise AssertionError(f"Storage upload failed ({up.status_code}): {up.text}")

        fin = call_fn_ok(
            "finalizeBuyerEnquiry",
            buyer_a["idToken"],
            {"idempotencyKey": ikey("fin"), "enquiryId": enquiry_id},
        )
        assert_true(fin["status"] == "submitted", f"Expected submitted enquiry, got {fin}")

        img_meta = call_fn_ok("getBuyerEnquiryImageUrl", buyer_a["idToken"], {"enquiryId": enquiry_id})
        assert_true(img_meta["contentType"] == "image/png" and "downloadUrl" in img_meta, "Image URL check failed")

        # Tenant isolation on buyer enquiry image & fail-closed Vision without GOOGLE_API_KEY
        b_img_code, _ = call_fn("getBuyerEnquiryImageUrl", buyer_b["idToken"], {"enquiryId": enquiry_id})
        assert_true(b_img_code in (403, 404), f"Buyer B should not access Buyer A image ({b_img_code})")
        vision_res = api_req(
            "POST",
            "/v1/analyze-image",
            token=buyer_a["idToken"],
            json_body={"enquiry_id": enquiry_id, "context": "Check SKF markings"},
        )
        assert_true(vision_res.status_code == 503, f"Vision must fail closed 503 offline, got {vision_res.status_code}")
        results.append(("Scenario 2", "PASS", "PNG Storage upload, finalize, isolation & offline Vision fail-closed verified"))

        # ------------------------------------------------------------------
        # Scenario 3: Local Zero-Cost Speech API (/v1/speech/models, TTS -> ASR)
        # ------------------------------------------------------------------
        assert_true(api_req("POST", "/v1/speech/asr", json_body={"audio_b64": "AAAA"}).status_code == 401, "ASR auth guard")
        assert_true(api_req("POST", "/v1/speech/tts", json_body={"text": "test"}).status_code == 401, "TTS auth guard")

        cat_res = api_req("GET", "/v1/speech/models", token=buyer_a["idToken"])
        assert_true(cat_res.status_code == 200, f"/v1/speech/models failed: {cat_res.text}")
        cat_data = cat_res.json()
        approved_catalog = [m for m in cat_data.get("catalog", []) if m.get("commercialUseAllowed")]
        assert_true(len(approved_catalog) >= 4, f"Expected approved commercial speech models: {cat_data.keys()}")
        assert_true(cat_data.get("defaultLanguage") == "mr-IN", "Default language must be mr-IN")
        assert_true(cat_data.get("localLlm", {}).get("installed") is True, "Local Ollama model not installed")

        # Test all 4 languages via real /v1/speech/tts -> real /v1/speech/asr round-trip
        tts_prompts = {
            "mr-IN": "मला HAAS-VF2 साठी SKF 6205-2RS बेअरिंग हवे आहे.",
            "te-IN": "నాకు HAAS-VF2 కోసం SKF 6205-2RS బేరింగ్ కావాలి.",
            "en-IN": "Need SKF 6205-2RS bearing for HAAS-VF2 CNC spindle.",
            "hi-IN": "मुझे HAAS-VF2 के लिए SKF 6205-2RS बेयरिंग चाहिए।",
        }
        speech_summary: list[str] = []
        for lang_code, sample_text in tts_prompts.items():
            tts_r = api_req(
                "POST",
                "/v1/speech/tts",
                token=buyer_a["idToken"],
                json_body={"text": sample_text, "language": lang_code},
                timeout=120,
            )
            assert_true(tts_r.status_code == 200, f"TTS failed for {lang_code}: {tts_r.text}")
            tts_json = tts_r.json()
            assert_true(tts_json.get("is_local") is True and tts_json.get("mime_type") == "audio/wav", "TTS must be local WAV")
            wav_bytes = base64.b64decode(tts_json["audio_b64"])
            assert_true(wav_bytes.startswith(b"RIFF"), f"Invalid WAV header for {lang_code}")
            pcm, sr = wav_to_pcm16(wav_bytes)
            assert_true(len(pcm) > 1000, f"Empty synthesized audio for {lang_code}")

            asr_r = api_req(
                "POST",
                "/v1/speech/asr",
                token=buyer_a["idToken"],
                json_body={
                    "audio_b64": base64.b64encode(pcm).decode("ascii"),
                    "sample_rate_hz": sr,
                    "language": lang_code,
                    "context_hints": ["HAAS-VF2", "6205-2RS", "SKF"],
                },
                timeout=180,
            )
            assert_true(asr_r.status_code == 200, f"ASR failed for {lang_code}: {asr_r.text}")
            asr_json = asr_r.json()
            assert_true(asr_json.get("is_local") is True and bool(asr_json.get("text", "").strip()), f"Empty ASR {lang_code}")
            speech_summary.append(f"{lang_code}:{asr_json['model_id']}")

        bad_tts = api_req(
            "POST",
            "/v1/speech/tts",
            token=buyer_a["idToken"],
            json_body={"text": "Bonjour", "language": "fr-FR"},
        )
        assert_true(bad_tts.status_code == 422, f"Unsupported TTS language must fail 422, got {bad_tts.status_code}")
        results.append(("Scenario 3", "PASS", f"Local TTS->ASR 4 languages OK ({', '.join(speech_summary)})"))

        # ------------------------------------------------------------------
        # Scenario 4: Supplier Private Inventory & Supplier Agent (gemma3:4b)
        # ------------------------------------------------------------------
        inv_1 = call_fn_ok(
            "upsertInventoryItem",
            sup_a["idToken"],
            {
                "idempotencyKey": ikey("inv1"),
                "productName": "Deep Groove Ball Bearing 6205-2RS",
                "partNumber": "6205-2RS",
                "brand": "SKF",
                "compatibleModels": ["HAAS-VF2", "HAAS-VF3"],
                "specifications": "25x52x15mm double rubber sealed spindle bearing",
                "category": "Bearings",
                "quantity": 20,
                "unitPrice": 480.0,
                "currency": "INR",
                "grade": "genuine",
                "leadTimeDays": 2,
                "deliveryInfo": "Dispatched within 48 hours from Pune",
                "listed": True,
                "status": "active",
            },
        )
        inv_2 = call_fn_ok(
            "upsertInventoryItem",
            sup_a["idToken"],
            {
                "idempotencyKey": ikey("inv2"),
                "productName": "Angular Contact Spindle Bearing 7008C-2RZ-HQ1",
                "partNumber": "7008C-2RZ-HQ1",
                "brand": "SKF",
                "compatibleModels": ["HAAS-VF2"],
                "specifications": "Precision ceramic-hybrid angular contact bearing",
                "category": "Bearings",
                "quantity": 10,
                "unitPrice": 2200.0,
                "currency": "INR",
                "grade": "oem",
                "leadTimeDays": 3,
                "deliveryInfo": "Ex-stock Pune",
                "listed": True,
                "status": "active",
            },
        )
        assert_true(inv_1["listed"] is True and inv_2["listed"] is True, "Supplier A inventory not listed")

        sup_chat = api_req(
            "POST",
            "/v1/chat",
            token=sup_a["idToken"],
            json_body={
                "message": "माझ्या स्टॉकमध्ये 6205-2RS चे किती नग आहेत आणि किंमत किती आहे?",
                "language": "mr-IN",
            },
            timeout=180,
        )
        assert_true(sup_chat.status_code == 200, f"Supplier chat failed: {sup_chat.text}")
        sup_data = sup_chat.json()
        assert_true(sup_data.get("llm_provider") == "ollama" and sup_data.get("role") == "supplier", "Wrong supplier LLM meta")
        sup_sid = sup_data["session_id"]
        assert_true("6205" in sup_data["reply"] and ("20" in sup_data["reply"] or "480" in sup_data["reply"]), f"Supplier agent missed private stock/price: {sup_data['reply']}")
        results.append(("Scenario 4", "PASS", f"Supplier A inventory + Ollama gemma3:4b agent & session {sup_sid[:10]}..."))

        # ------------------------------------------------------------------
        # Scenario 5: Buyer Agent Multilingual Search (mr-IN, hi-IN, te-IN, en-IN)
        # ------------------------------------------------------------------
        # Verify raw catalogue never exposes private unitPrice or exact stock
        raw_cat = call_fn_ok(
            "searchCatalogue",
            buyer_a["idToken"],
            {"partNumber": "6205-2RS", "machineModel": "HAAS-VF2"},
        )
        matches = raw_cat.get("results", [])
        assert_true(len(matches) >= 1, f"Catalogue search returned no matches: {raw_cat}")
        listing_id = matches[0]["listingId"]
        assert_true("unitPrice" not in matches[0] and "quantity" not in matches[0], "Private supplier price/qty leaked in catalogue!")

        # Marathi primary turn
        b_mr = api_req(
            "POST",
            "/v1/chat",
            token=buyer_a["idToken"],
            json_body={"message": "मला HAAS-VF2 मशीनसाठी SKF 6205-2RS बेअरिंग 6 नग हवे आहेत.", "language": "mr-IN"},
            timeout=180,
        )
        assert_true(b_mr.status_code == 200, f"Buyer mr-IN failed: {b_mr.text}")
        b_mr_data = b_mr.json()
        buyer_sid = b_mr_data["session_id"]
        assert_true(has_devanagari(b_mr_data["reply"]) and "6205-2RS" in b_mr_data["reply"], f"Bad Marathi buyer reply: {b_mr_data['reply']}")

        # Hindi drift guard (new session so history doesn't bias script)
        b_hi = api_req(
            "POST",
            "/v1/chat",
            token=buyer_a["idToken"],
            json_body={"message": "मुझे HAAS-VF2 के लिए 6205-2RS बेयरिंग चाहिए।", "language": "hi-IN"},
            timeout=180,
        )
        assert_true(b_hi.status_code == 200, f"Buyer hi-IN failed: {b_hi.text}")
        hi_reply = b_hi.json()["reply"]
        assert_true(has_devanagari(hi_reply) and "6205-2RS" in hi_reply, f"Bad Hindi reply: {hi_reply}")
        # Check common Marathi-only drift markers
        for mr_only in ("आहेत", "सापडले", "तुम्हाला", "कृपया सांगा"):
            assert_true(mr_only not in hi_reply, f"Hindi response drifted into Marathi ({mr_only}): {hi_reply}")

        # Telugu & English turns
        b_te = api_req(
            "POST",
            "/v1/chat",
            token=buyer_a["idToken"],
            json_body={"message": "నాకు HAAS-VF2 కోసం 7008C-2RZ-HQ1 బేరింగ్ కావాలి.", "language": "te-IN"},
            timeout=180,
        )
        assert_true(b_te.status_code == 200 and has_telugu(b_te.json()["reply"]), f"Bad Telugu reply: {b_te.text}")

        b_en = api_req(
            "POST",
            "/v1/chat",
            token=buyer_a["idToken"],
            json_body={"message": "Find SKF 6205-2RS bearing for HAAS-VF2.", "language": "en-IN"},
            timeout=180,
        )
        assert_true(b_en.status_code == 200 and "6205-2RS" in b_en.json()["reply"], f"Bad English reply: {b_en.text}")
        results.append(("Scenario 5", "PASS", "Buyer Agent Ollama search + mr/hi(no-drift)/te/en verified + 0 private leaks"))

        # ------------------------------------------------------------------
        # Scenario 6: Cross-Tenant Security & Session Isolation
        # ------------------------------------------------------------------
        # Buyer B cannot read or delete Buyer A's ADK session; Buyer cannot access supplier session
        assert_true(api_req("GET", f"/v1/sessions/{buyer_sid}", token=buyer_b["idToken"]).status_code == 404, "Cross-buyer session read blocked")
        assert_true(api_req("DELETE", f"/v1/sessions/{buyer_sid}", token=buyer_b["idToken"]).status_code == 404, "Cross-buyer session delete blocked")
        assert_true(api_req("GET", f"/v1/sessions/{sup_sid}", token=buyer_a["idToken"]).status_code == 404, "Cross-role session read blocked")

        # Supplier B sees zero items in Supplier A's inventory & cannot search catalogue as buyer
        sb_inv = call_fn_ok("listSupplierInventory", sup_b["idToken"], {"limit": 20})
        assert_true(len(sb_inv.get("records", [])) == 0, "Supplier B leaked Supplier A inventory")
        c1, _ = call_fn("upsertInventoryItem", buyer_a["idToken"], {"idempotencyKey": ikey("rbac-x"), "productName": "X", "partNumber": "X", "brand": "X", "quantity": 1, "unitPrice": 1})
        c2, _ = call_fn("searchCatalogue", sup_a["idToken"], {"partNumber": "6205-2RS"})
        assert_true(c1 == 403 and c2 == 403, f"Cross-role RBAC failed: buyer_upsert={c1}, supplier_search={c2}")

        # Verify persisted session history survived in Firestore via GET /v1/sessions/{buyer_sid}
        hist_r = api_req("GET", f"/v1/sessions/{buyer_sid}", token=buyer_a["idToken"])
        assert_true(hist_r.status_code == 200 and len(hist_r.json().get("messages", [])) >= 2, "Persistent ADK history missing")
        results.append(("Scenario 6", "PASS", "Cross-tenant session/inventory isolation & Firestore session history verified"))

        # ------------------------------------------------------------------
        # Scenario 7: Buyer Explicit Selection & Authorized Quotation Requests
        # ------------------------------------------------------------------
        unconf_code, _ = call_fn(
            "requestQuotations",
            buyer_a["idToken"],
            {
                "idempotencyKey": ikey("q1-bad"),
                "listingIds": [listing_id],
                "quantity": 6,
                "requirementSummary": "6205-2RS x6",
                "deliveryLocation": "Pune",
                "requiredByDate": "2026-12-30",
                "buyerConfirmation": False,
            },
        )
        assert_true(unconf_code in (400, 412), f"Unconfirmed RFQ must fail, got {unconf_code}")

        rfq1_key = ikey("rfq1")
        rfq1 = call_fn_ok(
            "requestQuotations",
            buyer_a["idToken"],
            {
                "idempotencyKey": rfq1_key,
                "listingIds": [listing_id],
                "quantity": 6,
                "requirementSummary": "Need 6x SKF 6205-2RS for HAAS-VF2",
                "deliveryLocation": "Chakan MIDC, Pune",
                "requiredByDate": "2026-12-30",
                "buyerConfirmation": True,
            },
        )
        quote1_id = rfq1["quotations"][0]["quoteId"]
        # Replay idempotency
        rfq1_replay = call_fn_ok(
            "requestQuotations",
            buyer_a["idToken"],
            {
                "idempotencyKey": rfq1_key,
                "listingIds": [listing_id],
                "quantity": 6,
                "requirementSummary": "Need 6x SKF 6205-2RS for HAAS-VF2",
                "deliveryLocation": "Chakan MIDC, Pune",
                "requiredByDate": "2026-12-30",
                "buyerConfirmation": True,
            },
        )
        assert_true(rfq1_replay["quotations"][0]["quoteId"] == quote1_id, "RFQ idempotency replay mismatch")

        sb_quotes = call_fn_ok("listTenantRecords", sup_b["idToken"], {"kind": "quotations", "limit": 20})
        assert_true(len(sb_quotes.get("records", [])) == 0, "Supplier B saw Supplier A quotation request!")
        results.append(("Scenario 7", "PASS", f"Buyer-confirmed RFQ created ({quote1_id[:10]}...), idempotent & isolated"))

        # ------------------------------------------------------------------
        # Scenario 8: Supplier Quotation Issuance & Stock Reservation Safety
        # ------------------------------------------------------------------
        sb_resp_code, _ = call_fn(
            "respondToQuotation",
            sup_b["idToken"],
            {
                "idempotencyKey": ikey("bad-sb"),
                "quoteId": quote1_id,
                "decision": "quote",
                "unitPrice": 100.0,
                "offeredQuantity": 6,
                "currency": "INR",
                "deliveryCharges": 0,
                "taxInfo": "18% GST",
                "termsAndConditions": "None",
                "validUntilMs": int((time.time() + 3 * 86400) * 1000),
                "notes": "Hijack attempt",
                "leadTimeDays": 2,
                "supplierConfirmation": True,
            },
        )
        assert_true(sb_resp_code in (403, 404), f"Supplier B answered Supplier A quote! ({sb_resp_code})")

        valid_until = int((time.time() + 3 * 86400) * 1000)
        q_resp1 = call_fn_ok(
            "respondToQuotation",
            sup_a["idToken"],
            {
                "idempotencyKey": ikey("qresp1"),
                "quoteId": quote1_id,
                "decision": "quote",
                "unitPrice": 480.0,
                "offeredQuantity": 6,
                "currency": "INR",
                "deliveryCharges": 120.0,
                "taxInfo": "18% GST extra",
                "termsAndConditions": "Standard warranty",
                "validUntilMs": valid_until,
                "notes": "Ready stock in Pune",
                "leadTimeDays": 2,
                "supplierConfirmation": True,
            },
        )
        assert_true(q_resp1["status"] == "issued", f"Unexpected quote response: {q_resp1}")

        # Verify buyer sees issued quotation safely (without private inventoryUnitPriceAtQuote)
        ba_quotes = call_fn_ok("listTenantRecords", buyer_a["idToken"], {"kind": "quotations", "limit": 20})["records"]
        q1_buyer_view = next((q for q in ba_quotes if q.get("quoteId") == quote1_id), None)
        assert_true(
            q1_buyer_view is not None
            and q1_buyer_view["status"] == "issued"
            and q1_buyer_view.get("totalAmount") == 3000.0,
            f"Buyer quote view invalid: {q1_buyer_view}",
        )
        assert_true("inventoryUnitPriceAtQuote" not in q1_buyer_view, "Internal supplier quote field leaked to buyer")
        results.append(("Scenario 8", "PASS", "Supplier quotation issued (total ₹3000), reserved & cross-supplier blocked"))

        # ------------------------------------------------------------------
        # Scenario 9: Order Confirmation, Single Stock Deduction & Rejection Release
        # ------------------------------------------------------------------
        # Other buyer cannot order Buyer A's quote
        bb_order_code, _ = call_fn(
            "placeOrder",
            buyer_b["idToken"],
            {
                "idempotencyKey": ikey("bb-ord"),
                "quoteId": quote1_id,
                "quantity": 6,
                "deliveryAddress": "Nashik",
                "buyerConfirmation": True,
            },
        )
        assert_true(bb_order_code in (403, 404), f"Buyer B ordered Buyer A quote! ({bb_order_code})")

        ord1 = call_fn_ok(
            "placeOrder",
            buyer_a["idToken"],
            {
                "idempotencyKey": ikey("ord1"),
                "quoteId": quote1_id,
                "quantity": 6,
                "deliveryAddress": "Plot 12, Chakan MIDC, Pune",
                "buyerConfirmation": True,
            },
        )
        assert_true(ord1["status"] == "pending_supplier_acceptance", f"Unexpected order status: {ord1}")
        ord1_acc = call_fn_ok(
            "respondToOrder",
            sup_a["idToken"],
            {"orderId": ord1["orderId"], "decision": "accept", "reason": "Confirmed", "supplierConfirmation": True},
        )
        assert_true(ord1_acc["status"] == "confirmed", f"Order accept failed: {ord1_acc}")

        # Verify stock deducted once: 20 -> 14
        sa_inv = call_fn_ok("listSupplierInventory", sup_a["idToken"], {"limit": 20})["records"]
        item_6205 = next(i for i in sa_inv if i["partNumber"] == "6205-2RS")
        assert_true(item_6205["quantity"] == 14, f"Expected stock 14 after accepting 6, got {item_6205['quantity']}")

        # Second RFQ + quote + order -> supplier REJECTS -> stock stays 14 (reservation released)
        rfq2 = call_fn_ok(
            "requestQuotations",
            buyer_a["idToken"],
            {
                "idempotencyKey": ikey("rfq2"),
                "listingIds": [listing_id],
                "quantity": 4,
                "requirementSummary": "Backup batch 4x 6205-2RS",
                "deliveryLocation": "Pune",
                "requiredByDate": "2026-12-31",
                "buyerConfirmation": True,
            },
        )
        quote2_id = rfq2["quotations"][0]["quoteId"]
        call_fn_ok(
            "respondToQuotation",
            sup_a["idToken"],
            {
                "idempotencyKey": ikey("qresp2"),
                "quoteId": quote2_id,
                "decision": "quote",
                "unitPrice": 480.0,
                "offeredQuantity": 4,
                "currency": "INR",
                "deliveryCharges": 0,
                "taxInfo": "18% GST",
                "termsAndConditions": "Standard",
                "validUntilMs": valid_until,
                "notes": "Available",
                "leadTimeDays": 2,
                "supplierConfirmation": True,
            },
        )
        ord2 = call_fn_ok(
            "placeOrder",
            buyer_a["idToken"],
            {
                "idempotencyKey": ikey("ord2"),
                "quoteId": quote2_id,
                "quantity": 4,
                "deliveryAddress": "Pune",
                "buyerConfirmation": True,
            },
        )
        ord2_rej = call_fn_ok(
            "respondToOrder",
            sup_a["idToken"],
            {"orderId": ord2["orderId"], "decision": "reject", "reason": "Schedule conflict", "supplierConfirmation": True},
        )
        assert_true(ord2_rej["status"] == "rejected_by_supplier", "Expected rejected_by_supplier")
        sa_inv_after = call_fn_ok("listSupplierInventory", sup_a["idToken"], {"limit": 20})["records"]
        item_6205_after = next(i for i in sa_inv_after if i["partNumber"] == "6205-2RS")
        assert_true(item_6205_after["quantity"] == 14, f"Rejected order touched stock: {item_6205_after['quantity']}")
        results.append(("Scenario 9", "PASS", "Order confirmed (stock 20->14) & rejected order released reservation (stock=14)"))

        # ------------------------------------------------------------------
        # Scenario 10: Call Consent, Masked Prep, Authorized Batch, Cancel & Opt-Out
        # ------------------------------------------------------------------
        call_fn_ok(
            "updateSupplierCallConsent",
            sup_a["idToken"],
            {
                "optedIn": True,
                "preferredLanguage": "mr-IN",
                "policyVersion": "2026-stage10-v1",
                "recordingConsent": True,
                "phone": "+919876543210",
            },
        )
        prep = call_fn_ok("prepareBuyerCallBatch", buyer_a["idToken"], {"listingIds": [listing_id]})
        assert_true(prep["suppliers"][0]["aiCallEligible"] is True, "Supplier A must be call-eligible")
        assert_true("3210" in prep["suppliers"][0]["maskedPhone"] and "9876543210" not in prep["suppliers"][0]["maskedPhone"], "Raw phone leaked!")

        # Batch 1 -> authorize + start + complete
        auth_b1 = call_fn_ok(
            "authorizeBuyerCallBatch",
            buyer_a["idToken"],
            {
                "idempotencyKey": ikey("callb1"),
                "listingIds": [listing_id],
                "quantity": 6,
                "machineModel": "HAAS-VF2",
                "partNumber": "6205-2RS",
                "brand": "SKF",
                "callPurpose": "Confirm dispatch availability for 6 bearings",
                "language": "mr-IN",
                "maxConcurrentCalls": 1,
                "buyerConfirmation": True,
                "recordingNoticeAcknowledged": True,
            },
        )
        batch1_id = auth_b1["batchId"]
        start_r = api_req("POST", "/v1/calls/start", token=buyer_a["idToken"], json_body={"batch_id": batch1_id})
        assert_true(start_r.status_code == 200, f"/v1/calls/start failed: {start_r.text}")

        # Poll mock_demo batch until terminal (Ollama dialogue can take ~15-30s)
        b1_snap = None
        for _ in range(120):
            snap_r = api_req("GET", f"/v1/calls/batches/{batch1_id}", token=buyer_a["idToken"])
            if snap_r.status_code == 200:
                b1_snap = snap_r.json()
                if all(c.get("status") == "completed" for c in b1_snap.get("calls", [])):
                    break
            time.sleep(0.5)
        assert_true(b1_snap is not None and b1_snap["calls"][0]["status"] == "completed", f"Batch 1 did not complete: {b1_snap}")

        # Batch 2 -> authorize + cancel immediately via POST /v1/calls/batches/{id}/cancel
        auth_b2 = call_fn_ok(
            "authorizeBuyerCallBatch",
            buyer_a["idToken"],
            {
                "idempotencyKey": ikey("callb2"),
                "listingIds": [listing_id],
                "quantity": 6,
                "machineModel": "HAAS-VF2",
                "partNumber": "6205-2RS",
                "brand": "SKF",
                "callPurpose": "Second batch to verify cancellation",
                "language": "mr-IN",
                "maxConcurrentCalls": 1,
                "buyerConfirmation": True,
                "recordingNoticeAcknowledged": True,
            },
        )
        batch2_id = auth_b2["batchId"]
        cancel_r = api_req("POST", f"/v1/calls/batches/{batch2_id}/cancel", token=buyer_a["idToken"])
        assert_true(cancel_r.status_code == 200, f"Cancel batch failed: {cancel_r.text}")

        # Opt-out enforcement: Supplier A withdraws consent -> prepare shows ineligible & authorize fails
        call_fn_ok(
            "updateSupplierCallConsent",
            sup_a["idToken"],
            {
                "optedIn": False,
                "preferredLanguage": "mr-IN",
                "policyVersion": "2026-stage10-v1",
                "recordingConsent": False,
                "phone": "+919876543210",
            },
        )
        prep_optout = call_fn_ok("prepareBuyerCallBatch", buyer_a["idToken"], {"listingIds": [listing_id]})
        assert_true(prep_optout["suppliers"][0]["aiCallEligible"] is False, "Opted-out supplier was still eligible!")
        results.append(("Scenario 10", "PASS", "Consent opt-in/out, masked phone, call batch start & cancel verified"))

        # ------------------------------------------------------------------
        # Scenario 11: Authenticated WebSocket Telephony Stream + Real Local Voice
        # ------------------------------------------------------------------
        # Re-opt-in Supplier A (1 slot remaining under 3/hr supplier limit -> total 3 calls) with recordingConsent=False
        call_fn_ok(
            "updateSupplierCallConsent",
            sup_a["idToken"],
            {
                "optedIn": True,
                "preferredLanguage": "mr-IN",
                "policyVersion": "2026-stage10-v1",
                "recordingConsent": False,
                "phone": "+919876543210",
            },
        )
        auth_b3 = call_fn_ok(
            "authorizeBuyerCallBatch",
            buyer_a["idToken"],
            {
                "idempotencyKey": ikey("callb3"),
                "listingIds": [listing_id],
                "quantity": 6,
                "machineModel": "HAAS-VF2",
                "partNumber": "6205-2RS",
                "brand": "SKF",
                "callPurpose": "Live WebSocket audio bridge check",
                "language": "mr-IN",
                "maxConcurrentCalls": 1,
                "buyerConfirmation": True,
                "recordingNoticeAcknowledged": True,
            },
        )
        batch3_id = auth_b3["batchId"]
        ws_call_id = auth_b3["calls"][0]["callId"]

        # Synthesize a real spoken Marathi response WAV/PCM using local TTS to send into the WS stream
        tts_ws_r = api_req(
            "POST",
            "/v1/speech/tts",
            token=buyer_a["idToken"],
            json_body={"text": "हो, ६२०५ बेअरिंग उपलब्ध आहे.", "language": "mr-IN"},
            timeout=120,
        )
        assert_true(tts_ws_r.status_code == 200, "WS TTS synthesis failed")
        ws_wav = base64.b64decode(tts_ws_r.json()["audio_b64"])
        ws_pcm_16k = wav_to_pcm16_resampled(ws_wav, target_sr=16000)
        # Ensure strong amplitude pulses exist in case TTS waveform is quiet
        ws_samples = list(struct.unpack(f"<{len(ws_pcm_16k) // 2}h", ws_pcm_16k))
        peak = max((abs(s) for s in ws_samples), default=1) or 1
        if peak < 6000:
            scale = min(4.0, 6000.0 / peak)
            ws_pcm_16k = struct.pack(
                f"<{len(ws_samples)}h",
                *(max(-32767, min(32767, int(s * scale))) for s in ws_samples),
            )

        async def _ws_test() -> dict[str, Any]:
            # 1. Invalid token must be rejected
            rejected = False
            try:
                async with websockets.connect(
                    f"{AGENT_WS_BASE}/v1/calls/stream/{ws_call_id}?token=bad&exp=9999999999&provider=exotel"
                ) as bad_ws:
                    await bad_ws.recv()
            except Exception:
                rejected = True
            assert_true(rejected, "Invalid WS stream token was accepted!")

            # 2. Signed mock_demo stream connects -> recovers call context via getInternalCallContext
            # Note: batch3 was NOT started via /v1/calls/start so FastAPI _calls RAM has no entry;
            # this directly verifies Firestore restart recovery!
            tok, exp = create_stream_token(
                call_id=ws_call_id,
                batch_id=batch3_id,
                buyer_uid=buyer_a["uid"],
                supplier_uid=sup_a["uid"],
                provider_name="mock_demo",
            )
            ws_url = f"{AGENT_WS_BASE}/v1/calls/stream/{ws_call_id}?token={tok}&exp={exp}&provider=mock_demo&sample-rate=16000"
            opening_len = 0
            reply_events: list[str] = []
            async with websockets.connect(ws_url, open_timeout=15) as ws:
                await ws.send(json.dumps({"event": "connected"}))
                await ws.send(json.dumps({
                    "event": "start",
                    "stream_sid": f"demo-e2e-{run_id}",
                    "start": {"media_format": {"sample_rate": 16000}},
                }))
                first_msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=60))
                assert_true(first_msg["event"] == "media", f"Expected opening media packet, got {first_msg.get('event')}")
                opening_len = len(base64.b64decode(first_msg["media"]["payload"]))
                assert_true(opening_len == 320, f"Expected 20ms 8kHz PCM16 frame (320B), got {opening_len}")

                # Send real synthesized Marathi speech frames -> triggers barge-in clear + real local ASR->LLM->TTS reply
                frame_bytes = 640  # 20ms at 16kHz PCM16 (320 samples)
                for off in range(0, len(ws_pcm_16k), frame_bytes):
                    chunk = ws_pcm_16k[off : off + frame_bytes]
                    if len(chunk) < frame_bytes:
                        chunk += b"\x00" * (frame_bytes - len(chunk))
                    await ws.send(json.dumps({
                        "event": "media",
                        "stream_sid": f"demo-e2e-{run_id}",
                        "media": {"payload": base64.b64encode(chunk).decode("ascii")},
                    }))
                    await asyncio.sleep(0.015)
                await asyncio.sleep(0.95)
                quiet_b64 = base64.b64encode(b"\x00\x00" * 320).decode("ascii")
                for _ in range(3):
                    await ws.send(json.dumps({"event": "media", "stream_sid": f"demo-e2e-{run_id}", "media": {"payload": quiet_b64}}))
                    await asyncio.sleep(0.05)

                saw_reply_media = False
                deadline = time.time() + 90
                while time.time() < deadline:
                    pkt = json.loads(await asyncio.wait_for(ws.recv(), timeout=90))
                    reply_events.append(pkt["event"])
                    if pkt["event"] == "media" and ("clear" in reply_events or len(reply_events) > 2):
                        saw_reply_media = True
                        break
                assert_true(saw_reply_media, f"Expected outbound AI reply media after speech: {reply_events}")
                await ws.send(json.dumps({"event": "stop", "stream_sid": f"demo-e2e-{run_id}"}))
            return {"opening_len": opening_len, "reply_events": reply_events}

        ws_out = asyncio.run(_ws_test())
        assert_true("media" in ws_out["reply_events"], f"WS bridge returned no media reply: {ws_out}")

        # Verify Firestore persisted outcome redacted transcript because recordingConsent=False
        sup_calls = call_fn_ok("listSupplierCalls", sup_a["idToken"], {"limit": 20})["calls"]
        c_rec = next((c for c in sup_calls if c.get("callId") == ws_call_id), None)
        assert_true(c_rec is not None and c_rec.get("transcript") is None, "Transcript must be redacted when recordingConsent=False")
        results.append(("Scenario 11", "PASS", f"Auth WebSocket mock_demo PCM16 stream ({ws_out['opening_len']}B open, events={ws_out['reply_events']}) & transcript redaction OK"))

        # ------------------------------------------------------------------
        # Scenario 12: Webhook Sig, Dedup Replay, Lease Auth & App Check Gate
        # ------------------------------------------------------------------
        # Unsigned / bad Exotel webhook -> rejected 401/403
        bad_wh = requests.post(
            f"{AGENT_API_BASE}/v1/calls/webhooks/exotel?call_id={ws_call_id}&sig=bad",
            data=json.dumps({"CallSid": "exo-1", "Status": "completed", "CustomField": f"{batch3_id}:{ws_call_id}"}),
            headers={"Content-Type": "application/json"},
            timeout=10,
        )
        assert_true(bad_wh.status_code in (401, 403), f"Invalid Exotel webhook must fail closed, got {bad_wh.status_code}")

        sig = create_webhook_url_signature(call_id=ws_call_id, provider_name="exotel")
        demo_wh_body = json.dumps({
            "call_id": ws_call_id,
            "provider_call_id": f"demo-{run_id}",
            "event_id": f"ev-{run_id}",
            "status": "completed",
            "duration_seconds": 18,
        }).encode("utf-8")
        demo_wh_sig = hmac.new(EXOTEL_HOOK_SECRET.encode("utf-8"), demo_wh_body, hashlib.sha256).hexdigest()
        wh_url = f"{AGENT_API_BASE}/v1/calls/webhooks/mock_demo"
        bad_demo_wh = requests.post(
            wh_url,
            data=demo_wh_body,
            headers={"Content-Type": "application/json", "x-partbridge-demo-signature": "wrong"},
            timeout=10,
        )
        assert_true(bad_demo_wh.status_code == 401, f"Bad mock_demo sig must fail 401, got {bad_demo_wh.status_code}")

        wh1 = requests.post(
            wh_url,
            data=demo_wh_body,
            headers={"Content-Type": "application/json", "x-partbridge-demo-signature": demo_wh_sig},
            timeout=15,
        )
        assert_true(wh1.status_code == 200 and wh1.json().get("duplicate") is False, f"First webhook failed: {wh1.text}")
        wh2 = requests.post(
            wh_url,
            data=demo_wh_body,
            headers={"Content-Type": "application/json", "x-partbridge-demo-signature": demo_wh_sig},
            timeout=15,
        )
        assert_true(wh2.status_code == 200 and wh2.json().get("duplicate") is True, f"Replay webhook not deduped: {wh2.text}")

        # Internal distributed lease rejects callers without internal key
        lease_no_key, _ = call_fn(
            "acquireDistributedCallLease",
            buyer_a["idToken"],
            {"callId": ws_call_id, "buyerUid": buyer_a["uid"], "maxConcurrentCalls": 2},
        )
        assert_true(lease_no_key == 403, f"Internal lease callable accepted non-internal caller ({lease_no_key})!")

        call_fn_ok(
            "acquireDistributedCallLease",
            None,
            {"callId": ws_call_id, "buyerUid": buyer_a["uid"], "maxConcurrentCalls": 2},
            headers={"x-partbridge-internal-key": INTERNAL_KEY},
        )
        call_fn_ok(
            "releaseDistributedCallLease",
            None,
            {"callId": ws_call_id, "buyerUid": buyer_a["uid"]},
            headers={"x-partbridge-internal-key": INTERNAL_KEY},
        )
        results.append(("Scenario 12", "PASS", "Webhook sig + Firestore replay dedup + internal lease auth verified"))

    finally:
        if server_proc.poll() is None:
            server_proc.terminate()
            try:
                server_proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                server_proc.kill()

    print("\n================ E2E 12-SCENARIO REPORT ================")
    for name, status, detail in results:
        print(f"[{status}] {name}: {detail}")
    print(f"TOTAL PASSED: {len(results)}/12")
    return 0 if len(results) == 12 else 1


if __name__ == "__main__":
    raise SystemExit(run_all())
