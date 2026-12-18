"""Gemini / ADK configuration for PARTBRIDGE AI, read from environment variables.

Nothing here contains a secret. Values come from the process environment or from
``agents/partbridge_agents/.env`` (git-ignored; ADK loads it automatically for
``adk run`` / ``adk web``). Importing this module never requires an API key, so
the agent package can always be loaded; a missing key is reported by
``check_gemini_config()`` and fails only when a model call is made.
"""
from __future__ import annotations

import os
from dataclasses import dataclass

DEFAULT_MODEL = "gemini-2.5-flash"  # Reliable Gemini Flash default; override via PARTBRIDGE_MODEL
_TRUE = {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class GeminiSettings:
    model: str
    use_vertexai: bool
    has_api_key: bool
    vertex_project: str | None
    vertex_location: str | None


def get_settings() -> GeminiSettings:
    """Snapshot of the Gemini settings. Never exposes the API key itself."""
    return GeminiSettings(
        model=os.getenv("PARTBRIDGE_MODEL", "").strip() or DEFAULT_MODEL,
        use_vertexai=os.getenv("GOOGLE_GENAI_USE_VERTEXAI", "0").strip().lower() in _TRUE,
        has_api_key=bool(os.getenv("GOOGLE_API_KEY", "").strip()),
        vertex_project=os.getenv("GOOGLE_CLOUD_PROJECT") or None,
        vertex_location=os.getenv("GOOGLE_CLOUD_LOCATION") or None,
    )


def get_model_name() -> str:
    return get_settings().model


def check_gemini_config() -> list[str]:
    """Return a list of problems (empty list = Gemini is configured)."""
    s = get_settings()
    problems: list[str] = []
    if s.use_vertexai:
        if not s.vertex_project:
            problems.append("GOOGLE_CLOUD_PROJECT is not set (needed for Vertex AI).")
        if not s.vertex_location:
            problems.append("GOOGLE_CLOUD_LOCATION is not set (needed for Vertex AI).")
    elif not s.has_api_key:
        problems.append("GOOGLE_API_KEY is not set (Google AI Studio mode).")
    return problems
