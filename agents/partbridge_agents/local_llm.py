"""Zero-cost Local LLM Provider abstraction (Ollama gemma3:4b / qwen2.5:1.5b) with strict security & CPU fallback."""
from __future__ import annotations

import abc
import base64
import json
import os
import re
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Literal, Optional

import requests

from .speech.language_manager import DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES, LanguageCode, build_language_directive, normalize_language

LOCAL_DEFAULT_LLM_MODEL = "gemma3:4b"
LOCAL_FALLBACK_LLM_MODEL = "qwen2.5:1.5b"
_THINK_BLOCK_RE = re.compile(r"<think>[\s\S]*?</think>", re.I)


class LocalLLMUnavailableError(RuntimeError):
    """Raised when the configured local LLM runtime cannot serve the request (never falls back to paid cloud)."""


@dataclass(frozen=True)
class LocalLLMResult:
    reply: str
    model: str
    device_used: str  # "gpu_auto" | "cpu_fallback"
    latency_ms: float
    tool_calls_executed: list[str] = field(default_factory=list)
    used_paid_api: bool = False


def get_llm_provider_mode() -> Literal["gemini", "ollama"]:
    """Determine explicit LLM backend: 'ollama' (local zero-cost) or 'gemini' (explicit dev option)."""
    raw = os.getenv("PARTBRIDGE_LLM_PROVIDER", "gemini").strip().lower()
    if raw in ("ollama", "local", "local_ollama"):
        return "ollama"
    return "gemini"


def _ollama_tool_schemas(role: str) -> tuple[list[dict[str, Any]], dict[str, Callable[..., dict[str, Any]]]]:
    """Return strict role-scoped Ollama tool definitions mirroring ADK Buyer/Supplier agents."""
    from . import tools as _tools_mod

    def _opt(name: str) -> Optional[Callable[..., dict[str, Any]]]:
        fn = getattr(_tools_mod, name, None)
        return fn if callable(fn) else None

    if role == "buyer":
        schemas = [
            {
                "type": "function",
                "function": {
                    "name": "search_catalogue",
                    "description": "Search public supplier spare-parts catalogue. Available only to authenticated buyers.",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "part_number": {"type": "string", "description": "Part number e.g. 6205-2RS"},
                            "machine_model": {"type": "string", "description": "Machine model e.g. HAAS-VF2"},
                            "brand": {"type": "string", "description": "Brand e.g. SKF"},
                            "keywords": {"type": "string", "description": "General spare-part keywords"},
                        },
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "list_my_quotations_and_orders",
                    "description": "List only the signed-in buyer's quotations or orders.",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "kind": {"type": "string", "enum": ["quotations", "orders"]},
                        },
                        "required": ["kind"],
                    },
                },
            },
        ]
        fns = {
            k: fn
            for k in ("search_catalogue", "list_my_quotations_and_orders")
            if (fn := _opt(k)) is not None
        }
        return schemas, fns

    if role == "supplier":
        schemas = [
            {
                "type": "function",
                "function": {
                    "name": "list_own_inventory",
                    "description": "List only the signed-in supplier's own active private inventory items.",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "low_stock_only": {"type": "boolean"},
                            "limit": {"type": "integer"},
                        },
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "search_own_inventory",
                    "description": "Search only the signed-in supplier's private stock and pricing.",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "part_number": {"type": "string"},
                            "machine_model": {"type": "string"},
                            "keywords": {"type": "string"},
                        },
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "list_my_quotations_and_orders",
                    "description": "List only the signed-in supplier's own incoming quotation requests or orders.",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "kind": {"type": "string", "enum": ["quotations", "orders"]},
                        },
                        "required": ["kind"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "prepare_quotation_draft",
                    "description": "Prepare an advisory quotation draft from own live stock (never submits).",
                    "parameters": {
                        "type": "object",
                        "properties": {"quote_id": {"type": "string"}},
                        "required": ["quote_id"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "list_incoming_supplier_calls",
                    "description": "List incoming AI buyer call enquiries assigned solely to your supplier account.",
                    "parameters": {
                        "type": "object",
                        "properties": {"limit": {"type": "integer"}},
                    },
                },
            },
        ]
        fns = {
            k: fn
            for k in (
                "list_own_inventory",
                "search_own_inventory",
                "list_my_quotations_and_orders",
                "prepare_quotation_draft",
                "list_incoming_supplier_calls",
            )
            if (fn := _opt(k)) is not None
        }
        return schemas, fns

    raise ValueError(f"Unsupported role '{role}'.")


