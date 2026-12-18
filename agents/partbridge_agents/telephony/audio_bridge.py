"""Stage 10.3 Preparation: Two-way real-time PCM audio bridge contract (offline/zero-cost).

Connects streamed telephony PCM16 audio frames <-> LanguageManager <-> local ASRProvider
<-> SupplierCallingAgent / LocalLLMProvider <-> local TTSProvider without initiating
real PSTN phone calls or touching paid telephony services.
"""
from __future__ import annotations

import inspect
import math
import struct
import time
from dataclasses import dataclass, field
from typing import Callable, Optional

from ..speech.asr_base import ASRProvider, ASRResult
from ..speech.language_manager import DEFAULT_LANGUAGE, LanguageCode, normalize_language
from ..speech.tts_base import TTSProvider, TTSResult


def _pcm16_rms(pcm_bytes: bytes) -> float:
    if len(pcm_bytes) < 2:
        return 0.0
    count = len(pcm_bytes) // 2
    samples = struct.unpack(f"<{count}h", pcm_bytes[:count * 2])
    sq_sum = sum(s * s for s in samples)
    return math.sqrt(sq_sum / max(count, 1))


def _lowpass_antialias(samples: tuple[int, ...], cutoff_ratio: float) -> list[float]:
    """Zero-dependency 7-tap Hamming-windowed sinc low-pass filter preventing downsampling aliasing."""
    n = len(samples)
    if n < 7 or cutoff_ratio >= 0.49:
        return [float(s) for s in samples]
    fc = max(0.05, min(0.45, cutoff_ratio))
    # Compute normalized 7-tap symmetric FIR kernel (-3..+3)
    weights: list[float] = []
    for k in range(-3, 4):
        if k == 0:
            sinc = 2.0 * fc
        else:
            sinc = math.sin(2.0 * math.pi * fc * k) / (math.pi * k)
        win = 0.54 - 0.46 * math.cos(2.0 * math.pi * (k + 3) / 6.0)
        weights.append(sinc * win)
    w_sum = sum(weights) or 1.0
    kernel = [w / w_sum for w in weights]

    out: list[float] = []
    for i in range(n):
        acc = 0.0
        for tap_idx, w in enumerate(kernel):
            idx = i + tap_idx - 3
            if idx < 0:
                idx = 0
            elif idx >= n:
                idx = n - 1
            acc += samples[idx] * w
        out.append(acc)
    return out


def resample_pcm16_linear(pcm_bytes: bytes, src_rate: int, dst_rate: int) -> bytes:
    """Zero-dependency anti-aliased linear resampler preparing 8kHz/16kHz telephony audio frames."""
    if src_rate == dst_rate or len(pcm_bytes) < 4:
        return pcm_bytes
    count = len(pcm_bytes) // 2
    samples = struct.unpack(f"<{count}h", pcm_bytes[:count * 2])
    filtered: tuple[int, ...] | list[float] = (
        _lowpass_antialias(samples, 0.45 * (dst_rate / src_rate))
        if dst_rate < src_rate
        else samples
    )
    out_len = max(1, int(round(count * (dst_rate / src_rate))))
    out: list[int] = []
    scale = (count - 1) / max(out_len - 1, 1)
    for i in range(out_len):
        pos = i * scale
        lo = int(pos)
        hi = min(lo + 1, count - 1)
        frac = pos - lo
        val = int(round(filtered[lo] * (1.0 - frac) + filtered[hi] * frac))
        out.append(max(-32768, min(32767, val)))
    return struct.pack(f"<{out_len}h", *out)


def chunk_pcm16_frames(pcm_bytes: bytes, *, sample_rate_hz: int = 8000, frame_ms: int = 20) -> list[bytes]:
    """Slice synthesized speech into fixed 20ms telephony WebSocket frames."""
    bytes_per_frame = max(2, int(sample_rate_hz * (frame_ms / 1000.0)) * 2)
    return [pcm_bytes[i:i + bytes_per_frame] for i in range(0, len(pcm_bytes), bytes_per_frame)]


