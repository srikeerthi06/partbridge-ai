"""Language-routed zero-cost local TTS adapters (Piper VITS ONNX + Kokoro-INT8 Apache-2.0)."""
from __future__ import annotations

import base64
import os
from pathlib import Path
from typing import Any, Optional

from .asr_base import OpenSourceModelNotInstalledError
from .language_manager import DEFAULT_LANGUAGE, LanguageCode, normalize_language
from .tts_base import TTSProvider, TTSResult
from .worker_client import AGENTS_DIR, MODELS_DIR, get_voice_worker_client


def _resolve_dir(env_var: str, default_rel: Path) -> Optional[Path]:
    env_val = os.getenv(env_var)
    if env_val is not None:
        clean = env_val.strip()
        if not clean:
            return None
        p = Path(clean)
        return p if p.exists() else None
    return default_rel if default_rel.exists() else None


class LocalPiperOnnxTTS(TTSProvider):
    """Commercial-permissive Piper VITS ONNX voices via pure ONNX Runtime + espeak-ng.dll."""

    model_id = "rhasspy/piper-voices (mr_IN-google-medium, te_IN-padmavathi-medium, en_GB-cori-medium)"
    license_name = "CC-BY-SA-4.0 (mr) / CC-BY-4.0 (te, en)"
    supported_languages = ("mr-IN", "te-IN", "en-IN")

    def __init__(self, voice_dirs: Optional[dict[LanguageCode, str]] = None) -> None:
        self._explicit_dirs = voice_dirs

    def _voice_dir(self, language: LanguageCode) -> Optional[Path]:
        if self._explicit_dirs is not None:
            raw = self._explicit_dirs.get(language, "").strip()
            p = Path(raw)
            return p if raw and p.exists() else None
        env_map = {
            "mr-IN": ("PIPER_MR_DIR", MODELS_DIR / "tts" / "mr_IN-google-medium"),
            "te-IN": ("PIPER_TE_DIR", MODELS_DIR / "tts" / "te_IN-padmavathi-medium"),
            "en-IN": ("PIPER_EN_DIR", MODELS_DIR / "tts" / "en_GB-cori-medium"),
        }
        if language not in env_map:
            return None
        env_name, default_rel = env_map[language]
        # Respect cleared PIPER_*_ONNX env vars used in unit tests as well.
        legacy_env = {"en-IN": "PIPER_EN_ONNX", "te-IN": "PIPER_TE_ONNX"}.get(language)
        if legacy_env and os.getenv(legacy_env) == "":
            return None
        return _resolve_dir(env_name, default_rel)

    def is_available(self, language: LanguageCode) -> bool:
        if language not in self.supported_languages:
            return False
        d = self._voice_dir(language)
        espeak_dll = AGENTS_DIR / "bin" / "piper" / "espeak-ng.dll"
        client = get_voice_worker_client()
        return (
            client.is_runtime_present()
            and espeak_dll.exists()
            and d is not None
            and any(d.glob("*.onnx"))
        )

    def load_model(self, language: LanguageCode) -> dict[str, Any]:
        lang = normalize_language(language)
        if not self.is_available(lang):
            raise OpenSourceModelNotInstalledError(f"Piper ONNX voice for {lang} is not installed locally.")
        return get_voice_worker_client().request({"op": "load", "target": f"tts:{lang}"})

    def unload_model(self, language: LanguageCode) -> dict[str, Any]:
        return get_voice_worker_client().request({"op": "unload", "target": f"tts:{language}"})

    def synthesize_pcm(self, text: str, *, language: LanguageCode) -> TTSResult:
        lang = normalize_language(language)
        if not self.is_available(lang):
            raise OpenSourceModelNotInstalledError(
                f"Piper ONNX voice model for {lang} is not installed locally; never falls back to paid TTS."
            )
        res = get_voice_worker_client().request({"op": "tts", "text": text, "language": lang})
        pcm_bytes = base64.b64decode(res["audio_b64"])
        return TTSResult(
            audio_bytes=pcm_bytes,
            sample_rate_hz=int(res["sample_rate_hz"]),
            encoding="pcm16",
            language=lang,
            model_id=str(res.get("model_id") or self.model_id),
            is_local=True,
        )


