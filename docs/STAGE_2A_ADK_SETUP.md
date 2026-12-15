# Stage 2A - Google ADK setup

Scope: ADK project skeleton, Gemini configuration, pinned dependencies, local
verification. **No Buyer/Supplier workflows, no tools, no data access yet.**

## Layout

```
agents/
  .python-version            3.12
  requirements.txt           google-adk==2.13.0 (the one direct dependency)
  requirements.lock.txt      every package pinned (resolved on Python 3.12)
  requirements-dev.txt       adds pytest==8.4.2
  partbridge_agents/         the ADK agent package (what `adk run/web` loads)
    __init__.py              imports agent
    agent.py                 defines root_agent (no tools)
    config.py                reads Gemini settings from environment variables
    check_setup.py           offline check, prints no secrets
    .env.example             placeholders only
  tests/test_stage2a_setup.py
```

ADK convention: `agents/` is the *agents directory*, `agents/partbridge_agents/`
is one agent package exposing `root_agent`.

## Install (Windows 11 PowerShell)

Python **3.12** is required (`py -3.12 --version`).

```powershell
cd C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai
py -3.12 -m venv agents\.venv
agents\.venv\Scripts\Activate.ps1
pip install -r agents/requirements.txt          # or requirements-dev.txt for tests
```

macOS/Linux: `python3.12 -m venv agents/.venv && source agents/.venv/bin/activate`.

For a byte-for-byte reproducible install use `pip install -r agents/requirements.lock.txt`.

## Configure Gemini

```powershell
Copy-Item agents\partbridge_agents\.env.example agents\partbridge_agents\.env
```

Edit `.env` (git-ignored) and set **one** mode:

| Mode | Variables |
|---|---|
| Google AI Studio (default) | `GOOGLE_GENAI_USE_VERTEXAI=0`, `GOOGLE_API_KEY=<your key>` |
| Vertex AI | `GOOGLE_GENAI_USE_VERTEXAI=1`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, plus Application Default Credentials (`gcloud auth application-default login`) |

Optional `PARTBRIDGE_MODEL` overrides the model (default `gemini-3.5-flash`,
ADK 2.13's own default). Variables already set in your shell win over `.env`.

## Verify

```powershell
cd agents
python -m partbridge_agents.check_setup      # loads root_agent, reports config, no model call
python -m pytest -q                          # 10 offline tests (needs requirements-dev.txt)
adk run partbridge_agents "Hello"            # real Gemini call: needs a valid key
adk web .                                    # dev UI on http://localhost:8000
```

## Security rules for the agents (enforced by tests where possible)

- Never commit `.env`; only `.env.example` with placeholders is tracked.
- The Gemini key stays in the Python environment only - never in React code.
- **No Firebase Admin credentials** (no service-account JSON, no `firebase_admin`
  import) in `agents/`. `test_no_direct_database_or_admin_access` fails if added.
- **No direct database access.** Agents never import Firestore/Storage/SQL
  clients. From Stage 2B they may only call the Stage 1 Cloud Functions as an
  authenticated user, so Stage 1's RBAC, tenant isolation and validation apply.
- `root_agent` has `tools=[]`; a test asserts the model receives no tools.

## Known limits

- A live Gemini call was not made (no key in the build environment); the run
  loop is verified with a stub model. Confirm with `adk run` and your own key.
- `gemini-3.5-flash` availability depends on your Google account/region; set
  `PARTBRIDGE_MODEL` if it is not available to you.
