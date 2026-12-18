"""Multilingual language manager with Marathi (mr-IN) as primary default."""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

LanguageCode = Literal["mr-IN", "te-IN", "en-IN", "hi-IN"]
DEFAULT_LANGUAGE: LanguageCode = "mr-IN"


@dataclass(frozen=True)
class LanguageInfo:
    code: LanguageCode
    native_label: str
    english_name: str
    script: str
    is_primary: bool = False


SUPPORTED_LANGUAGES: dict[LanguageCode, LanguageInfo] = {
    "mr-IN": LanguageInfo(code="mr-IN", native_label="मराठी", english_name="Marathi", script="Devanagari", is_primary=True),
    "te-IN": LanguageInfo(code="te-IN", native_label="తెలుగు", english_name="Telugu", script="Telugu"),
    "en-IN": LanguageInfo(code="en-IN", native_label="English", english_name="English", script="Latin"),
    "hi-IN": LanguageInfo(code="hi-IN", native_label="हिन्दी", english_name="Hindi", script="Devanagari"),
}

_MARATHI_MARKERS = ("मराठी", "मला", "पाहिजे", "आहे", "आहेत", "किंमत", "कृपया", "कोणता", "किती", "माहिती", "ळ")
_HINDI_MARKERS = ("हिन्दी", "हिंदी", "मुझे", "चाहिए", "हैं", "है", "कृपया", "कितना", "कीमत", "जानकारी")
_TECH_TOKEN_RE = re.compile(
    r"\b(?:[A-Za-z]{1,8}-[A-Za-z0-9-]*\d[\w-]*|\d{3,}-[\w-]+|\d{3,}[A-Za-z]+[\w-]*|[A-Z]\d{2,}[\w-]*|[A-Z]{2,}\d+[\w-]*|\d+(?:\.\d+)?\s*(?:mm|cm|kg|INR|USD|EUR|V|Hz|kW|RPM))\b"
)


def is_supported_language(code: str | None) -> bool:
    return isinstance(code, str) and code.strip() in SUPPORTED_LANGUAGES


def normalize_language(code: str | None, *, fallback: LanguageCode = DEFAULT_LANGUAGE) -> LanguageCode:
    if not code or not code.strip():
        return fallback
    clean = code.strip()
    if clean in SUPPORTED_LANGUAGES:
        return clean  # type: ignore[return-value]
    lower = clean.lower()
    alias_map: dict[str, LanguageCode] = {
        "mr": "mr-IN", "mar": "mr-IN", "marathi": "mr-IN",
        "te": "te-IN", "tel": "te-IN", "telugu": "te-IN",
        "en": "en-IN", "eng": "en-IN", "english": "en-IN", "en-us": "en-IN", "en-gb": "en-IN",
        "hi": "hi-IN", "hin": "hi-IN", "hindi": "hi-IN",
    }
    if lower in alias_map:
        return alias_map[lower]
    raise ValueError(f"Unsupported language '{code}'. Supported: {', '.join(SUPPORTED_LANGUAGES.keys())}.")


def detect_script_language(text: str, *, default_lang: LanguageCode = DEFAULT_LANGUAGE) -> LanguageCode:
    """Heuristically detect Telugu, Marathi (primary Devanagari), Hindi, or English from text."""
    if not text:
        return default_lang
    if any("\u0C00" <= ch <= "\u0C7F" for ch in text):
        return "te-IN"
    if any("\u0900" <= ch <= "\u097F" for ch in text):
        if any(tok in text for tok in _MARATHI_MARKERS):
            return "mr-IN"
        if any(tok in text for tok in _HINDI_MARKERS):
            return "hi-IN"
        return "mr-IN" if default_lang in ("mr-IN", "hi-IN") else default_lang
    if any("a" <= ch.lower() <= "z" for ch in text):
        return "en-IN"
    return default_lang


def extract_technical_tokens(text: str) -> list[str]:
    """Extract technical model codes, part numbers, and units that must stay untranslated."""
    return list(dict.fromkeys(_TECH_TOKEN_RE.findall(text or "")))


_THOUSANDS_PART_RE = re.compile(r"\b(\d{1,2}),(\d{3})(-[A-Za-z0-9-]+)\b")
_SPACED_PART_SUFFIX_RE = re.compile(r"\b(\d{3,6}-\d{1,3})\s+([A-Za-z]{1,4}\b)")
_HYPHEN_CODE_CASE_RE = re.compile(r"\b([a-zA-Z]{2,8}-[a-zA-Z0-9-]*\d[a-zA-Z0-9-]*|\d{3,}[a-zA-Z]*-[a-zA-Z0-9-]+)\b")

_SPOKEN_DIGITS: dict[str, str] = {
    "zero": "0",
    "one": "1",
    "two": "2",
    "three": "3",
    "four": "4",
    "five": "5",
    "six": "6",
    "seven": "7",
    "eight": "8",
    "nine": "9",
}
_QUANTITY_PREFIX_WORDS = {"qty", "quantity", "qnty", "count"}
_QUANTITY_UNIT_WORDS = {
    "piece", "pieces", "pc", "pcs", "unit", "units", "nos", "no",
    "set", "sets", "pair", "pairs", "box", "boxes", "item", "items",
}
_HYPHEN_WORDS = {"dash", "hyphen", "minus"}
_CODE_PREFIX_WORDS = {"part", "code", "model", "sku", "number", "no", "pn", "serial"}
_WORD_PUNCT_RE = re.compile(r"^([^A-Za-z0-9]*)([A-Za-z0-9-]+)([^A-Za-z0-9]*)$")


