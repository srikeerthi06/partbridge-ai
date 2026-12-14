"""Offline setup check:  python -m partbridge_agents.check_setup  (run from agents/).

Loads the ADK entry point and reports Gemini configuration WITHOUT calling the
model and without printing any secret.
"""
from __future__ import annotations

import sys
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).with_name(".env"), override=False)

from .config import check_gemini_config, get_settings  # noqa: E402


def main() -> int:
    import google.adk as adk

    from .agent import root_agent

    s = get_settings()
    print(f"google-adk version : {adk.__version__}")
    print(f"python             : {sys.version.split()[0]}")
    print(f"root_agent         : {root_agent.name} (model={root_agent.model}, tools={len(root_agent.tools)})")
    print(f"auth mode          : {'Vertex AI' if s.use_vertexai else 'Google AI Studio API key'}")
    print(f"API key present    : {s.has_api_key}")
    problems = check_gemini_config()
    for p in problems:
        print(f"WARNING            : {p}")
    print("entry point loads  : OK")
    print("gemini configured  : " + ("OK" if not problems else "NOT YET (see warnings; set values in .env)"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
