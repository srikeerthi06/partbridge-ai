"""Isolated local ASR & TTS runtime executed inside agents/.venv-voice (zero paid APIs).

Uses:
- ASR: IndicConformer-600M INT8 ONNX (MIT) for mr-IN/te-IN/hi-IN + Faster-Whisper-small (MIT) for en-IN/mixed.
- TTS: Piper VITS ONNX (CC-BY-SA-4.0 mr_IN, CC-BY-4.0 te_IN/en_GB) + Kokoro-INT8 ONNX (Apache-2.0 hi_IN)
       with espeak-ng.dll IPA phonemization via pure ONNX Runtime (CPU, 0 MB GPU VRAM).
"""
from __future__ import annotations

import argparse
import base64
import ctypes
import gc
import json
import os
import re
import sys
import threading
import time
import unicodedata
import wave
from pathlib import Path
from typing import Any, Optional

import numpy as np
import onnxruntime as ort
import psutil
from faster_whisper import WhisperModel
from scipy.signal import resample_poly

AGENTS_DIR = Path(__file__).resolve().parents[2]
MODELS_DIR = AGENTS_DIR / "models"
BIN_PIPER_DIR = AGENTS_DIR / "bin" / "piper"

_ESPEAK_LOCK = threading.Lock()
_LANG_TAG_RE = re.compile(r"\([a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{1,8})*\)")


def _default_ic_dir() -> Path:
    env = os.getenv("INDIC_CONFORMER_MODEL_DIR", "").strip()
    return Path(env) if env else (MODELS_DIR / "asr" / "indic-conformer-onnx")


def _default_fw_dir() -> Path:
    env = os.getenv("WHISPER_MODEL_DIR", "").strip()
    return Path(env) if env else (MODELS_DIR / "asr" / "faster-whisper-small")


def _default_kokoro_dir() -> Path:
    env = os.getenv("KOKORO_TTS_DIR", "").strip()
    return Path(env) if env else (MODELS_DIR / "tts" / "kokoro-int8")


def _default_piper_dir(lang: str) -> Path:
    env_map = {
        "mr-IN": os.getenv("PIPER_MR_DIR", "").strip(),
        "te-IN": os.getenv("PIPER_TE_DIR", "").strip(),
        "en-IN": os.getenv("PIPER_EN_DIR", "").strip(),
    }
    if env_map.get(lang):
        return Path(env_map[lang])
    folder_map = {
        "mr-IN": "mr_IN-google-medium",
        "te-IN": "te_IN-padmavathi-medium",
        "en-IN": "en_GB-cori-medium",
    }
    return MODELS_DIR / "tts" / folder_map.get(lang, "")


def _float_to_pcm16_bytes(samples: np.ndarray) -> bytes:
    arr = np.asarray(samples, dtype=np.float32)
    arr = np.clip(arr, -1.0, 1.0)
    return (arr * 32767.0).astype("<i2").tobytes()


def _pcm16_bytes_to_float(pcm_bytes: bytes) -> np.ndarray:
    if not pcm_bytes:
        return np.zeros(0, dtype=np.float32)
    return np.frombuffer(pcm_bytes, dtype="<i2").astype(np.float32) / 32768.0


def resample_audio(samples: np.ndarray, orig_sr: int, target_sr: int) -> np.ndarray:
    if orig_sr == target_sr or len(samples) == 0:
        return samples.astype(np.float32)
    gcd = int(np.gcd(orig_sr, target_sr))
    up = target_sr // gcd
    down = orig_sr // gcd
    return resample_poly(samples, up, down).astype(np.float32)


def _memory_snapshot() -> dict[str, Any]:
    proc = psutil.Process(os.getpid())
    vm = psutil.virtual_memory()
    return {
        "worker_rss_mb": round(proc.memory_info().rss / (1024 * 1024), 1),
        "system_ram_used_gb": round(vm.used / (1024 ** 3), 2),
        "system_ram_available_gb": round(vm.available / (1024 ** 3), 2),
    }