class LocalKokoroOnnxTTS(TTSProvider):
    """Apache-2.0 Kokoro INT8 ONNX TTS supporting Hindi (hf_alpha) and English without PyTorch."""

    model_id = "csukuangfj/kokoro-int8-multi-lang-v1_0"
    license_name = "Apache-2.0"
    supported_languages = ("hi-IN", "en-IN")

    def __init__(self, model_dir: Optional[str] = None) -> None:
        self._explicit_dir = model_dir

    def _model_path(self) -> Optional[Path]:
        if self._explicit_dir is not None:
            p = Path(self._explicit_dir.strip())
            return p if self._explicit_dir.strip() and p.exists() else None
        if os.getenv("PIPER_HI_ONNX") == "" and os.getenv("INDIC_PARLER_TTS_DIR") == "":
            return None
        return _resolve_dir("KOKORO_TTS_DIR", MODELS_DIR / "tts" / "kokoro-int8")

    def is_available(self, language: LanguageCode) -> bool:
        if language not in self.supported_languages:
            return False
        d = self._model_path()
        espeak_dll = AGENTS_DIR / "bin" / "piper" / "espeak-ng.dll"
        client = get_voice_worker_client()
        return (
            client.is_runtime_present()
            and espeak_dll.exists()
            and d is not None
            and (d / "model.int8.onnx").exists()
        )

    def synthesize_pcm(self, text: str, *, language: LanguageCode) -> TTSResult:
        lang = normalize_language(language)
        if not self.is_available(lang):
            raise OpenSourceModelNotInstalledError(
                f"Kokoro-INT8 (Apache-2.0) is not installed locally for {lang}; never falls back to paid cloud TTS."
            )
        res = get_voice_worker_client().request({"op": "tts", "text": text, "language": lang})
        pcm_bytes = base64.b64decode(res["audio_b64"])
        return TTSResult(
            audio_bytes=pcm_bytes,
            sample_rate_hz=int(res["sample_rate_hz"]),
            encoding="pcm16",
            language=lang,
            model_id=str(res.get("model_id") or self.model_id),
            is_local=True,
        )


class LocalIndicParlerTTS(TTSProvider):
    """Optional gated Apache-2.0 AI4Bharat Indic-Parler-TTS adapter (fails closed when absent)."""

    model_id = "ai4bharat/indic-parler-tts"
    license_name = "Apache-2.0"
    supported_languages = ("mr-IN", "te-IN", "hi-IN", "en-IN")

    def __init__(self, model_dir: Optional[str] = None) -> None:
        self._model_dir = (model_dir or os.getenv("INDIC_PARLER_TTS_DIR", "")).strip()

    def is_available(self, language: LanguageCode) -> bool:
        return bool(self._model_dir) and Path(self._model_dir).exists()

    def synthesize_pcm(self, text: str, *, language: LanguageCode) -> TTSResult:
        lang = normalize_language(language)
        raise OpenSourceModelNotInstalledError(
            f"Indic-Parler-TTS (Apache-2.0, gated HF repo) is not downloaded locally for {lang}; "
            "using lightweight ONNX Piper + Kokoro local models instead."
        )


class MultilingualLocalTTSRouter:
    """Routes each language to an installed permissive open-source local TTS adapter."""

    def __init__(
        self,
        piper_tts: Optional[TTSProvider] = None,
        kokoro_tts: Optional[TTSProvider] = None,
        indic_tts: Optional[TTSProvider] = None,
    ) -> None:
        self.piper_tts = piper_tts or LocalPiperOnnxTTS()
        self.kokoro_tts = kokoro_tts or LocalKokoroOnnxTTS()
        self.indic_tts = indic_tts or LocalIndicParlerTTS()

    def select_provider(self, language: LanguageCode = DEFAULT_LANGUAGE) -> TTSProvider:
        lang = normalize_language(language)
        if lang == "hi-IN":
            return self.kokoro_tts if self.kokoro_tts.is_available(lang) else self.indic_tts
        if self.piper_tts.is_available(lang):
            return self.piper_tts
        if self.kokoro_tts.is_available(lang):
            return self.kokoro_tts
        return self.indic_tts

    def status(self) -> dict[str, dict[str, object]]:
        out: dict[str, dict[str, object]] = {}
        for lang in ("mr-IN", "te-IN", "en-IN", "hi-IN"):
            selected = self.select_provider(lang)
            out[lang] = {
                "active_provider": selected.model_id,
                "license": selected.license_name,
                "installed": selected.is_available(lang),
            }
        return out
