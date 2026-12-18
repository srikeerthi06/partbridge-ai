"""Singleton thread-safe JSON-lines client connecting agents/.venv to isolated agents/.venv-voice."""
from __future__ import annotations

import json
import os
import subprocess
import threading
from pathlib import Path
from typing import Any, Optional

SPEECH_DIR = Path(__file__).resolve().parent
AGENTS_DIR = SPEECH_DIR.parents[1]
MODELS_DIR = AGENTS_DIR / "models"
VOICE_PYTHON = AGENTS_DIR / ".venv-voice" / "Scripts" / "python.exe"
WORKER_SCRIPT = SPEECH_DIR / "voice_worker.py"


class VoiceWorkerClient:
    """Manages an isolated .venv-voice subprocess so heavy ONNX/Whisper deps never touch ADK .venv."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._proc: Optional[subprocess.Popen[str]] = None

    def is_runtime_present(self) -> bool:
        return VOICE_PYTHON.exists() and WORKER_SCRIPT.exists()

    def _ensure_proc(self) -> subprocess.Popen[str]:
        if self._proc is not None and self._proc.poll() is None:
            return self._proc
        env = os.environ.copy()
        env["PYTHONIOENCODING"] = "utf-8"
        self._proc = subprocess.Popen(
            [str(VOICE_PYTHON), str(WORKER_SCRIPT), "--worker"],
            cwd=str(AGENTS_DIR),
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        )
        return self._proc

    def request(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            proc = self._ensure_proc()
            assert proc.stdin is not None and proc.stdout is not None
            proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
            proc.stdin.flush()
            line = proc.stdout.readline()
            if not line:
                err = proc.stderr.read() if proc.stderr else ""
                self.close()
                raise RuntimeError(f"Voice worker exited unexpectedly: {err[:250]}")
            data = json.loads(line)
            if not data.get("success"):
                raise RuntimeError(str(data.get("error") or "Voice worker error."))
            return data

    def close(self) -> None:
        if self._proc is not None:
            try:
                self._proc.terminate()
                self._proc.wait(timeout=3)
            except Exception:
                try:
                    self._proc.kill()
                except Exception:
                    pass
            self._proc = None


_SHARED_CLIENT = VoiceWorkerClient()


def get_voice_worker_client() -> VoiceWorkerClient:
    return _SHARED_CLIENT