class _EspeakPhonemizer:
    """Thread-safe wrapper around espeak-ng.dll for Marathi, Telugu, Hindi, and English IPA."""

    def __init__(self) -> None:
        dll_path = BIN_PIPER_DIR / "espeak-ng.dll"
        data_dir = BIN_PIPER_DIR / "espeak-ng-data"
        if not dll_path.exists() or not data_dir.exists():
            raise FileNotFoundError(f"espeak-ng runtime missing under {BIN_PIPER_DIR}")
        self._dll = ctypes.CDLL(str(dll_path))
        self._dll.espeak_Initialize.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_char_p, ctypes.c_int]
        self._dll.espeak_Initialize.restype = ctypes.c_int
        self._dll.espeak_SetVoiceByName.argtypes = [ctypes.c_char_p]
        self._dll.espeak_SetVoiceByName.restype = ctypes.c_int
        self._dll.espeak_TextToPhonemes.argtypes = [ctypes.POINTER(ctypes.c_void_p), ctypes.c_int, ctypes.c_int]
        self._dll.espeak_TextToPhonemes.restype = ctypes.c_char_p
        sr = self._dll.espeak_Initialize(2, 0, str(data_dir).encode("utf-8"), 0)
        if sr <= 0:
            raise RuntimeError("Failed to initialize espeak-ng.dll.")

    def text_to_ipa(self, text: str, voice_name: str) -> str:
        clean = (text or "").strip()
        if not clean:
            return ""
        with _ESPEAK_LOCK:
            rc = self._dll.espeak_SetVoiceByName(voice_name.encode("utf-8"))
            if rc != 0 and "-" in voice_name:
                self._dll.espeak_SetVoiceByName(voice_name.split("-", 1)[0].encode("utf-8"))
            buf = ctypes.create_string_buffer(clean.encode("utf-8"))
            ptr = ctypes.c_void_p(ctypes.addressof(buf))
            chunks: list[str] = []
            while ptr.value:
                res = self._dll.espeak_TextToPhonemes(ctypes.byref(ptr), 1, 2)
                if not res:
                    break
                chunks.append(res.decode("utf-8", errors="ignore"))
        joined = " ".join(chunks)
        joined = _LANG_TAG_RE.sub("", joined)
        return re.sub(r"\s+", " ", joined).strip()


class _PiperOnnxVoice:
    """Direct ONNX Runtime VITS synthesizer matching Piper phoneme_id_map (handles multi-char diphthongs)."""

    def __init__(self, model_dir: Path, espeak: _EspeakPhonemizer) -> None:
        onnx_files = list(model_dir.glob("*.onnx"))
        if not onnx_files:
            raise FileNotFoundError(f"Piper ONNX file missing under {model_dir}")
        onnx_path = onnx_files[0]
        cfg_path = model_dir / f"{onnx_path.name}.json"
        if not cfg_path.exists():
            raise FileNotFoundError(f"Piper JSON config missing: {cfg_path}")
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        self.sample_rate = int(cfg["audio"]["sample_rate"])
        self.espeak_voice = str(cfg.get("espeak", {}).get("voice", "en-us"))
        self.num_speakers = int(cfg.get("num_speakers", 1))
        inf = cfg.get("inference", {})
        self.noise_scale = float(inf.get("noise_scale", 0.667))
        self.length_scale = float(inf.get("length_scale", 1.0))
        self.noise_w = float(inf.get("noise_w", 0.8))
        self.phoneme_id_map: dict[str, list[int]] = cfg["phoneme_id_map"]
        self.sorted_keys = sorted(self.phoneme_id_map.keys(), key=len, reverse=True)
        self.espeak = espeak
        self.session = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
        self.has_sid = any(inp.name == "sid" for inp in self.session.get_inputs())

    def _ipa_to_ids(self, ipa: str) -> list[int]:
        ipa_nfd = unicodedata.normalize("NFD", ipa)
        bos = self.phoneme_id_map.get("^", [1])[0]
        eos = self.phoneme_id_map.get("$", [2])[0]
        pad = self.phoneme_id_map.get("_", [0])[0]
        ids: list[int] = [bos, pad]
        i = 0
        n = len(ipa_nfd)
        while i < n:
            matched = None
            for k in self.sorted_keys:
                if ipa_nfd.startswith(k, i):
                    matched = k
                    break
            if matched is not None:
                for pid in self.phoneme_id_map[matched]:
                    ids.append(pid)
                    ids.append(pad)
                i += len(matched)
            else:
                i += 1
        ids.append(eos)
        return ids

    def synthesize(self, text: str, *, speed: float = 1.0, sid: int = 0) -> tuple[np.ndarray, int]:
        ipa = self.espeak.text_to_ipa(text, self.espeak_voice)
        if not ipa:
            return np.zeros(0, dtype=np.float32), self.sample_rate
        token_ids = self._ipa_to_ids(ipa)
        x = np.array([token_ids], dtype=np.int64)
        x_len = np.array([len(token_ids)], dtype=np.int64)
        eff_length_scale = self.length_scale / max(0.5, min(float(speed), 2.0))
        scales = np.array([self.noise_scale, eff_length_scale, self.noise_w], dtype=np.float32)
        feeds: dict[str, Any] = {"input": x, "input_lengths": x_len, "scales": scales}
        if self.has_sid:
            feeds["sid"] = np.array([sid], dtype=np.int64)
        out = self.session.run(None, feeds)[0]
        samples = np.asarray(out, dtype=np.float32).squeeze()
        return samples, self.sample_rate


