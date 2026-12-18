"""Stage 10.3: Authenticated bidirectional WebSocket audio bridge for PSTN providers."""
from __future__ import annotations

import asyncio
import base64
import json
import logging
import re
import time
from typing import Any, Optional

from fastapi import WebSocket, WebSocketDisconnect

from ..speech import (
    DEFAULT_LANGUAGE,
    MultilingualLocalASRRouter,
    MultilingualLocalTTSRouter,
    normalize_language,
)
from .audio_bridge import (
    RealtimeAudioBridge,
    chunk_exotel_slin_frames,
    chunk_pcm16_frames,
    mulaw_to_pcm16,
    pcm16_to_mulaw,
    resample_pcm16_linear,
)
from .call_events import TERMINAL_CALL_STATUSES
from .call_manager import CallManager
from .call_security import verify_stream_token
from .voice_agent import CallQuoteExtract, MediaStreamSession, SupplierCallingAgent

logger = logging.getLogger("partbridge.telephony.stream")
_CALL_ID_RE = re.compile(r"^[a-f0-9]{32}$")
_MAX_SESSION_SEC = 900.0  # 15 minutes hard ceiling per supplier availability call
_ACTIVE_STREAM_CALLS: set[str] = set()


def _encode_outbound_frames(
    pcm_frames_tel: list[bytes],
    *,
    provider_name: str,
    stream_sid: str,
) -> list[dict[str, Any]]:
    """Convert synthesized telephony PCM16 frames into provider-specific JSON media packets."""
    raw_pcm = b"".join(pcm_frames_tel)
    if not raw_pcm:
        return []

    if provider_name == "twilio":
        mulaw_bytes = pcm16_to_mulaw(raw_pcm)
        chunks = [mulaw_bytes[i:i + 160] for i in range(0, len(mulaw_bytes), 160)]
        return [
            {
                "event": "media",
                "streamSid": stream_sid,
                "media": {"payload": base64.b64encode(c).decode("ascii")},
            }
            for c in chunks
            if c
        ]

    if provider_name == "exotel":
        slin_chunks = chunk_exotel_slin_frames(raw_pcm, chunk_bytes=3200)
        return [
            {
                "event": "media",
                "stream_sid": stream_sid,
                "media": {"payload": base64.b64encode(c).decode("ascii")},
            }
            for c in slin_chunks
        ]

    # Generic / mock_demo PCM16 stream
    return [
        {
            "event": "media",
            "stream_sid": stream_sid,
            "media": {"payload": base64.b64encode(c).decode("ascii")},
        }
        for c in chunk_pcm16_frames(raw_pcm, sample_rate_hz=8000, frame_ms=20)
        if c
    ]


def _decode_inbound_audio(payload_b64: str, *, provider_name: str) -> bytes:
    """Decode base64 telephony payload into PCM16 bytes without logging audio contents."""
    if not payload_b64 or len(payload_b64) > 262_144:
        return b""
    try:
        raw = base64.b64decode(payload_b64, validate=True)
    except Exception:
        return b""
    if provider_name == "twilio":
        return mulaw_to_pcm16(raw)
    if len(raw) % 2 == 1:
        raw = raw[:-1]
    return raw


def _clear_event_payload(provider_name: str, stream_sid: str) -> dict[str, Any]:
    if provider_name == "twilio":
        return {"event": "clear", "streamSid": stream_sid}
    return {"event": "clear", "stream_sid": stream_sid}