def _split_word_punct(tok: str) -> tuple[str, str, str]:
    m = _WORD_PUNCT_RE.match(tok)
    if not m:
        return "", tok, ""
    return m.group(1), m.group(2), m.group(3)


def _is_spoken_digit(core: str) -> bool:
    return core.lower() in _SPOKEN_DIGITS


def _is_digit_token(core: str) -> bool:
    return _is_spoken_digit(core) or (len(core) == 1 and core.isdigit())


def _is_single_code_letter(core: str, prev_core: str, next_core: str) -> bool:
    if len(core) != 1 or not core.isalpha():
        return False
    if core in ("a", "i"):
        prev_is_code = (
            prev_core.lower() in _CODE_PREFIX_WORDS
            or _is_digit_token(prev_core)
            or (len(prev_core) == 1 and prev_core.isupper())
        )
        return prev_is_code and _is_digit_token(next_core)
    return True


def _is_code_chain_token(core: str, prev_core: str, next_core: str) -> bool:
    return _is_digit_token(core) or _is_single_code_letter(core, prev_core, next_core)


def _token_to_code_char(core: str) -> str:
    low = core.lower()
    if low in _SPOKEN_DIGITS:
        return _SPOKEN_DIGITS[low]
    if len(core) == 1 and core.isdigit():
        return core
    return core.upper()


def normalize_spoken_part_codes(raw_text: str) -> tuple[str, list[str], bool]:
    """Normalize spoken letter/digit sequences into alphanumeric industrial part codes.

    Examples:
        "R two five zero six" -> "R2506"
        "SKF six two zero five" -> "SKF 6205"
        "HAAS V F two" -> "HAAS VF2"
        "O two five zero six" -> "O2506" (preserves letter O vs digit 0)
    Returns (normalized_text, detected_codes, needs_confirmation).
    """
    text = (raw_text or "").strip()
    if not text:
        return "", [], False

    raw_tokens = text.split()
    parsed = [_split_word_punct(t) for t in raw_tokens]
    out_tokens: list[str] = []
    detected_codes: list[str] = []
    needs_confirm = False

    i = 0
    n = len(parsed)
    while i < n:
        leading, core, trailing = parsed[i]
        prev_core = parsed[i - 1][1] if i > 0 else ""
        next_core = parsed[i + 1][1] if i + 1 < n else ""
        low = core.lower()

        if low in _QUANTITY_PREFIX_WORDS and i + 1 < n:
            q_lead, q_core, q_trail = parsed[i + 1]
            if _is_spoken_digit(q_core) or (q_core.isdigit() and 1 <= len(q_core) <= 5):
                q_digit = _SPOKEN_DIGITS[q_core.lower()] if _is_spoken_digit(q_core) else q_core
                out_tokens.append(raw_tokens[i])
                out_tokens.append(f"{q_lead}{q_digit}{q_trail}")
                i += 2
                continue

        if (
            (_is_spoken_digit(core) or (core.isdigit() and 1 <= len(core) <= 5))
            and i + 1 < n
            and parsed[i + 1][1].lower() in _QUANTITY_UNIT_WORDS
        ):
            q_str = _SPOKEN_DIGITS[low] if _is_spoken_digit(core) else core
            out_tokens.append(f"{leading}{q_str}{trailing}")
            i += 1
            continue

        if _is_code_chain_token(core, prev_core, next_core):
            end = i + 1
            has_digit = _is_digit_token(core)
            has_letter = len(core) == 1 and core.isalpha()
            used_letter_o = core.upper() == "O"
            used_hyphen = False

            while end < n:
                _, t_core, _ = parsed[end]
                t_prev = parsed[end - 1][1]
                t_next = parsed[end + 1][1] if end + 1 < n else ""
                t_low = t_core.lower()

                if t_low in _QUANTITY_PREFIX_WORDS:
                    break
                if (
                    _is_digit_token(t_core)
                    and end + 1 < n
                    and parsed[end + 1][1].lower() in _QUANTITY_UNIT_WORDS
                ):
                    break
                if t_low in _HYPHEN_WORDS and end + 1 < n and _is_code_chain_token(t_next, t_core, ""):
                    used_hyphen = True
                    end += 1
                    continue
                if _is_code_chain_token(t_core, t_prev, t_next):
                    if _is_digit_token(t_core):
                        has_digit = True
                    if len(t_core) == 1 and t_core.isalpha():
                        has_letter = True
                        if t_core.upper() == "O":
                            used_letter_o = True
                    end += 1
                    continue
                break

            effective_end = end - 1 if parsed[end - 1][1].lower() in _HYPHEN_WORDS else end
            prev_was_prefix = prev_core.lower() in _CODE_PREFIX_WORDS
            should_merge = (
                effective_end - i >= 2
                and (has_digit or (has_letter and prev_was_prefix) or (has_letter and used_hyphen))
            )
            if should_merge:
                pieces: list[str] = []
                for k in range(i, effective_end):
                    p_core = parsed[k][1]
                    pieces.append("-" if p_core.lower() in _HYPHEN_WORDS else _token_to_code_char(p_core))
                code_str = "".join(pieces)
                out_tokens.append(f"{parsed[i][0]}{code_str}{parsed[effective_end - 1][2]}")
                detected_codes.append(code_str)
                if used_letter_o and has_digit:
                    needs_confirm = True
                i = effective_end
                continue

        out_tokens.append(raw_tokens[i])
        i += 1

    normalized = " ".join(out_tokens)
    normalized = re.sub(r"\s+", " ", normalized).strip()
    return normalized, list(dict.fromkeys(detected_codes)), needs_confirm


