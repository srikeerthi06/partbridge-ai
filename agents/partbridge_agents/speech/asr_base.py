"""Provider-independent local Speech-to-Text (ASR) abstraction."""
from __future__ import annotations

import abc
from dataclasses import dataclass, field
from typing import Optional

from .language_manager import LanguageCode


class OpenSourceModelNotInstalledError(RuntimeError):
    """Raised when an open-source model weight or runtime dependency is not downloaded locally."""


@dataclass(frozen=True)
class ASRResult:
    text: str
    language: LanguageCode
    model_id: str
    technical_tokens: list[str] = field(default_factory=list)
    is_local: bool = True
    confidence: Optional[float] = None
    raw_text: str = ""
    needs_confirmation: bool = False
    confirmation_prompt: Optional[str] = None
    candidate_transcripts: dict[str, str] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if not self.raw_text and self.text:
            object.__setattr__(self, "raw_text", self.text)


class ASRProvider(abc.ABC):
    """Abstract local/open-source speech recognizer."""

    model_id: str = "base"
    license_name: str = "unknown"
    supported_languages: tuple[LanguageCode, ...] = ()

    @abc.abstractmethod
    def is_available(self) -> bool:
        """Return True only when local runtime libraries and weights are present on disk."""

    @abc.abstractmethod
    def transcribe_pcm(self, pcm_bytes: bytes, *, sample_rate_hz: int, language: LanguageCode) -> ASRResult:
        """Transcribe raw 16-bit mono PCM audio in the requested language."""