class LocalLLMProvider(abc.ABC):
    """Provider-independent local LLM interface (zero paid cloud fallback)."""

    @abc.abstractmethod
    def is_available(self) -> bool:
        """Return True when the local runtime and selected quantized model are ready."""

    @abc.abstractmethod
    def load_model(self, *, num_gpu: Optional[int] = None) -> dict[str, Any]:
        """Explicitly warm up the local model into VRAM/RAM."""

    @abc.abstractmethod
    def unload_model(self) -> dict[str, Any]:
        """Explicitly unload the local model from VRAM/RAM."""

    @abc.abstractmethod
    def analyze_image_bytes(self, *, image_bytes: bytes, prompt: str) -> str:
        """Analyze part photo bytes locally using multimodal Ollama (e.g. gemma3:4b)."""
        active_model, _ = self._resolve_active_model()
        b64 = base64.b64encode(image_bytes).decode("ascii")
        payload = {
            "model": active_model,
            "messages": [{"role": "user", "content": prompt, "images": [b64]}],
            "stream": False,
            "options": {"num_ctx": 4096, "temperature": 0.1, "num_predict": 420},
        }
        try:
            resp = requests.post(f"{self.base_url}/api/chat", json=payload, timeout=self.timeout_sec)
        except requests.RequestException as exc:
            raise LocalLLMUnavailableError(f"Local Ollama vision connection failed: {type(exc).__name__}") from exc
        if resp.status_code >= 400:
            raise LocalLLMUnavailableError(f"Ollama vision error ({resp.status_code}).")
        try:
            data = resp.json()
        except ValueError as exc:
            raise LocalLLMUnavailableError("Ollama returned invalid JSON response.") from exc
        return str((data.get("message") or {}).get("content") or "").strip()

    def generate_agent_reply(
        self,
        *,
        role: Literal["buyer", "supplier"],
        message: str,
        language: LanguageCode = DEFAULT_LANGUAGE,
        history: Optional[list[dict[str, str]]] = None,
        prefer_cpu: bool = False,
    ) -> LocalLLMResult:
        """Execute multilingual Buyer/Supplier reasoning + authenticated Firebase tools locally."""