async def handle_telephony_websocket(
    websocket: WebSocket,
    call_id: str,
    call_manager: CallManager,
    *,
    asr_router: Optional[MultilingualLocalASRRouter] = None,
    tts_router: Optional[MultilingualLocalTTSRouter] = None,
    voice_agent: Optional[SupplierCallingAgent] = None,
    silence_timeout_sec: float = 8.0,
    silence_hangover_sec: float = 0.6,
    frame_pace_sec: float = 0.01,
) -> None:
    """Authenticate and bridge live bidirectional telephony WebSocket audio to local AI models."""
    if not _CALL_ID_RE.match(call_id):
        await websocket.close(code=1008)
        return

    qp = websocket.query_params
    token = (qp.get("token") or websocket.headers.get("x-partbridge-stream-token") or "").strip()
    exp_raw = (qp.get("exp") or websocket.headers.get("x-partbridge-stream-exp") or "0").strip()
    try:
        exp = int(exp_raw)
    except ValueError:
        await websocket.close(code=1008)
        return

    ctx = await call_manager.get_call_context_for_stream(call_id)
    if not ctx:
        await websocket.close(code=1008)
        return
    if ctx.get("status") in TERMINAL_CALL_STATUSES or not ctx.get("optedIn", True):
        await websocket.close(code=1008)
        return

    provider_name = (qp.get("provider") or ctx.get("mode") or call_manager.provider.provider_name).strip().lower()
    if provider_name != str(ctx.get("mode") or provider_name).lower():
        await websocket.close(code=1008)
        return

    if not verify_stream_token(
        token=token,
        call_id=call_id,
        batch_id=str(ctx.get("batchId") or ""),
        buyer_uid=str(ctx.get("buyerUid") or ""),
        supplier_uid=str(ctx.get("supplierUid") or ""),
        provider_name=provider_name,
        exp=exp,
    ):
        await websocket.close(code=1008)
        return

    if call_id in _ACTIVE_STREAM_CALLS:
        await websocket.close(code=1008)
        return
    _ACTIVE_STREAM_CALLS.add(call_id)

    await websocket.accept()

    language = normalize_language(ctx.get("language"), fallback=DEFAULT_LANGUAGE)
    sample_rate_raw = qp.get("sample-rate") or ("16000" if provider_name == "exotel" else "8000")
    try:
        sample_rate_hz = int(sample_rate_raw)
    except ValueError:
        sample_rate_hz = 8000
    if sample_rate_hz not in (8000, 16000):
        sample_rate_hz = 8000

    asr_provider = (asr_router or MultilingualLocalASRRouter()).select_provider(language)
    tts_provider = (tts_router or MultilingualLocalTTSRouter()).select_provider(language)
    agent = voice_agent or call_manager.voice_agent

    session = MediaStreamSession(
        call_id=call_id,
        batch_id=str(ctx.get("batchId") or ""),
        buyer_uid=str(ctx.get("buyerUid") or ""),
        supplier_uid=str(ctx.get("supplierUid") or ""),
        provider_name=provider_name,
        session_id=str(ctx.get("sessionId") or f"call_{call_id[:16]}"),
        language=language,
        sample_rate_hz=sample_rate_hz,
        encoding="mulaw" if provider_name == "twilio" else "pcm16",
        silence_timeout_sec=silence_timeout_sec,
        recording_consent=bool(ctx.get("recordingConsent")),
    )

    started_at = time.monotonic()
    last_activity = started_at
    should_end = False
    opt_out_requested = False
    silence_prompts_sent = 0
    send_task: Optional[asyncio.Task[None]] = None
    send_lock = asyncio.Lock()
    barge_in_flag = False

    def _on_barge_in() -> None:
        nonlocal barge_in_flag
        barge_in_flag = True
        session.barge_in_count += 1

    def _reply_turn(recognized_text: str, lang: str) -> str:
        nonlocal should_end, opt_out_requested
        clean = (recognized_text or "").strip()
        if clean:
            session.transcript_turns.append({"speaker": "supplier", "text": clean})
        res = agent.generate_next_turn(
            part_name=str(ctx.get("productName") or "Spare Part"),
            part_number=str(ctx.get("partNumber") or ""),
            brand=str(ctx.get("brand") or ""),
            machine_model=str(ctx.get("machineModel") or ""),
            quantity=int(ctx.get("quantity") or 1),
            language=lang,
            conversation_turns=session.transcript_turns,
        )
        reply_txt = str(res.get("reply") or "").strip()
        if res.get("should_end"):
            should_end = True
        if res.get("opt_out_requested"):
            opt_out_requested = True
            should_end = True
        if reply_txt:
            session.transcript_turns.append({"speaker": "ai", "text": reply_txt})
            session.turns_completed += 1
        return reply_txt

    hints = [str(v) for v in (ctx.get("partNumber"), ctx.get("brand"), ctx.get("machineModel")) if v]
    bridge = RealtimeAudioBridge(
        call_id=call_id,
        asr_provider=asr_provider,
        tts_provider=tts_provider,
        reply_fn=_reply_turn,
        language=language,
        session_id=session.session_id,
        context_hints=hints or None,
        telephony_sample_rate_hz=sample_rate_hz,
        asr_sample_rate_hz=16000,
        silence_hangover_sec=silence_hangover_sec,
        barge_in_enabled=True,
        on_barge_in=_on_barge_in,
    )

    async def _cancel_outbound_audio(*, send_clear: bool = False) -> None:
        nonlocal send_task, barge_in_flag
        barge_in_flag = False
        was_running = send_task is not None and not send_task.done()
        if was_running and send_task is not None:
            send_task.cancel()
            try:
                await send_task
            except asyncio.CancelledError:
                pass
            except Exception:
                pass
        send_task = None
        bridge.mark_ai_finished()
        if (send_clear or was_running) and session.stream_sid:
            async with send_lock:
                await websocket.send_json(_clear_event_payload(provider_name, session.stream_sid))

    async def _stream_outbound(frames_tel: list[bytes]) -> None:
        packets = _encode_outbound_frames(
            frames_tel,
            provider_name=provider_name,
            stream_sid=session.stream_sid,
        )
        try:
            for pkt in packets:
                async with send_lock:
                    await websocket.send_json(pkt)
                if frame_pace_sec > 0:
                    await asyncio.sleep(frame_pace_sec)
        except asyncio.CancelledError:
            raise
        finally:
            bridge.mark_ai_finished()

    async def _speak_text(text: str) -> None:
        nonlocal send_task
        await _cancel_outbound_audio()
        _, frames = await asyncio.to_thread(bridge.synthesize_for_telephony, text)
        send_task = asyncio.create_task(_stream_outbound(frames))

    logger.info("Stream connected call=%s provider=%s sr=%d", call_id[:8], provider_name, sample_rate_hz)

    try:
        while session.active:
            if (time.monotonic() - started_at) > _MAX_SESSION_SEC:
                should_end = True
                break

            try:
                raw_msg = await asyncio.wait_for(websocket.receive_text(), timeout=min(1.0, silence_timeout_sec))
            except asyncio.TimeoutError:
                now = time.monotonic()
                if (now - last_activity) >= silence_timeout_sec:
                    if silence_prompts_sent == 0 and not should_end:
                        silence_prompts_sent += 1
                        last_activity = now
                        prompt_line = {
                            "mr-IN": "हॅलो, आपण लाईनवर आहात का? कृपया उपलब्धतेबद्दल माहिती द्या.",
                            "te-IN": "హలో, మీరు లైన్‌లో ఉన్నారా? దయచేసి స్టాక్ వివరాలు చెప్పండి.",
                            "hi-IN": "हेलो, क्या आप लाइन पर हैं? कृपया उपलब्धता बताएं।",
                        }.get(language, "Hello, are you still on the line? Please confirm availability.")
                        session.transcript_turns.append({"speaker": "ai", "text": prompt_line})
                        try:
                            await _speak_text(prompt_line)
                        except Exception:
                            should_end = True
                            break
                    else:
                        should_end = True
                        break
                continue

            try:
                msg = json.loads(raw_msg)
            except ValueError:
                continue

            event_type = str(msg.get("event") or "").lower()

            if event_type == "connected":
                continue

            if event_type == "start":
                start_obj = msg.get("start") or {}
                session.stream_sid = str(
                    msg.get("stream_sid")
                    or msg.get("streamSid")
                    or start_obj.get("streamSid")
                    or start_obj.get("stream_sid")
                    or call_id
                )
                fmt = start_obj.get("media_format") or start_obj.get("mediaFormat") or {}
                sr_val = fmt.get("sample_rate") or fmt.get("sampleRate")
                if isinstance(sr_val, int) and sr_val in (8000, 16000):
                    sample_rate_hz = sr_val
                    bridge.telephony_sample_rate_hz = sr_val
                    session.sample_rate_hz = sr_val

                opening = agent.opening_prompt(
                    part_name=str(ctx.get("productName") or "Spare Part"),
                    part_number=str(ctx.get("partNumber") or ""),
                    brand=str(ctx.get("brand") or ""),
                    quantity=int(ctx.get("quantity") or 1),
                    language=language,
                )
                session.transcript_turns.append({"speaker": "ai", "text": opening})
                await _speak_text(opening)
                last_activity = time.monotonic()
                continue

            if event_type == "media":
                media_obj = msg.get("media") or {}
                payload_b64 = str(media_obj.get("payload") or "")
                pcm_frame = _decode_inbound_audio(payload_b64, provider_name=provider_name)
                if not pcm_frame:
                    continue
                if sample_rate_hz != bridge.telephony_sample_rate_hz:
                    pcm_frame = resample_pcm16_linear(pcm_frame, sample_rate_hz, bridge.telephony_sample_rate_hz)

                turn_res = await asyncio.to_thread(bridge.push_telephony_frame, pcm_frame)
                if barge_in_flag:
                    await _cancel_outbound_audio(send_clear=True)
                    last_activity = time.monotonic()

                if turn_res is not None:
                    last_activity = time.monotonic()
                    silence_prompts_sent = 0
                    await _cancel_outbound_audio(send_clear=False)
                    send_task = asyncio.create_task(_stream_outbound(turn_res.telephony_frames_8k))
                    if should_end:
                        await send_task
                        break
                continue

            if event_type == "dtmf":
                digit = str((msg.get("dtmf") or {}).get("digit") or "")
                if digit == "9":
                    opt_out_requested = True
                    should_end = True
                    session.transcript_turns.append({"speaker": "supplier", "text": "do not call"})
                    break
                continue

            if event_type == "clear":
                await _cancel_outbound_audio()
                continue

            if event_type == "stop":
                # Flush any buffered speech before shutting down cleanly
                if len(bridge._rx_buffer) >= 320:
                    try:
                        await asyncio.to_thread(bridge.flush_utterance)
                    except Exception:
                        pass
                break

    except WebSocketDisconnect:
        logger.info("Stream disconnected call=%s", call_id[:8])
    except Exception as exc:
        logger.warning("Stream error call=%s err=%s", call_id[:8], type(exc).__name__)
    finally:
        _ACTIVE_STREAM_CALLS.discard(call_id)
        session.active = False
        if send_task is not None and not send_task.done():
            send_task.cancel()
        duration_sec = max(1, int(round(time.monotonic() - started_at)))

        try:
            extract = await asyncio.to_thread(
                agent.extract_call_summary,
                turns=session.transcript_turns,
                language=language,
            )
        except Exception:
            extract = CallQuoteExtract(
                availability="unknown",
                opt_out_requested=opt_out_requested,
                call_summary="Call ended. Review details before issuing a formal quotation.",
            )
        if opt_out_requested:
            extract.opt_out_requested = True

        transcript_str = (
            "\n".join(
                f"{'AI' if t['speaker'] == 'ai' else 'Supplier'}: {t['text']}"
                for t in session.transcript_turns
            )
            if session.recording_consent and session.transcript_turns
            else None
        )

        await call_manager.persist_stream_outcome(
            call_id=call_id,
            batch_id=session.batch_id,
            session_id=session.session_id or "",
            buyer_uid=session.buyer_uid,
            provider_name=provider_name,
            status="completed",
            duration_seconds=duration_sec,
            transcript=transcript_str,
            extract=extract,
            recording_consent=session.recording_consent,
        )
        try:
            await websocket.close()
        except Exception:
            pass