class _KokoroInt8Voice:
    """Direct Apache-2.0 Kokoro INT8 ONNX synthesizer with Hindi & English espeak-ng IPA support."""

    def __init__(self, model_dir: Path, espeak: _EspeakPhonemizer) -> None:
        model_path = model_dir / "model.int8.onnx"
        voices_path = model_dir / "voices.bin"
        tokens_path = model_dir / "tokens.txt"
        if not (model_path.exists() and voices_path.exists() and tokens_path.exists()):
            raise FileNotFoundError(f"Kokoro INT8 files missing under {model_dir}")
        self.espeak = espeak
        self.sample_rate = 24000
        self.tokens: dict[str, int] = {}
        for line in tokens_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            sym, idx_str = line.rsplit(" ", 1)
            self.tokens[sym] = int(idx_str)
        raw_voices = np.fromfile(str(voices_path), dtype=np.float32)
        # 54 speakers x 510 style slots x 256 dims
        self.voices = raw_voices.reshape(-1, 510, 256)
        self.session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])

    def synthesize(self, text: str, *, voice_lang: str = "hi", sid: int = 31, speed: float = 1.0) -> tuple[np.ndarray, int]:
        ipa = self.espeak.text_to_ipa(text, voice_lang)
        if not ipa:
            return np.zeros(0, dtype=np.float32), self.sample_rate
        token_ids = [self.tokens[ch] for ch in ipa if ch in self.tokens][:508]
        if not token_ids:
            return np.zeros(0, dtype=np.float32), self.sample_rate
        padded = np.array([[0, *token_ids, 0]], dtype=np.int64)
        style_slot = min(len(token_ids), self.voices.shape[1] - 1)
        style_vec = self.voices[sid, style_slot:style_slot + 1, :].astype(np.float32)
        spd = np.array([max(0.5, min(float(speed), 2.0))], dtype=np.float32)
        out = self.session.run(None, {"tokens": padded, "style": style_vec, "speed": spd})[0]
        return np.asarray(out, dtype=np.float32).squeeze(), self.sample_rate


