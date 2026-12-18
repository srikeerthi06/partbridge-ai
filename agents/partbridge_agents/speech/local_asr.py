"""Zero-cost local ASR adapters (IndicConformer-600M ONNX MIT + Faster-Whisper MIT)."""
from __future__ import annotations

import base64
import os
from pathlib import Path
from typing import Any, Optional

from .asr_base import ASRProvider, ASRResult, OpenSourceModelNotInstalledError
from .language_manager import (
    DEFAULT_LANGUAGE,
    LanguageCode,
    build_asr_confirmation_prompt,
    extract_technical_tokens,
    normalize_language,
    normalize_spoken_part_codes,
    normalize_technical_transcript,
)
from .worker_client import MODELS_DIR, get_voice_worker_client

LOW_CONFIDENCE_THRESHOLD = 0.72


def _build_asr_result(
    *,
    res: dict[str, Any],
    language: LanguageCode,
    model_id: str,
) -> ASRResult:
    raw_text = str(res.get("text") or "").strip()
    _, spoken_codes, spoken_needs_confirm = normalize_spoken_part_codes(raw_text)
    norm_text, tokens = normalize_technical_transcript(raw_text)
    conf_raw = res.get("confidence")
    confidence = float(conf_raw) if isinstance(conf_raw, (int, float)) else None

    raw_candidates = res.get("candidate_transcripts")
    candidates: dict[str, str] = (
        {str(k): str(v) for k, v in raw_candidates.items() if v}
        if isinstance(raw_candidates, dict)
        else {}
    )
    cand_tokens: list[str] = list(dict.fromkeys([*tokens, *spoken_codes]))
    for cand_txt in candidates.values():
        _, ctok = normalize_technical_transcript(cand_txt)
        for t in ctok:
            if t not in cand_tokens:
                cand_tokens.append(t)

    # Never overwrite Indic text silently with guessed codes; require confirmation if low-conf,
    # ambiguous 'O' vs '0' spoken normalization, or candidate mismatch.
    extra_cand_tokens = [t for t in cand_tokens if t not in tokens]
    low_conf = confidence is not None and confidence < LOW_CONFIDENCE_THRESHOLD
    needs_confirm = (not norm_text) or low_conf or bool(extra_cand_tokens) or spoken_needs_confirm
    conf_prompt = (
        build_asr_confirmation_prompt(language, candidate_tokens=cand_tokens or None)
        if needs_confirm
        else None
    )
    return ASRResult(
        text=norm_text,
        raw_text=raw_text,
        language=language,
        model_id=model_id,
        technical_tokens=tokens,
        is_local=True,
        confidence=confidence,
        needs_confirmation=needs_confirm,
        confirmation_prompt=conf_prompt,
        candidate_transcripts=candidates,
    )


def _resolve_dir(env_var: str, default_rel: Path) -> Optional[Path]:
    env_val = os.getenv(env_var)
    if env_val is not None:
        clean = env_val.strip()
        if not clean:
            return None
        p = Path(clean)
        return p if p.exists() else None
    return default_rel if default_rel.exists() else None


class LocalIndicConformerASR(ASRProvider):
    """MIT-licensed AI4Bharat IndicConformer-600M ONNX local ASR adapter."""

    model_id = "manasdutta04/indic-conformer-600m-multilingual-onnx"
    license_name = "MIT"
    supported_languages = ("mr-IN", "te-IN", "hi-IN")

    def __init__(self, model_dir: Optional[str] = None, *, prefer_gpu: bool = False) -> None:
        self._explicit_dir = model_dir
        self._prefer_gpu = prefer_gpu

    def _model_path(self) -> Optional[Path]:
        if self._explicit_dir is not None:
            p = Path(self._explicit_dir.strip())
            return p if self._explicit_dir.strip() and p.exists() else None
        return _resolve_dir("INDIC_CONFORMER_MODEL_DIR", MODELS_DIR / "asr" / "indic-conformer-onnx")

    def is_available(self) -> bool:
        d = self._model_path()
        client = get_voice_worker_client()
        return (
            client.is_runtime_present()
            and d is not None
            and (d / "encoder.onnx").exists()
            and (d / "ctc_decoder.onnx").exists()
        )

    def load_model(self) -> dict[str, Any]:
        if not self.is_available():
            raise OpenSourceModelNotInstalledError("IndicConformer-600M ONNX or isolated .venv-voice is not installed.")
        return get_voice_worker_client().request({"op": "load", "target": "indic_conformer", "prefer_gpu": self._prefer_gpu})

    def unload_model(self) -> dict[str, Any]:
        return get_voice_worker_client().request({"op": "unload", "target": "indic_conformer"})

    def transcribe_pcm(
        self,
        pcm_bytes: bytes,
        *,
        sample_rate_hz: int,
        language: LanguageCode,
        context_hints: Optional[list[str]] = None,
        compare_candidates: bool = False,
    ) -> ASRResult:
        lang = normalize_language(language)
        if lang not in self.supported_languages:
            raise ValueError(f"IndicConformer adapter expects Indic languages, got {lang}.")
        if not self.is_available():
            raise OpenSourceModelNotInstalledError(
                "IndicConformer-600M ONNX (MIT, ~650 MB) is not downloaded locally; never falls back to paid APIs."
            )
        res = get_voice_worker_client().request({
            "op": "asr",
            "engine": "indic_conformer",
            "language": lang,
            "sample_rate_hz": int(sample_rate_hz),
            "audio_b64": base64.b64encode(pcm_bytes).decode("ascii"),
            "prefer_gpu": self._prefer_gpu,
            "context_hints": list(context_hints or []),
            "compare_candidates": bool(compare_candidates),
        })
        return _build_asr_result(res=res, language=lang, model_id=self.model_id)