def chunk_exotel_slin_frames(pcm_bytes: bytes, *, chunk_bytes: int = 3200) -> list[bytes]:
    """Slice raw/slin PCM16 into Exotel AgentStream chunks (3.2 KB-100 KB, strict 320-byte multiples)."""
    if not pcm_bytes:
        return []
    aligned = max(3200, min(99840, (int(chunk_bytes) // 320) * 320))
    frames: list[bytes] = []
    for i in range(0, len(pcm_bytes), aligned):
        chunk = pcm_bytes[i:i + aligned]
        if len(chunk) < 3200:
            chunk = chunk + b"\x00" * (3200 - len(chunk))
        elif len(chunk) % 320 != 0:
            rem = 320 - (len(chunk) % 320)
            chunk = chunk + b"\x00" * rem
        frames.append(chunk)
    return frames


_MULAW_BIAS = 0x84
_MULAW_CLIP = 32635


def _linear_sample_to_mulaw(sample: int) -> int:
    sign = 0x80 if sample < 0 else 0
    if sample < 0:
        sample = -sample
    if sample > _MULAW_CLIP:
        sample = _MULAW_CLIP
    sample += _MULAW_BIAS
    exponent = 7
    mask = 0x4000
    while exponent > 0 and (sample & mask) == 0:
        exponent -= 1
        mask >>= 1
    mantissa = (sample >> (exponent + 3)) & 0x0F
    return (~(sign | (exponent << 4) | mantissa)) & 0xFF


def _mulaw_byte_to_linear(u_val: int) -> int:
    u_val = (~u_val) & 0xFF
    sign = u_val & 0x80
    exponent = (u_val >> 4) & 0x07
    mantissa = u_val & 0x0F
    sample = ((mantissa << 3) + _MULAW_BIAS) << exponent
    sample -= _MULAW_BIAS
    return -sample if sign else sample


_MULAW_DECODE_TABLE = tuple(_mulaw_byte_to_linear(i) for i in range(256))


def mulaw_to_pcm16(mulaw_bytes: bytes) -> bytes:
    """Decode 8kHz G.711 mu-law bytes into 16-bit signed little-endian PCM."""
    if not mulaw_bytes:
        return b""
    samples = [_MULAW_DECODE_TABLE[b] for b in mulaw_bytes]
    return struct.pack(f"<{len(samples)}h", *samples)


def pcm16_to_mulaw(pcm_bytes: bytes) -> bytes:
    """Encode 16-bit signed little-endian PCM into 8kHz G.711 mu-law bytes."""
    count = len(pcm_bytes) // 2
    if count == 0:
        return b""
    samples = struct.unpack(f"<{count}h", pcm_bytes[:count * 2])
    return bytes(_linear_sample_to_mulaw(s) for s in samples)


@dataclass
class AudioBridgeTurnResult:
    recognized: ASRResult
    reply_text: str
    synthesized: TTSResult
    telephony_frames_8k: list[bytes]
    total_latency_ms: float
    session_id: Optional[str] = None


@dataclass
class RealtimeAudioBridge:
    """Provider-independent bidirectional audio bridge ready for Stage 10.3 PSTN WebSockets."""

    call_id: str
    asr_provider: ASRProvider
    tts_provider: TTSProvider
    reply_fn: Callable[[str, LanguageCode], str]
    language: LanguageCode = DEFAULT_LANGUAGE
    session_id: Optional[str] = None
    context_hints: Optional[list[str]] = None
    compare_candidates: bool = False
    telephony_sample_rate_hz: int = 8000
    asr_sample_rate_hz: int = 16000
    silence_rms_threshold: float = 250.0
    silence_hangover_sec: float = 0.7
    barge_in_enabled: bool = True
    max_rx_bytes: int = 640_000
    on_barge_in: Optional[Callable[[], None]] = None
    _rx_buffer: bytearray = field(default_factory=bytearray)
    _speech_detected: bool = False
    _last_voice_ts: float = 0.0
    _ai_speaking: bool = False
    barge_in_count: int = 0

    def __post_init__(self) -> None:
        self.language = normalize_language(self.language, fallback=DEFAULT_LANGUAGE)

    def mark_ai_finished(self) -> None:
        self._ai_speaking = False

    def synthesize_for_telephony(self, text: str) -> tuple[TTSResult, list[bytes]]:
        """Synthesize text via local TTS and resample to telephony_sample_rate_hz."""
        self._ai_speaking = True
        synthesized = self.tts_provider.synthesize_pcm(text, language=self.language)
        pcm_tel = resample_pcm16_linear(
            synthesized.audio_bytes,
            synthesized.sample_rate_hz,
            self.telephony_sample_rate_hz,
        )
        frames = chunk_pcm16_frames(pcm_tel, sample_rate_hz=self.telephony_sample_rate_hz, frame_ms=20)
        return synthesized, frames

    def push_telephony_frame(self, pcm_frame: bytes) -> Optional[AudioBridgeTurnResult]:
        """Accept incoming telephony PCM16 frame; detect barge-in and utterance end cleanly."""
        if not pcm_frame:
            return None
        rms = _pcm16_rms(pcm_frame)
        now = time.monotonic()

        if rms >= self.silence_rms_threshold:
            if self._ai_speaking and self.barge_in_enabled:
                self._ai_speaking = False
                self.barge_in_count += 1
                if self.on_barge_in is not None:
                    self.on_barge_in()
            self._speech_detected = True
            self._last_voice_ts = now
            if len(self._rx_buffer) + len(pcm_frame) <= self.max_rx_bytes:
                self._rx_buffer.extend(pcm_frame)
            return None

        if self._speech_detected:
            if len(self._rx_buffer) + len(pcm_frame) <= self.max_rx_bytes:
                self._rx_buffer.extend(pcm_frame)
            if (now - self._last_voice_ts) >= self.silence_hangover_sec or len(self._rx_buffer) >= self.max_rx_bytes:
                return self.flush_utterance()
        return None

    def flush_utterance(self) -> Optional[AudioBridgeTurnResult]:
        """Run queued utterance through ASR -> Dialogue Brain -> TTS -> telephony chunks."""
        if not self._rx_buffer:
            self._speech_detected = False
            return None

        t0 = time.perf_counter()
        raw_rx = bytes(self._rx_buffer)
        self._rx_buffer.clear()
        self._speech_detected = False

        pcm_16k = resample_pcm16_linear(raw_rx, self.telephony_sample_rate_hz, self.asr_sample_rate_hz)
        asr_kwargs: dict[str, object] = {
            "sample_rate_hz": self.asr_sample_rate_hz,
            "language": self.language,
        }
        sig = inspect.signature(self.asr_provider.transcribe_pcm)
        if self.context_hints and "context_hints" in sig.parameters:
            asr_kwargs["context_hints"] = list(self.context_hints)
        if self.compare_candidates and "compare_candidates" in sig.parameters:
            asr_kwargs["compare_candidates"] = True
        recognized = self.asr_provider.transcribe_pcm(pcm_16k, **asr_kwargs)  # type: ignore[arg-type]
        if recognized.needs_confirmation and recognized.confirmation_prompt and not recognized.text:
            reply_text = recognized.confirmation_prompt
        else:
            reply_text = self.reply_fn(recognized.text, self.language)
            if recognized.needs_confirmation and recognized.confirmation_prompt:
                reply_text = f"{recognized.confirmation_prompt} {reply_text}".strip()
        synthesized, frames = self.synthesize_for_telephony(reply_text)
        return AudioBridgeTurnResult(
            recognized=recognized,
            reply_text=reply_text,
            synthesized=synthesized,
            telephony_frames_8k=frames,
            total_latency_ms=round((time.perf_counter() - t0) * 1000, 1),
            session_id=self.session_id,
        )
