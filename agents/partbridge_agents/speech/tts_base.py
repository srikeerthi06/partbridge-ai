"""Provider-independent local Text-to-Speech (TTS) abstraction."""
from __future__ import annotations

import abc
from dataclasses import dataclass

from .language_manager import LanguageCode


@dataclass(frozen=True)
class TTSResult:
    audio_bytes: bytes
    sample_rate_hz: int
    encoding: str
    language: LanguageCode
    model_id: str
    is_local: bool = True


class TTSProvider(abc.ABC):
    """Abstract zero-cost local speech synthesizer."""

    model_id: str = "base"
    license_name: str = "unknown"
    supported_languages: tuple[LanguageCode, ...] = ()

    @abc.abstractmethod
    def is_available(self, language: LanguageCode) -> bool:
        """Return True when local runtime and voice checkpoint for language are installed."""

    @abc.abstractmethod
    def synthesize_pcm(self, text: str, *, language: LanguageCode) -> TTSResult:
        """Synthesize natural speech into raw 16-bit mono PCM bytes."""