def normalize_technical_transcript(raw_text: str) -> tuple[str, list[str]]:
    """Normalize formatting artifacts and spoken part-code sequences conservatively.

    Preserves ordinary wording intact; fixes formatting artifacts such as thousands
    commas ('6,205-2RS' -> '6205-2RS'), split suffixes ('6205-2 RS' -> '6205-2RS'),
    lowercase hyphenated SKU casing ('haas-vf2' -> 'HAAS-VF2'), and clear spoken
    code sequences ('R two five zero six' -> 'R2506', 'SKF six two zero five' -> 'SKF 6205').
    """
    text = (raw_text or "").strip()
    if not text:
        return "", []
    text, _, _ = normalize_spoken_part_codes(text)
    text = _THOUSANDS_PART_RE.sub(r"\1\2\3", text)
    text = _SPACED_PART_SUFFIX_RE.sub(r"\1\2", text)
    text = _HYPHEN_CODE_CASE_RE.sub(lambda m: m.group(1).upper(), text)
    text = re.sub(r"\s+", " ", text).strip()
    return text, extract_technical_tokens(text)


def build_asr_confirmation_prompt(
    language: LanguageCode,
    *,
    candidate_tokens: list[str] | None = None,
) -> str:
    """Return a localized confirmation prompt when ASR confidence or SKU clarity is low."""
    lang = normalize_language(language)
    tok_hint = ", ".join(candidate_tokens) if candidate_tokens else ""
    if lang == "mr-IN":
        return (
            f"ऐकलेले तपशील ({tok_hint}) तपासा किंवा कृपया मशीन मॉडेल, ब्रँड आणि पार्ट नंबर पुन्हा स्पष्ट सांगा."
            if tok_hint
            else "कृपया मशीन मॉडेल, ब्रँड आणि पार्ट नंबर पुन्हा स्पष्ट सांगा किंवा मजकूर तपासून पाठवा."
        )
    if lang == "te-IN":
        return (
            f"గుర్తించిన వివరాలు ({tok_hint}) సరైనవో లేదో నిర్ధారించండి లేదా పార్ట్ నంబర్‌ను మళ్లీ స్పష్టంగా చెప్పండి."
            if tok_hint
            else "దయచేసి మెషిన్ మోడల్, బ్రాండ్ మరియు పార్ట్ నంబర్‌ను మళ్లీ స్పష్టంగా చెప్పండి."
        )
    if lang == "hi-IN":
        return (
            f"सुने गए कोड ({tok_hint}) की पुष्टि करें या कृपया मशीन मॉडल, ब्रांड और पार्ट नंबर फिर से स्पष्ट बताएं।"
            if tok_hint
            else "कृपया मशीन मॉडल, ब्रांड और पार्ट नंबर फिर से स्पष्ट बताएं या भेजने से पहले जांचें।"
        )
    return (
        f"Please confirm the recognized technical identifiers ({tok_hint}) or repeat the machine model, brand, and part number clearly."
        if tok_hint
        else "Please repeat the machine model, brand, and part number clearly or verify before sending."
    )


def build_language_directive(language: LanguageCode) -> str:
    """Create a strict, safe response-language instruction without weakening security boundaries."""
    info = SUPPORTED_LANGUAGES[language]
    disambiguation = ""
    if language == "hi-IN":
        disambiguation = " You MUST write strictly in Hindi (e.g. 'के लिए', 'उपलब्ध है'); NEVER mix in Marathi words (such as 'साठी' or 'आहे')."
    elif language == "mr-IN":
        disambiguation = " You MUST write strictly in Marathi (e.g. 'साठी', 'उपलब्ध आहे'); avoid Hindi phrasing."
    return (
        f"[Language Preference: {info.code} ({info.english_name} / {info.native_label}). "
        f"Respond naturally in {info.english_name} ({info.native_label} script) using clear industrial spare-parts terminology.{disambiguation} "
        "Keep all part numbers, machine model codes, serial numbers, SKUs, brand names, and currency/measurement units "
        "(such as INR, mm, kg) verbatim in their original alphanumeric form. "
        "All Firebase tenant-isolation, stock, pricing, and confirmation restrictions apply strictly.]"
    )
