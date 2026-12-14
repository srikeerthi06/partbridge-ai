# Stage 2A completion report - Google ADK setup

**Status: COMPLETE** (setup only; no Buyer/Supplier workflows, no deployment).

## Delivery type: PATCH, not the full project
The uploaded ZIP contained 217 files with **no folder structure** (every entry
sits at the ZIP root; 15 file names repeat, e.g. 15x `SKILL.md`, 5x
`android_setup.md`). The original tree cannot be recovered from it, so this
ZIP contains only the files Stage 2A adds or changes, at the paths the project
documents (`agents/partbridge_agents/` per README and its `.env.example`
comment). Unzip it over your project root; nothing else is touched.

| Path | Change |
|---|---|
| `agents/partbridge_agents/agent.py` | **modified** - was the stock `adk create` stub (hard-coded model); now reads model from env, `tools=[]`, no-data instruction. `root_agent` name kept |
| `agents/partbridge_agents/__init__.py` | unchanged content (re-supplied identical) |
| `agents/partbridge_agents/config.py` | new - env-based Gemini settings |
| `agents/partbridge_agents/check_setup.py` | new - offline check |
| `agents/partbridge_agents/.env.example` | **modified** - adds Vertex option + `PARTBRIDGE_MODEL`; placeholders only |
| `agents/requirements.txt`, `requirements.lock.txt`, `requirements-dev.txt`, `.python-version` | new |
| `agents/tests/test_stage2a_setup.py` | new - 10 tests |
| `docs/STAGE_2A_ADK_SETUP.md`, `docs/STAGE_2A_COMPLETION_REPORT.md` | new |
| `README.md` | **modified** - added a Stage 2A section and two doc links (original text otherwise intact) |

Not touched: frontend (`src/`), Stage 1 (`functions/`), rules, `firebase.json`,
root `.env.example`, root `.gitignore` (already ignores `.env`, `.venv`, `__pycache__`),
`agents/partbridge_agents/.gitignore` (already ignores `.env`, `.adk/`).

## Requirements
| # | Task | Result |
|---|---|---|
| 1 | ADK 2.13.0 on Python 3.12 | `google-adk==2.13.0` installed on 3.12.3; `pip check` clean; fresh venv from the lock file reproduced it |
| 2 | Gemini via env vars | `GOOGLE_API_KEY` / Vertex vars / `PARTBRIDGE_MODEL`; key never printed or stored |
| 3 | ADK structure | `agents/` + `partbridge_agents/` with `root_agent`; discovered by `adk web` (`/list-apps` -> `["partbridge_agents"]`) |
| 4 | Pinned deps | `requirements.txt` (direct pin), `requirements.lock.txt` (48 pinned packages), dev file |
| 5 | `.env.example` | placeholders only |
| 6 | Entry point loads/runs | see below |
| 7 | Docs | `docs/STAGE_2A_ADK_SETUP.md` + README section |

## Verification run
| Check | Result |
|---|---|
| `python -m partbridge_agents.check_setup` | PASSED (loads; warns that no key is set, as expected) |
| `pytest agents/tests` | **10/10 passed** (versions, load without key, env model, config checks, CLI load, secret scan, no DB/admin imports, pinned reqs, end-to-end Runner loop with stub model confirming zero tools sent) |
| `adk web agents` | started; `GET /list-apps` -> 200 `["partbridge_agents"]` |
| `adk run partbridge_agents "hello"` (no key) | loads, creates session, fails at the model call with ADK's "No API key was provided" - expected |
| Stage 1 regression (`functions` rebuilt in a scratch copy) | `npm test` **81/81 passed**; eslint clean. Run on Node 22 (project asks for 24) |
| Secret scan of patch | no keys / private keys / service-account files |

## NOT verified
- **A live Gemini response** - no API key was available (and none was used). Please run `adk run partbridge_agents "Hello"` with your key.
- Availability of model `gemini-3.5-flash` for your account (override with `PARTBRIDGE_MODEL`).
- Stage 1 emulator/rules tests (`test:emulator`, `test:rules`) - still need the Firestore emulator, as in the Stage 1 report. `npm run build` was not re-run (no frontend change, and the frontend tree could not be reconstructed).
- Windows PowerShell commands in the docs were written, not executed (verified on Linux).

## Security
No real keys; no Firebase Admin credentials; `agents/` imports no Firestore/Storage/SQL client (test-enforced); agent has no tools. Planned for Stage 2B: agents call the Stage 1 Cloud Functions as an authenticated user only.
