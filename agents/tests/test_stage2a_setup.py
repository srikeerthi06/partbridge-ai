"""ADK integration checks. Offline: no live API key or model calls."""
import ast
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

AGENTS_DIR = Path(__file__).resolve().parents[1]
PKG = AGENTS_DIR / "partbridge_agents"
sys.path.insert(0, str(AGENTS_DIR))


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    for k in ("GOOGLE_API_KEY", "GOOGLE_GENAI_USE_VERTEXAI", "GOOGLE_CLOUD_PROJECT",
              "GOOGLE_CLOUD_LOCATION", "PARTBRIDGE_MODEL"):
        monkeypatch.delenv(k, raising=False)


def test_python_and_adk_versions():
    import google.adk
    assert sys.version_info[:2] == (3, 12)
    assert google.adk.__version__ == "2.13.0"


def test_role_agents_load_without_api_key():
    from partbridge_agents import agent
    assert agent.root_agent.name == "root_agent"
    assert len(agent.buyer_agent.tools) >= 2
    assert len(agent.supplier_agent.tools) >= 3
    assert agent.buyer_agent is not agent.supplier_agent


def test_model_from_env(monkeypatch):
    from partbridge_agents import config
    assert config.get_model_name() == config.DEFAULT_MODEL
    monkeypatch.setenv("PARTBRIDGE_MODEL", "some-other-model")
    assert config.get_model_name() == "some-other-model"


def test_check_gemini_config(monkeypatch):
    from partbridge_agents import config
    assert config.check_gemini_config()  # no key -> problem reported
    monkeypatch.setenv("GOOGLE_API_KEY", "dummy-not-a-real-key")
    assert config.check_gemini_config() == []
    assert "dummy" not in repr(config.get_settings())  # key never exposed
    monkeypatch.setenv("GOOGLE_GENAI_USE_VERTEXAI", "1")
    assert len(config.check_gemini_config()) == 2  # project + location


def test_adk_cli_discovers_agent():
    r = subprocess.run([sys.executable, "-m", "partbridge_agents.check_setup"],
                       cwd=AGENTS_DIR, capture_output=True, text=True, env={**os.environ})
    assert r.returncode == 0, r.stderr
    assert "entry point loads  : OK" in r.stdout


def test_no_secrets_in_shipped_files():
    pat = re.compile(r"AIza[0-9A-Za-z_\-]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY|\"private_key\"")
    for p in AGENTS_DIR.rglob("*"):
        if p.is_file() and "__pycache__" not in p.parts and p.suffix != ".pyc" and ".venv" not in p.parts:
            assert not pat.search(p.read_text(errors="ignore")), p


def test_example_env_has_placeholder_only():
    txt = (PKG / ".env.example").read_text()
    assert "GOOGLE_API_KEY=your-google-ai-studio-key" in txt


def test_no_direct_database_or_admin_access():
    # firebase_admin is permitted only for Firebase ID-token verification in api.py;
    # agents must never import Firestore/Storage clients or read tenant data directly.
    banned = ("google.cloud.firestore", "google.cloud.storage", "sqlalchemy", "sqlite3")
    for py in PKG.glob("*.py"):
        tree = ast.parse(py.read_text())
        for node in ast.walk(tree):
            names = []
            if isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom):
                names = [node.module or ""]
            for n in names:
                assert not n.startswith(banned), f"{py.name} imports {n}"
    api_tree = ast.parse((PKG / "api.py").read_text())
    firebase_admin_imports = [n for n in ast.walk(api_tree)
        if (isinstance(n, ast.Import) and any(a.name == "firebase_admin" for a in n.names))
        or (isinstance(n, ast.ImportFrom) and n.module == "firebase_admin")]
    assert firebase_admin_imports  # token verification only; no Firestore import
    assert not list(AGENTS_DIR.rglob("*service-account*.json"))
    assert not list(AGENTS_DIR.rglob("*adminsdk*.json"))


def test_requirements_pinned():
    for line in (AGENTS_DIR / "requirements.txt").read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            assert "==" in line, line
    assert "google-adk==2.13.0" in (AGENTS_DIR / "requirements.txt").read_text()


def test_agent_runs_end_to_end_with_stub_model():
    """Runs the real ADK Runner/session loop with a stub model (no network)."""
    import asyncio

    from google.adk.models.base_llm import BaseLlm
    from google.adk.models.llm_response import LlmResponse
    from google.adk.runners import InMemoryRunner
    from google.genai import types

    from partbridge_agents.agent import root_agent

    seen = {}

    class StubLlm(BaseLlm):
        async def generate_content_async(self, llm_request, stream=False):
            seen["tools"] = list(llm_request.tools_dict)
            seen["system"] = str(llm_request.config.system_instruction)
            yield LlmResponse(content=types.Content(
                role="model", parts=[types.Part(text="stub-reply")]))

    agent = root_agent.model_copy(update={"model": StubLlm(model="stub")})

    async def go():
        runner = InMemoryRunner(agent=agent, app_name="t")
        s = await runner.session_service.create_session(app_name="t", user_id="u")
        out = []
        async for ev in runner.run_async(
                user_id="u", session_id=s.id,
                new_message=types.Content(role="user", parts=[types.Part(text="hi")])):
            if ev.content and ev.content.parts and ev.content.parts[0].text:
                out.append(ev.content.parts[0].text)
        return out

    assert asyncio.run(go()) == ["stub-reply"]
    assert "search_catalogue" in seen["tools"]
    assert "request_supplier_quotations" not in seen["tools"]
    assert "Buyer Agent" in seen["system"]
