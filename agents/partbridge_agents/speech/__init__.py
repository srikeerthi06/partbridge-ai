"""Zero-cost multilingual speech and language foundation for PARTBRIDGE AI."""
from .asr_base import ASRProvider, ASRResult, OpenSourceModelNotInstalledError
from .language_manager import (
    DEFAULT_LANGUAGE,
    SUPPORTED_LANGUAGES,
    LanguageCode,
    build_asr_confirmation_prompt,
    build_language_directive,
    detect_script_language,
    extract_technical_tokens,
    is_supported_language,
    normalize_language,
    normalize_spoken_part_codes,
    normalize_technical_transcript,
)
from .local_asr import LocalFasterWhisperASR, LocalIndicConformerASR, MultilingualLocalASRRouter
from .local_tts import LocalIndicParlerTTS, LocalKokoroOnnxTTS, LocalPiperOnnxTTS, MultilingualLocalTTSRouter
from .model_catalog import VERIFIED_MODEL_CATALOG, list_approved_commercial_models
from .tts_base import TTSProvider, TTSResult
from .worker_client import get_voice_worker_client

__all__ = [
    "ASRProvider",
    "ASRResult",
    "DEFAULT_LANGUAGE",
    "LanguageCode",
    "LocalFasterWhisperASR",
    "LocalIndicConformerASR",
    "LocalIndicParlerTTS",
    "LocalKokoroOnnxTTS",
    "LocalPiperOnnxTTS",
    "MultilingualLocalASRRouter",
    "MultilingualLocalTTSRouter",
    "OpenSourceModelNotInstalledError",
    "SUPPORTED_LANGUAGES",
    "TTSProvider",
    "TTSResult",
    "VERIFIED_MODEL_CATALOG",
    "build_asr_confirmation_prompt",
    "build_language_directive",
    "detect_script_language",
    "extract_technical_tokens",
    "get_voice_worker_client",
    "is_supported_language",
    "list_approved_commercial_models",
    "normalize_language",
    "normalize_spoken_part_codes",
    "normalize_technical_transcript",
]