class LocalFasterWhisperASR(ASRProvider):
    """MIT-licensed Faster-Whisper local adapter for English & code-switched speech (CUDA->CPU fallback)."""

    model_id = "Systran/faster-whisper-small"
    license_name = "MIT"
    supported_languages = ("en-IN", "hi-IN", "mr-IN", "te-IN")

    def __init__(self, model_dir: Optional[str] = None, *, prefer_gpu: bool = True) -> None:
        self._explicit_dir = model_dir
        self._prefer_gpu = prefer_gpu

    def _model_path(self) -> Optional[Path]:
        if self._explicit_dir is not None:
            p = Path(self._explicit_dir.strip())
            return p if self._explicit_dir.strip() and p.exists() else None
        return _resolve_dir("WHISPER_MODEL_DIR", MODELS_DIR / "asr" / "faster-whisper-small")

    def is_available(self) -> bool:
        d = self._model_path()
        client = get_voice_worker_client()
        return client.is_runtime_present() and d is not None and (d / "model.bin").exists()

    def load_model(self) -> dict[str, Any]:
        if not self.is_available():
            raise OpenSourceModelNotInstalledError("Faster-Whisper-small INT8 or isolated .venv-voice is not installed.")
        return get_voice_worker_client().request({"op": "load", "target": "faster_whisper", "prefer_gpu": self._prefer_gpu})

    def unload_model(self) -> dict[str, Any]:
        return get_voice_worker_client().request({"op": "unload", "target": "faster_whisper"})

    def transcribe_pcm(
        self,
        pcm_bytes: bytes,
        *,
        sample_rate_hz: int,
        language: LanguageCode,
        context_hints: Optional[list[str]] = None,
    ) -> ASRResult:
        lang = normalize_language(language)
        if not self.is_available():
            raise OpenSourceModelNotInstalledError(
                "Faster-Whisper (MIT, ~245 MB INT8) is not installed locally; never falls back to paid APIs."
            )
        res = get_voice_worker_client().request({
            "op": "asr",
            "engine": "faster_whisper",
            "language": lang,
            "sample_rate_hz": int(sample_rate_hz),
            "audio_b64": base64.b64encode(pcm_bytes).decode("ascii"),
            "prefer_gpu": self._prefer_gpu,
            "context_hints": list(context_hints or []),
        })
        return _build_asr_result(res=res, language=lang, model_id=self.model_id)


class MultilingualLocalASRRouter:
    """Language-aware zero-cost ASR router prioritizing Marathi (mr-IN)."""

    def __init__(
        self,
        indic_asr: Optional[ASRProvider] = None,
        english_asr: Optional[ASRProvider] = None,
    ) -> None:
        self.indic_asr = indic_asr or LocalIndicConformerASR()
        self.english_asr = english_asr or LocalFasterWhisperASR()

    def select_provider(self, language: LanguageCode = DEFAULT_LANGUAGE) -> ASRProvider:
        lang = normalize_language(language)
        if lang == "en-IN":
            return self.english_asr
        return self.indic_asr

    def status(self) -> dict[str, dict[str, object]]:
        return {
            "mr-IN": {"provider": self.indic_asr.model_id, "license": self.indic_asr.license_name, "installed": self.indic_asr.is_available()},
            "te-IN": {"provider": self.indic_asr.model_id, "license": self.indic_asr.license_name, "installed": self.indic_asr.is_available()},
            "hi-IN": {"provider": self.indic_asr.model_id, "license": self.indic_asr.license_name, "installed": self.indic_asr.is_available()},
            "en-IN": {"provider": self.english_asr.model_id, "license": self.english_asr.license_name, "installed": self.english_asr.is_available()},
        }