class OllamaLocalLLMProvider(LocalLLMProvider):
    """Ollama zero-cost local runtime supporting GPU offload + automatic CPU fallback."""

    def __init__(
        self,
        *,
        base_url: Optional[str] = None,
        model: Optional[str] = None,
        fallback_model: Optional[str] = None,
        timeout_sec: float = 90.0,
    ) -> None:
        self.base_url = (base_url or os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434")).rstrip("/")
        self.model = (model or os.getenv("OLLAMA_MODEL", LOCAL_DEFAULT_LLM_MODEL)).strip()
        self.fallback_model = (
            fallback_model if fallback_model is not None else os.getenv("OLLAMA_FALLBACK_MODEL", LOCAL_FALLBACK_LLM_MODEL)
        ).strip()
        self.timeout_sec = timeout_sec

    @staticmethod
    def _model_matches(models: list[dict[str, Any]], target_model: str) -> bool:
        if not target_model:
            return False
        target_base = target_model.split(":", 1)[0]
        return any(
            m.get("name") == target_model or (m.get("name") or "").split(":", 1)[0] == target_base
            for m in models
        )

    @staticmethod
    def _fallback_enabled() -> bool:
        raw = os.getenv("OLLAMA_ENABLE_FALLBACK", "1").strip().lower()
        return raw not in ("0", "false", "no", "off")

    def _fetch_installed_models(self, timeout_sec: float = 3.0) -> tuple[bool, list[dict[str, Any]]]:
        try:
            resp = requests.get(f"{self.base_url}/api/tags", timeout=timeout_sec)
            if resp.status_code != 200:
                return False, []
            return True, (resp.json().get("models") or [])
        except (requests.RequestException, ValueError):
            return False, []

    def list_installed_models(self) -> list[dict[str, Any]]:
        _, models = self._fetch_installed_models(timeout_sec=3.0)
        return models

    def running_models(self) -> list[dict[str, Any]]:
        try:
            resp = requests.get(f"{self.base_url}/api/ps", timeout=3.0)
            if resp.status_code != 200:
                return []
            return resp.json().get("models") or []
        except (requests.RequestException, ValueError):
            return []

    def is_available(self) -> bool:
        models = self.list_installed_models()
        return self._model_matches(models, self.model)

    def check_health(self, *, timeout_sec: float = 1.5) -> dict[str, Any]:
        """Verify local Ollama connectivity and model availability without secrets or downloads."""
        reachable, models = self._fetch_installed_models(timeout_sec=timeout_sec)
        names = [str(m.get("name")) for m in models if m.get("name")]
        default_ok = self._model_matches(models, self.model)
        fallback_ok = bool(self.fallback_model) and self._model_matches(models, self.fallback_model)
        if not reachable:
            status = "unavailable"
        elif default_ok:
            status = "ok"
        elif fallback_ok and self._fallback_enabled():
            status = "degraded"
        else:
            status = "unavailable"
        return {
            "reachable": reachable,
            "status": status,
            "default_model": self.model,
            "default_model_available": default_ok,
            "fallback_model": self.fallback_model or None,
            "fallback_model_available": fallback_ok,
            "installed_models": names,
        }

    def load_model(self, *, num_gpu: Optional[int] = None) -> dict[str, Any]:
        opts: dict[str, Any] = {"num_ctx": 4096}
        if num_gpu is not None:
            opts["num_gpu"] = int(num_gpu)
        try:
            resp = requests.post(
                f"{self.base_url}/api/generate",
                json={"model": self.model, "prompt": "", "keep_alive": "10m", "options": opts},
                timeout=self.timeout_sec,
            )
        except requests.RequestException as exc:
            raise LocalLLMUnavailableError(f"Local Ollama connection failed: {type(exc).__name__}") from exc
        if resp.status_code >= 400:
            raise LocalLLMUnavailableError(f"Ollama load failed ({resp.status_code}).")
        return {"loaded": True, "model": self.model, "running": self.running_models()}

    def unload_model(self) -> dict[str, Any]:
        try:
            requests.post(
                f"{self.base_url}/api/generate",
                json={"model": self.model, "prompt": "", "keep_alive": 0},
                timeout=10.0,
            )
        except requests.RequestException:
            pass
        return {"unloaded": True, "model": self.model, "running": self.running_models()}

    def _post_chat(
        self,
        *,
        model_name: Optional[str] = None,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        num_gpu: Optional[int],
        use_native_tools: bool = True,
    ) -> tuple[dict[str, Any], bool]:
        chosen_model = model_name or self.model
        options: dict[str, Any] = {"num_ctx": 4096, "temperature": 0.2, "repeat_penalty": 1.15, "num_predict": 320}
        if num_gpu is not None:
            options["num_gpu"] = int(num_gpu)
        payload: dict[str, Any] = {
            "model": chosen_model,
            "messages": messages,
            "stream": False,
            "options": options,
        }
        if use_native_tools and tools:
            payload["tools"] = tools
        resp = requests.post(f"{self.base_url}/api/chat", json=payload, timeout=self.timeout_sec)
        if resp.status_code == 400 and use_native_tools and "does not support tools" in resp.text.lower():
            # Fallback cleanly to prompt-based JSON tool calling on models without native Ollama tool tags (e.g. gemma3:4b).
            return self._post_chat(
                model_name=chosen_model,
                messages=messages,
                tools=tools,
                num_gpu=num_gpu,
                use_native_tools=False,
            )[0], False
        if resp.status_code >= 400:
            err_text = resp.text[:300]
            raise LocalLLMUnavailableError(f"Ollama error ({resp.status_code}): {err_text}")
        try:
            return resp.json(), use_native_tools
        except ValueError as exc:
            raise LocalLLMUnavailableError("Ollama returned invalid JSON response.") from exc

    def _resolve_active_model(self) -> tuple[str, bool]:
        """Select primary local model or optional qwen2.5:1.5b fallback without downloading."""
        reachable, models = self._fetch_installed_models(timeout_sec=3.0)
        if not reachable:
            raise LocalLLMUnavailableError(
                "Local Ollama runtime is not reachable. Never falls back to paid cloud APIs."
            )
        if self._model_matches(models, self.model):
            fallback_avail = bool(self.fallback_model) and self._model_matches(models, self.fallback_model)
            return self.model, fallback_avail and self._fallback_enabled()
        if (
            self._fallback_enabled()
            and self.fallback_model
            and self.fallback_model != self.model
            and self._model_matches(models, self.fallback_model)
        ):
            return self.fallback_model, False
        raise LocalLLMUnavailableError(
            f"Local Ollama model '{self.model}' is not running or not installed. Never falls back to paid cloud APIs."
        )

    def analyze_image_bytes(self, *, image_bytes: bytes, prompt: str) -> str:
        """Analyze part photo bytes locally using multimodal Ollama (e.g. gemma3:4b)."""
        active_model, _ = self._resolve_active_model()
        b64 = base64.b64encode(image_bytes).decode("ascii")
        payload = {
            "model": active_model,
            "messages": [{"role": "user", "content": prompt, "images": [b64]}],
            "stream": False,
            "options": {"num_ctx": 4096, "temperature": 0.1, "num_predict": 420},
        }
        try:
            resp = requests.post(f"{self.base_url}/api/chat", json=payload, timeout=self.timeout_sec)
        except requests.RequestException as exc:
            raise LocalLLMUnavailableError(f"Local Ollama vision connection failed: {type(exc).__name__}") from exc
        if resp.status_code >= 400:
            raise LocalLLMUnavailableError(f"Ollama vision error ({resp.status_code}).")
        try:
            data = resp.json()
        except ValueError as exc:
            raise LocalLLMUnavailableError("Ollama returned invalid JSON response.") from exc
        return str((data.get("message") or {}).get("content") or "").strip()

    def generate_agent_reply(
        self,
        *,
        role: Literal["buyer", "supplier"],
        message: str,
        language: LanguageCode = DEFAULT_LANGUAGE,
        history: Optional[list[dict[str, str]]] = None,
        prefer_cpu: bool = False,
    ) -> LocalLLMResult:
        active_model, can_model_fallback = self._resolve_active_model()
        from . import agent as _agent_mod

        lang = normalize_language(language, fallback=DEFAULT_LANGUAGE)
        default_buyer = (
            "You are PARTBRIDGE AI's Buyer Agent. Never invent stock, prices, suppliers, or delivery dates, "
            "and never request quotations or place orders without explicit UI confirmation."
        )
        default_supplier = (
            "You are PARTBRIDGE AI's Supplier Agent. Access only your own private inventory, quotations, and orders; "
            "never access other suppliers' data or commit quotations/orders from chat alone."
        )
        raw_system = (
            getattr(_agent_mod, "BUYER_INSTRUCTIONS", default_buyer)
            if role == "buyer"
            else getattr(_agent_mod, "SUPPLIER_INSTRUCTIONS", default_supplier)
        )
        lang_info = SUPPORTED_LANGUAGES[lang]
        if lang != "mr-IN":
            # Strip Marathi-primary wording on non-Marathi turns so 4B local weights do not drift across Devanagari languages.
            raw_system = (
                raw_system.replace("Marathi (mr-IN, primary and default language), ", "")
                .replace("Always reply in the user's selected/requested language (defaulting to Marathi when unspecified)", f"Always reply STRICTLY in {lang_info.english_name} ({lang_info.native_label} / {lang})")
                .replace("Always reply in the supplier's selected/requested language (defaulting to Marathi when unspecified)", f"Always reply STRICTLY in {lang_info.english_name} ({lang_info.native_label} / {lang})")
            )
        directive = build_language_directive(lang)
        tools, tool_map = _ollama_tool_schemas(role)
        tool_specs = "; ".join(
            f"{s['function']['name']}({', '.join((s['function'].get('parameters', {}).get('properties') or {}).keys())}): {s['function']['description']}"
            for s in tools
            if s.get("function", {}).get("name") in tool_map
        )
        tool_guide = (
            "TOOLS AVAILABLE: " + tool_specs + "\n"
            "TOOL CALLING RULE: For general greetings or platform-help questions, reply directly in plain text without calling tools. "
            "Whenever the user mentions a concrete machine model, part number, brand, spare-part search query, "
            "own inventory/stock query, or specific quotation/order lookup, call the matching tool FIRST "
            "by outputting ONLY a single raw JSON object in this exact format and NO other text:\n"
            "{\"tool\": \"<tool_name>\", \"arguments\": {<param>: \"<value>\"}}\n"
            "Parameter rules: Put ONLY the bare part code (e.g. '6205-2RS') in part_number, brand (e.g. 'SKF') in brand, "
            "machine code (e.g. 'HAAS-VF2') in machine_model, and a space-separated string in keywords. "
            "When calling list_own_inventory for general inventory queries, omit low_stock_only or set it to false (only set true if user specifically asks for low stock). "
            f"Only after receiving the Tool result JSON (or if answering general help/asking for missing part details), reply concisely strictly in {lang_info.english_name} ({lang_info.native_label})."
        )
        system_prompt = f"{directive}\n\n{raw_system}\n\n{tool_guide}"

        messages: list[dict[str, Any]] = [{"role": "system", "content": system_prompt}]
        for turn in (history or [])[-8:]:
            r = "assistant" if turn.get("role") == "assistant" else "user"
            t = (turn.get("text") or "").strip()
            if t:
                messages.append({"role": r, "content": t})
        messages.append({"role": "user", "content": message})

        t0 = time.perf_counter()
        device_used = "cpu_fallback" if prefer_cpu else "gpu_auto"
        num_gpu: Optional[int] = 0 if prefer_cpu else None
        use_native_tools = True
        executed_tools: list[str] = []
        seen_calls: set[str] = set()

        for step_idx in range(5):
            try:
                data, use_native_tools = self._post_chat(
                    model_name=active_model,
                    messages=messages,
                    tools=tools,
                    num_gpu=num_gpu,
                    use_native_tools=use_native_tools,
                )
            except LocalLLMUnavailableError as exc:
                msg_low = str(exc).lower()
                if num_gpu != 0 and any(k in msg_low for k in ("cuda", "vram", "out of memory", "alloc", "cublas")):
                    num_gpu = 0
                    device_used = "cpu_fallback"
                    try:
                        data, use_native_tools = self._post_chat(
                            model_name=active_model,
                            messages=messages,
                            tools=tools,
                            num_gpu=0,
                            use_native_tools=use_native_tools,
                        )
                    except LocalLLMUnavailableError:
                        if can_model_fallback and active_model != self.fallback_model:
                            active_model = self.fallback_model
                            can_model_fallback = False
                            data, use_native_tools = self._post_chat(
                                model_name=active_model,
                                messages=messages,
                                tools=tools,
                                num_gpu=0,
                                use_native_tools=True,
                            )
                        else:
                            raise
                elif can_model_fallback and active_model != self.fallback_model and any(
                    k in msg_low for k in ("not found", "memory", "model", "500")
                ):
                    active_model = self.fallback_model
                    can_model_fallback = False
                    data, use_native_tools = self._post_chat(
                        model_name=active_model,
                        messages=messages,
                        tools=tools,
                        num_gpu=num_gpu,
                        use_native_tools=True,
                    )
                else:
                    raise
            except requests.RequestException as exc:
                raise LocalLLMUnavailableError(f"Local Ollama connection failed: {type(exc).__name__}") from exc

            assistant_msg = data.get("message") or {}
            tool_calls = assistant_msg.get("tool_calls") or []
            raw_reply = (assistant_msg.get("content") or "").strip()
            clean_reply = _THINK_BLOCK_RE.sub("", raw_reply).strip() or raw_reply

            # Parse prompt-based JSON tool call when native Ollama tool_calls wasn't emitted.
            if not tool_calls and clean_reply and '"tool"' in clean_reply and step_idx < 3:
                decoder = json.JSONDecoder()
                for m in re.finditer(r"\{", clean_reply):
                    try:
                        parsed_tc, _ = decoder.raw_decode(clean_reply[m.start():])
                    except json.JSONDecodeError:
                        continue
                    if isinstance(parsed_tc, dict) and isinstance(parsed_tc.get("tool"), str):
                        tool_calls = [{
                            "function": {
                                "name": parsed_tc["tool"],
                                "arguments": parsed_tc.get("arguments") or {},
                            }
                        }]
                        break

            messages.append(assistant_msg)

            if not tool_calls:
                reply = clean_reply
                if not reply:
                    raise LocalLLMUnavailableError("Local Ollama model returned an empty reply.")
                return LocalLLMResult(
                    reply=reply,
                    model=active_model,
                    device_used=device_used,
                    latency_ms=round((time.perf_counter() - t0) * 1000, 1),
                    tool_calls_executed=executed_tools,
                    used_paid_api=False,
                )

            for tc in tool_calls:
                fn_block = tc.get("function") or {}
                fn_name = fn_block.get("name", "")
                raw_args = fn_block.get("arguments") or {}
                if isinstance(raw_args, str):
                    try:
                        raw_args = json.loads(raw_args)
                    except json.JSONDecodeError:
                        raw_args = {}
                if not isinstance(raw_args, dict):
                    raw_args = {}
                clean_args = {k: v for k, v in raw_args.items() if v is not None}
                call_sig = f"{fn_name}:{json.dumps(clean_args, sort_keys=True)}"
                target_fn = tool_map.get(fn_name)
                if call_sig in seen_calls:
                    tool_result: dict[str, Any] = {
                        "notice": "Already executed with identical arguments. Write the final plain-text answer now without calling tools."
                    }
                elif target_fn is None:
                    tool_result = {"success": False, "error": f"Tool '{fn_name}' is not permitted for role '{role}'."}
                else:
                    seen_calls.add(call_sig)
                    executed_tools.append(fn_name)
                    try:
                        tool_result = target_fn(**clean_args)
                    except (TypeError, ValueError, AttributeError):
                        tool_result = {"success": False, "error": f"Invalid arguments for tool '{fn_name}'."}
                post_tool_lang = {
                    "hi-IN": "केवल शुद्ध हिन्दी (जैसे 'के लिए', 'उपलब्ध है', 'दिन', 'कृपया') में संक्षिप्त उत्तर दें। मराठी शब्दों ('साठी', 'आहे', 'आहेत', 'याची', 'नग') का उपयोग बिलकुल न करें। यदि JSON में unitPrice नहीं है, तो किसी भी कीमत या ₹ का अनुमान न लगाएं।",
                    "mr-IN": "केवळ मराठीत (उदा. 'साठी', 'उपलब्ध आहे', 'दिवस') थोडक्यात उत्तर द्या. JSON मध्ये unitPrice नसल्यास कोणतीही ₹ किंमत सांगू नका.",
                    "te-IN": "కేవలం తెలుగులో మాత్రమే (ఉదా. 'కోసం', 'అందుబాటులో ఉంది', 'రోజులు') క్లుప్తంగా సమాధానం ఇవ్వండి. JSON‌లో unitPrice లేకపోతే ₹ ధర చెప్పవద్దు.",
                    "en-IN": "Answer concisely in clear English only. Never invent ₹ prices if unitPrice is absent.",
                }[lang]
                final_hint = (
                    "FINAL STEP: Do NOT call any tools or output JSON; write your final plain-text answer now."
                    if (step_idx >= 2 or call_sig in seen_calls)
                    else "Do NOT call another tool if this result already answers the query; write your final plain-text reply."
                )
                tool_msg = (
                    {
                        "role": "tool",
                        "tool_name": fn_name,
                        "content": (
                            json.dumps(tool_result, ensure_ascii=False)
                            + "\n[GROUNDING: Never infer warranty from 'grade' ('oem'/'genuine' is part grade only); "
                            + "if warranty/MOQ/price is 'unknown' or absent in JSON, report 'unknown'. "
                            + f"{final_hint} {post_tool_lang}]"
                        ),
                    }
                    if use_native_tools
                    else {
                        "role": "user",
                        "content": (
                            f"Tool '{fn_name}' result JSON: {json.dumps(tool_result, ensure_ascii=False)}\n"
                            "STRICT GROUNDING: Use ONLY facts and numbers present in that JSON. "
                            "If unitPrice is absent from catalogue matches, NEVER invent or estimate an INR price—instruct the buyer to request a quotation. "
                            "If records/matches is empty, state no matching records were found and do NOT invent stock/price numbers. "
                            "'grade' (such as 'oem', 'genuine', or 'aftermarket') is part grade ONLY, NEVER a warranty; unless a 'warranty' field exists and is not 'unknown', state warranty is 'unknown'. "
                            "If any specific field (such as warranty, MOQ, tax, delivery terms, or price) is absent or 'unknown' in JSON, state 'unknown' (not specified) and never guess. "
                            "Preserve machine models, brands, and part numbers verbatim.\n"
                            f"{final_hint}\n"
                            f"LANGUAGE INSTRUCTION: {post_tool_lang}"
                        ),
                    }
                )
                messages.append(tool_msg)

        raise LocalLLMUnavailableError("Local Ollama tool loop did not reach a final response.")