def _extract_indic_conformer_features(audio_16k: np.ndarray, mel_filters: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    if len(audio_16k) < 400:
        audio_16k = np.pad(audio_16k, (0, 400 - len(audio_16k)))
    y = np.empty_like(audio_16k, dtype=np.float32)
    y[0] = audio_16k[0]
    y[1:] = audio_16k[1:] - 0.97 * audio_16k[:-1]

    pad = 256
    y_pad = np.pad(y, (pad, pad), mode="reflect" if len(y) > pad else "edge")
    hann_400 = np.hanning(400).astype(np.float32)
    win_512 = np.zeros(512, dtype=np.float32)
    left = (512 - 400) // 2
    win_512[left:left + 400] = hann_400

    n_frames = 1 + (len(y_pad) - 512) // 160
    idx = np.arange(512)[None, :] + (np.arange(n_frames)[:, None] * 160)
    frames = y_pad[idx] * win_512[None, :]
    spec = np.fft.rfft(frames, n=512, axis=1)
    power_spec = (np.abs(spec) ** 2).T.astype(np.float32)

    mel_spec = np.matmul(mel_filters.T, power_spec)
    log_mel = np.log(np.maximum(mel_spec, np.float32(2.0 ** -24)))
    mean = np.mean(log_mel, axis=1, keepdims=True)
    std = np.std(log_mel, axis=1, keepdims=True)
    norm_mel = (log_mel - mean) / (std + np.float32(1e-5))

    audio_signal = np.expand_dims(norm_mel, axis=0).astype(np.float32)
    lengths = np.array([audio_signal.shape[2]], dtype=np.int64)
    return audio_signal, lengths


class LocalVoiceRuntime:
    """Manages explicit loading, unloading, GPU->CPU fallback, ASR, and TTS."""

    def __init__(self) -> None:
        self._espeak: Optional[_EspeakPhonemizer] = None
        self._ic_enc: Optional[ort.InferenceSession] = None
        self._ic_dec: Optional[ort.InferenceSession] = None
        self._ic_langs: Optional[dict[str, Any]] = None
        self._ic_mel: Optional[np.ndarray] = None
        self._ic_provider_used: str = "unloaded"

        self._fw_model: Optional[WhisperModel] = None
        self._fw_device_used: str = "unloaded"

        self._piper_voices: dict[str, _PiperOnnxVoice] = {}
        self._kokoro: Optional[_KokoroInt8Voice] = None

    def unload_all(self) -> dict[str, Any]:
        self._ic_enc = None
        self._ic_dec = None
        self._ic_langs = None
        self._ic_mel = None
        self._ic_provider_used = "unloaded"
        self._fw_model = None
        self._fw_device_used = "unloaded"
        self._piper_voices.clear()
        self._kokoro = None
        gc.collect()
        return {"success": True, "loaded": self.loaded_names(), "memory": _memory_snapshot()}

    def unload(self, key: str) -> dict[str, Any]:
        if key == "all":
            return self.unload_all()
        if key == "indic_conformer":
            self._ic_enc = None
            self._ic_dec = None
            self._ic_langs = None
            self._ic_mel = None
            self._ic_provider_used = "unloaded"
        elif key == "faster_whisper":
            self._fw_model = None
            self._fw_device_used = "unloaded"
        elif key == "tts:hi-IN":
            self._kokoro = None
        elif key.startswith("tts:"):
            self._piper_voices.pop(key.split(":", 1)[1], None)
        gc.collect()
        return {"success": True, "loaded": self.loaded_names(), "memory": _memory_snapshot()}

    def loaded_names(self) -> list[str]:
        items: list[str] = []
        if self._ic_enc is not None:
            items.append(f"indic_conformer ({self._ic_provider_used})")
        if self._fw_model is not None:
            items.append(f"faster_whisper ({self._fw_device_used})")
        for k in sorted(self._piper_voices.keys()):
            items.append(f"tts:piper:{k} (CPU)")
        if self._kokoro is not None:
            items.append("tts:kokoro:hi-IN (CPU)")
        return items

    def _ensure_espeak(self) -> _EspeakPhonemizer:
        if self._espeak is None:
            self._espeak = _EspeakPhonemizer()
        return self._espeak

    def _ensure_indic_conformer(self, prefer_gpu: bool = False) -> None:
        if self._ic_enc is not None:
            return
        if self._fw_model is not None and psutil.virtual_memory().available < 3500 * 1024 * 1024:
            self.unload("faster_whisper")
        d = _default_ic_dir()
        enc_path = d / "encoder.onnx"
        dec_path = d / "ctc_decoder.onnx"
        lang_path = d / "languages.json"
        mel_path = d / "mel_filters.f32"
        if not (enc_path.exists() and dec_path.exists() and lang_path.exists() and mel_path.exists()):
            raise FileNotFoundError(f"IndicConformer ONNX files missing under {d}")

        available = ort.get_available_providers()
        if prefer_gpu and "CUDAExecutionProvider" in available:
            try:
                self._ic_enc = ort.InferenceSession(str(enc_path), providers=["CUDAExecutionProvider", "CPUExecutionProvider"])
                self._ic_dec = ort.InferenceSession(str(dec_path), providers=["CUDAExecutionProvider", "CPUExecutionProvider"])
                self._ic_provider_used = self._ic_enc.get_providers()[0]
            except Exception:
                self._ic_enc = ort.InferenceSession(str(enc_path), providers=["CPUExecutionProvider"])
                self._ic_dec = ort.InferenceSession(str(dec_path), providers=["CPUExecutionProvider"])
                self._ic_provider_used = "CPUExecutionProvider (fallback)"
        else:
            self._ic_enc = ort.InferenceSession(str(enc_path), providers=["CPUExecutionProvider"])
            self._ic_dec = ort.InferenceSession(str(dec_path), providers=["CPUExecutionProvider"])
            self._ic_provider_used = "CPUExecutionProvider"

        self._ic_langs = json.loads(lang_path.read_text(encoding="utf-8"))
        self._ic_mel = np.fromfile(str(mel_path), dtype=np.float32).reshape(257, 80)

    def _ensure_faster_whisper(self, prefer_gpu: bool = False) -> None:
        if self._fw_model is not None:
            return
        if self._ic_enc is not None and psutil.virtual_memory().available < 3500 * 1024 * 1024:
            self.unload("indic_conformer")
        d = _default_fw_dir()
        if not (d / "model.bin").exists():
            raise FileNotFoundError(f"Faster-Whisper model missing under {d}")
        has_cublas12 = False
        if prefer_gpu:
            try:
                ctypes.WinDLL("cublas64_12.dll")
                has_cublas12 = True
            except OSError:
                has_cublas12 = False
        if prefer_gpu and has_cublas12:
            try:
                self._fw_model = WhisperModel(str(d), device="cuda", compute_type="int8_float16", local_files_only=True)
                self._fw_device_used = "cuda"
                return
            except Exception:
                pass
        self._fw_model = WhisperModel(str(d), device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)
        self._fw_device_used = "cpu (fallback)" if prefer_gpu else "cpu"

    @staticmethod
    def _sanitize_hints(hints: Any) -> list[str]:
        if not isinstance(hints, list):
            return []
        clean: list[str] = []
        for item in hints[:12]:
            s = re.sub(r"\s+", " ", str(item or "")).strip()
            if s and len(s) <= 40 and re.fullmatch(r"[A-Za-z0-9._/\- ]+", s):
                clean.append(s)
        return list(dict.fromkeys(clean))

    def _run_faster_whisper(
        self,
        audio_16k: np.ndarray,
        *,
        lang_short: str,
        initial_prompt: str,
        prefer_gpu: bool,
    ) -> tuple[str, float]:
        self._ensure_faster_whisper(prefer_gpu=prefer_gpu)
        assert self._fw_model is not None
        kw: dict[str, Any] = {
            "language": lang_short,
            "beam_size": 2,
            "condition_on_previous_text": False,
            "vad_filter": False,
            "initial_prompt": initial_prompt,
        }
        try:
            segments_iter, _ = self._fw_model.transcribe(audio_16k, **kw)
            segs = list(segments_iter)
        except RuntimeError as exc:
            if "cuda" in self._fw_device_used and any(
                k in str(exc).lower() for k in ("cublas", "cudnn", "cuda", "out of memory", "dll")
            ):
                self._fw_model = WhisperModel(str(_default_fw_dir()), device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)
                self._fw_device_used = "cpu (fallback)"
                segments_iter, _ = self._fw_model.transcribe(audio_16k, **kw)
                segs = list(segments_iter)
            else:
                raise
        text = " ".join(seg.text.strip() for seg in segs).strip()
        conf = float(np.mean([float(np.exp(getattr(s, "avg_logprob", -1.0))) for s in segs])) if segs else 0.0
        return text, round(max(0.0, min(1.0, conf)), 3)

    def transcribe_pcm(
        self,
        *,
        pcm_bytes: bytes,
        sample_rate_hz: int,
        language: str,
        engine: str = "auto",
        prefer_gpu: bool = False,
        context_hints: Any = None,
        compare_candidates: bool = False,
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        samples = _pcm16_bytes_to_float(pcm_bytes)
        audio_16k = resample_audio(samples, sample_rate_hz, 16000)

        clean_hints = self._sanitize_hints(context_hints)
        if clean_hints:
            whisper_prompt = "Alphanumeric spare-part codes and terms: " + ", ".join(clean_hints) + "."
        else:
            whisper_prompt = "Industrial spare parts conversation with spoken quantities and alphanumeric hyphenated part numbers."

        use_engine = engine
        if use_engine == "auto":
            use_engine = "faster_whisper" if language == "en-IN" else "indic_conformer"

        if use_engine == "faster_whisper":
            lang_short = language.split("-")[0]
            text, conf = self._run_faster_whisper(
                audio_16k,
                lang_short=lang_short,
                initial_prompt=whisper_prompt,
                prefer_gpu=prefer_gpu,
            )
            return {
                "success": True,
                "text": text,
                "confidence": conf,
                "candidate_transcripts": {"faster_whisper": text},
                "language": language,
                "model_id": "Systran/faster-whisper-small",
                "device": self._fw_device_used,
                "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
                "memory": _memory_snapshot(),
            }

        if use_engine == "indic_conformer":
            short_map = {"mr-IN": "mr", "te-IN": "te", "hi-IN": "hi"}
            short = short_map.get(language)
            if not short:
                raise ValueError(f"IndicConformer does not support {language}; use faster_whisper for en-IN.")
            self._ensure_indic_conformer(prefer_gpu=prefer_gpu)
            assert self._ic_enc and self._ic_dec and self._ic_langs and self._ic_mel is not None

            audio_signal, lengths = _extract_indic_conformer_features(audio_16k, self._ic_mel)
            enc_out = self._ic_enc.run(None, {"audio_signal": audio_signal, "length": lengths})[0]
            logprobs = self._ic_dec.run(None, {"encoder_output": enc_out})[0]

            lang_entry = self._ic_langs[short]
            lang_ids = lang_entry["ids"]
            lang_tokens = lang_entry["tokens"]
            blank_pos = len(lang_ids) - 1

            frame_scores = logprobs[0][:, lang_ids]
            shifted = frame_scores - np.max(frame_scores, axis=-1, keepdims=True)
            exp_scores = np.exp(shifted)
            probs = exp_scores / np.maximum(np.sum(exp_scores, axis=-1, keepdims=True), 1e-9)
            pred_pos = np.argmax(frame_scores, axis=-1).tolist()
            pieces: list[str] = []
            emitted_probs: list[float] = []
            prev = -1
            for step_idx, pos in enumerate(pred_pos):
                if pos != prev and pos != blank_pos:
                    tok = lang_tokens[pos]
                    if tok not in ("<unk>", "|"):
                        pieces.append(tok)
                        emitted_probs.append(float(probs[step_idx, pos]))
                prev = pos
            text = "".join(pieces).replace("\u2581", " ").strip()
            ic_conf = round(float(np.mean(emitted_probs)), 3) if emitted_probs else 0.0
            candidates: dict[str, str] = {"indic_conformer": text}
            candidate_confs: dict[str, float] = {"indic_conformer": ic_conf}

            if compare_candidates:
                fw_text, fw_conf = self._run_faster_whisper(
                    audio_16k,
                    lang_short="en",
                    initial_prompt=whisper_prompt,
                    prefer_gpu=prefer_gpu,
                )
                if fw_text:
                    candidates["faster_whisper_en"] = fw_text
                    candidate_confs["faster_whisper_en"] = fw_conf

            return {
                "success": True,
                "text": text,
                "confidence": ic_conf,
                "candidate_transcripts": candidates,
                "candidate_confidences": candidate_confs,
                "language": language,
                "model_id": "manasdutta04/indic-conformer-600m-multilingual-onnx",
                "device": self._ic_provider_used,
                "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
                "memory": _memory_snapshot(),
            }

        raise ValueError(f"Unknown ASR engine '{engine}'.")

    def synthesize_pcm(self, *, text: str, language: str, speed: float = 1.0) -> dict[str, Any]:
        t0 = time.perf_counter()
        espeak = self._ensure_espeak()

        if language == "hi-IN":
            if self._kokoro is None:
                self._kokoro = _KokoroInt8Voice(_default_kokoro_dir(), espeak)
            samples, sr = self._kokoro.synthesize(text, voice_lang="hi", sid=31, speed=speed)
            model_id = "csukuangfj/kokoro-int8-multi-lang-v1_0 (hf_alpha)"
        else:
            if language not in self._piper_voices:
                self._piper_voices[language] = _PiperOnnxVoice(_default_piper_dir(language), espeak)
            voice = self._piper_voices[language]
            samples, sr = voice.synthesize(text, speed=speed, sid=0)
            model_id = {
                "mr-IN": "rhasspy/piper-voices (mr_IN-google-medium)",
                "te-IN": "rhasspy/piper-voices (te_IN-padmavathi-medium)",
                "en-IN": "rhasspy/piper-voices (en_GB-cori-medium)",
            }.get(language, language)

        pcm_bytes = _float_to_pcm16_bytes(samples)
        return {
            "success": True,
            "audio_b64": base64.b64encode(pcm_bytes).decode("ascii"),
            "sample_rate_hz": sr,
            "encoding": "pcm16",
            "language": language,
            "model_id": model_id,
            "duration_sec": round(len(samples) / max(sr, 1), 2),
            "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
            "memory": _memory_snapshot(),
        }


def _handle_command(rt: LocalVoiceRuntime, req: dict[str, Any]) -> dict[str, Any]:
    op = req.get("op")
    if op == "status":
        return {"success": True, "loaded": rt.loaded_names(), "memory": _memory_snapshot()}
    if op == "load":
        target = str(req.get("target", ""))
        prefer_gpu = bool(req.get("prefer_gpu", False))
        if target == "indic_conformer":
            rt._ensure_indic_conformer(prefer_gpu=prefer_gpu)
        elif target == "faster_whisper":
            rt._ensure_faster_whisper(prefer_gpu=prefer_gpu)
        elif target == "tts:hi-IN":
            if rt._kokoro is None:
                rt._kokoro = _KokoroInt8Voice(_default_kokoro_dir(), rt._ensure_espeak())
        elif target.startswith("tts:"):
            lang = target.split(":", 1)[1]
            if lang not in rt._piper_voices:
                rt._piper_voices[lang] = _PiperOnnxVoice(_default_piper_dir(lang), rt._ensure_espeak())
        else:
            raise ValueError(f"Unknown load target: {target}")
        return {"success": True, "loaded": rt.loaded_names(), "memory": _memory_snapshot()}
    if op == "unload":
        return rt.unload(str(req.get("target", "all")))
    if op == "asr":
        pcm = base64.b64decode(req["audio_b64"])
        return rt.transcribe_pcm(
            pcm_bytes=pcm,
            sample_rate_hz=int(req.get("sample_rate_hz", 16000)),
            language=str(req.get("language", "mr-IN")),
            engine=str(req.get("engine", "auto")),
            prefer_gpu=bool(req.get("prefer_gpu", False)),
            context_hints=req.get("context_hints"),
            compare_candidates=bool(req.get("compare_candidates", False)),
        )
    if op == "tts":
        return rt.synthesize_pcm(
            text=str(req["text"]),
            language=str(req.get("language", "mr-IN")),
            speed=float(req.get("speed", 1.0)),
        )
    raise ValueError(f"Unsupported op '{op}'.")


def main() -> int:
    parser = argparse.ArgumentParser(description="PARTBRIDGE AI isolated zero-cost voice worker")
    parser.add_argument("--worker", action="store_true", help="Run persistent JSON-lines stdin/stdout worker")
    parser.add_argument("--mode", choices=["status", "tts", "asr"], default="status")
    parser.add_argument("--language", default="mr-IN")
    parser.add_argument("--text", default="")
    parser.add_argument("--wav-in", default="")
    parser.add_argument("--wav-out", default="")
    parser.add_argument("--engine", default="auto")
    parser.add_argument("--prefer-gpu", action="store_true")
    args = parser.parse_args()

    rt = LocalVoiceRuntime()
    if args.worker:
        for line in sys.stdin:
            raw = line.strip()
            if not raw:
                continue
            try:
                req = json.loads(raw)
                res = _handle_command(rt, req)
            except Exception as exc:
                res = {"success": False, "error": f"{type(exc).__name__}: {exc}"}
            sys.stdout.write(json.dumps(res, ensure_ascii=False) + "\n")
            sys.stdout.flush()
        return 0

    if args.mode == "status":
        print(json.dumps({"success": True, "loaded": rt.loaded_names(), "memory": _memory_snapshot()}, ensure_ascii=False))
        return 0

    if args.mode == "tts":
        res = rt.synthesize_pcm(text=args.text, language=args.language)
        if args.wav_out:
            pcm = base64.b64decode(res["audio_b64"])
            with wave.open(args.wav_out, "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(int(res["sample_rate_hz"]))
                wf.writeframes(pcm)
            res = {k: v for k, v in res.items() if k != "audio_b64"}
            res["wav_out"] = args.wav_out
        print(json.dumps(res, ensure_ascii=False))
        return 0

    if args.mode == "asr":
        with wave.open(args.wav_in, "rb") as wf:
            sr = wf.getframerate()
            channels = wf.getnchannels()
            frames = wf.readframes(wf.getnframes())
        if channels > 1:
            arr = np.frombuffer(frames, dtype="<i2").reshape(-1, channels).mean(axis=1).astype("<i2")
            frames = arr.tobytes()
        res = rt.transcribe_pcm(
            pcm_bytes=frames,
            sample_rate_hz=sr,
            language=args.language,
            engine=args.engine,
            prefer_gpu=args.prefer_gpu,
        )
        print(json.dumps(res, ensure_ascii=False))
        return 0

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
