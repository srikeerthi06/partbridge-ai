"""Telephony security utilities: phone validation/masking, internal auth, signature checks."""
from __future__ import annotations

import hashlib
import hmac
import os
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Optional

_IST_OFFSET = timezone(timedelta(hours=5, minutes=30))


class CallingHoursError(ValueError):
    """Raised when a real outbound call is attempted outside permitted IST hours."""


def assert_calling_hours_allowed(call_mode: str, now_utc: Optional[datetime] = None) -> None:
    """Enforce India calling hours (09:00-20:00 IST) for real_test; mock_demo is unrestricted."""
    if (call_mode or "").strip().lower() != "real_test":
        return
    if os.getenv("ALLOW_OUTSIDE_CALL_HOURS", "").strip().lower() == "true":
        return
    ref = now_utc or datetime.now(timezone.utc)
    if ref.tzinfo is None:
        ref = ref.replace(tzinfo=timezone.utc)
    ist_now = ref.astimezone(_IST_OFFSET)
    if ist_now.hour < 9 or ist_now.hour >= 20:
        raise CallingHoursError(
            "Real supplier voice calls are permitted only between 09:00 and 20:00 IST."
        )

_E164_RE = re.compile(r"^\+[1-9]\d{7,14}$")


def validate_e164_phone(value: str) -> str:
    """Validate strict E.164 international format without exposing arbitrary strings."""
    cleaned = re.sub(r"[\s()-]", "", (value or "").strip())
    if not _E164_RE.match(cleaned):
        raise ValueError("Phone number must be in E.164 format, e.g. +919876543210.")
    return cleaned


def mask_phone(phone: str) -> str:
    """Return a masked display string showing only country prefix and last 4 digits."""
    if not isinstance(phone, str) or len(phone) < 6:
        return "Verified"
    prefix = "+91 " if phone.startswith("+91") else f"{phone[:3]} "
    return f"{prefix}••••••{phone[-4:]}"


class RealCallAllowlistError(PermissionError):
    """Raised when a real test-call destination does not match the backend allowlist."""


_IN_10_DIGIT_RE = re.compile(r"^[6-9]\d{9}$")


def normalize_allowlist_phone(raw: Optional[str]) -> Optional[str]:
    """Normalize a configured backend test allowlist phone (E.164 or 10-digit Indian mobile)."""
    cleaned = re.sub(r"[\s()-]", "", (raw or "").strip())
    if not cleaned:
        return None
    if _IN_10_DIGIT_RE.match(cleaned):
        cleaned = f"+91{cleaned}"
    try:
        return validate_e164_phone(cleaned)
    except ValueError:
        return None


def is_multi_supplier_real_calls_enabled() -> bool:
    """Return True when sequential multi-supplier OmniDimension calling is enabled."""
    return os.getenv("ALLOW_MULTI_SUPPLIER_REAL_CALLS", "").strip().lower() == "true"


def get_test_call_allowlist_numbers() -> list[str]:
    """Return deduplicated normalized allowlisted numbers from singular or comma-separated env vars."""
    raw_items: list[str] = []
    single = os.getenv("TEST_CALL_ALLOWLIST_NUMBER", "")
    multi = os.getenv("TEST_CALL_ALLOWLIST_NUMBERS", "")
    if single:
        raw_items.append(single)
    if multi:
        raw_items.extend(x for x in multi.split(",") if x.strip())
    seen: list[str] = []
    for item in raw_items:
        norm = normalize_allowlist_phone(item)
        if norm and norm not in seen:
            seen.append(norm)
    return seen


def get_test_call_allowlist_number() -> Optional[str]:
    """Return the first normalized backend-configured real test-call number, if configured."""
    nums = get_test_call_allowlist_numbers()
    return nums[0] if nums else None


def assert_real_call_allowed(to_number: str) -> str:
    """Verify destination against allowlist, or allow valid opted-in E.164 when explicitly enabled."""
    try:
        clean_target = validate_e164_phone(to_number)
    except ValueError as exc:
        raise RealCallAllowlistError("Invalid destination phone number for real test call.") from exc
    if os.getenv("ALLOW_OPTED_IN_SUPPLIER_CALLS", "").strip().lower() == "true":
        return clean_target
    allowlist_nums = get_test_call_allowlist_numbers()
    if not allowlist_nums:
        raise RealCallAllowlistError(
            "Real test calling is disabled: TEST_CALL_ALLOWLIST_NUMBER is not configured on the backend."
        )
    if not any(hmac.compare_digest(clean_target, allowed) for allowed in allowlist_nums):
        raise RealCallAllowlistError(
            "Destination rejected: real calls only permit allowlisted numbers (or set ALLOW_OPTED_IN_SUPPLIER_CALLS=true for opted-in suppliers)."
        )
    return clean_target


def inspect_live_provider_readiness(preferred: str = "") -> dict[str, object]:
    """Return non-secret readiness status for real test calling (OmniDimension / Exotel / Twilio)."""
    allowlist = get_test_call_allowlist_number()
    omni_api_key = bool(os.getenv("OMNIDIMENSION_API_KEY", "").strip() or os.getenv("OMNIDIM_API_KEY", "").strip())
    omni_agent_id = bool(os.getenv("OMNIDIMENSION_AGENT_ID", "").strip() or os.getenv("OMNIDIM_AGENT_ID", "").strip())
    missing_omni = []
    if not omni_api_key:
        missing_omni.append("OMNIDIMENSION_API_KEY")
    if not omni_agent_id:
        missing_omni.append("OMNIDIMENSION_AGENT_ID")

    exotel_vars = [
        "EXOTEL_ACCOUNT_SID",
        "EXOTEL_API_KEY",
        "EXOTEL_API_TOKEN",
        "EXOTEL_EXOPHONE",
        "EXOTEL_VOICEBOT_APP_ID",
    ]
    twilio_vars = [
        "TWILIO_ACCOUNT_SID",
        "TWILIO_AUTH_TOKEN",
        "TWILIO_PHONE_NUMBER",
    ]
    missing_exotel = [k for k in exotel_vars if not os.getenv(k, "").strip()]
    missing_twilio = [k for k in twilio_vars if not os.getenv(k, "").strip()]

    pref = (preferred or os.getenv("PARTBRIDGE_REAL_TEST_PROVIDER", "")).strip().lower()
    provider_name: Optional[str] = None
    provider_ready = False
    missing: list[str] = []

    if pref == "omnidimension":
        provider_name = "omnidimension" if not missing_omni else None
        provider_ready = not missing_omni
        if missing_omni:
            missing.append(f"OmniDimension credentials missing: {', '.join(missing_omni)}")
    elif pref == "exotel":
        provider_name = "exotel" if not missing_exotel else None
        provider_ready = not missing_exotel
        if missing_exotel:
            missing.append(f"Exotel credentials/number missing: {', '.join(missing_exotel)}")
    elif pref == "twilio":
        provider_name = "twilio" if not missing_twilio else None
        provider_ready = not missing_twilio
        if missing_twilio:
            missing.append(f"Twilio credentials/number missing: {', '.join(missing_twilio)}")
    else:
        if not missing_omni:
            provider_name = "omnidimension"
            provider_ready = True
        elif not missing_exotel:
            provider_name = "exotel"
            provider_ready = True
        elif not missing_twilio:
            provider_name = "twilio"
            provider_ready = True
        else:
            missing.append(
                "No live telephony provider configured (OmniDimension requires "
                + ", ".join(missing_omni)
                + "; Exotel requires "
                + ", ".join(missing_exotel)
                + "; Twilio requires "
                + ", ".join(missing_twilio)
                + ")"
            )

    if not allowlist:
        missing.append("Backend env TEST_CALL_ALLOWLIST_NUMBER is not configured.")

    public_base = os.getenv("PUBLIC_API_BASE_URL", "").strip()
    is_emulator = bool(os.getenv("FIREBASE_FUNCTIONS_EMULATOR", "").strip() or os.getenv("FIREBASE_AUTH_EMULATOR_HOST", "").strip())
    if not public_base or (not is_emulator and not public_base.startswith("https://")):
        missing.append("Public HTTPS webhook & WebSocket URL (PUBLIC_API_BASE_URL) is required for live callbacks.")

    allowlist_nums = get_test_call_allowlist_numbers()
    opted_in_open = os.getenv("ALLOW_OPTED_IN_SUPPLIER_CALLS", "").strip().lower() == "true"
    return {
        "allowlistConfigured": bool(allowlist_nums) or opted_in_open,
        "allowlistCount": len(allowlist_nums),
        "multiSupplierAllowed": is_multi_supplier_real_calls_enabled(),
        "pollingFallbackReady": True,
        "maskedAllowlistPhone": (
            f"{mask_phone(allowlist)} (+{len(allowlist_nums) - 1} more)"
            if allowlist and len(allowlist_nums) > 1
            else (mask_phone(allowlist) if allowlist else ("Opted-in suppliers enabled" if opted_in_open else "Not configured"))
        ),
        "providerReady": provider_ready,
        "providerName": provider_name,
        "omniDimensionReady": not missing_omni,
        "missingRequirements": missing,
    }


def get_internal_telephony_key() -> str:
    """Return backend-only shared secret (fails closed in production when unset)."""
    is_emulator = bool(os.getenv("FIREBASE_FUNCTIONS_EMULATOR", "").strip())
    secret = os.getenv("PARTBRIDGE_TELEPHONY_INTERNAL_KEY", "").strip()
    if not secret and is_emulator:
        secret = "local-emulator-telephony-bridge-key"
    if not secret:
        raise RuntimeError("PARTBRIDGE_TELEPHONY_INTERNAL_KEY is not configured.")
    return secret


def get_internal_telephony_headers() -> dict[str, str]:
    """Build backend-only dispatch header checked by Firebase Cloud Functions."""
    return {"X-Partbridge-Internal-Key": get_internal_telephony_key()}


def _get_stream_hmac_secret() -> str:
    secret = os.getenv("PARTBRIDGE_TELEPHONY_STREAM_SECRET", "").strip()
    if secret:
        return secret
    return get_internal_telephony_key()


def create_stream_token(
    *,
    call_id: str,
    batch_id: str,
    buyer_uid: str,
    supplier_uid: str,
    provider_name: str,
    ttl_sec: int = 900,
) -> tuple[str, int]:
    """Mint a short-lived HMAC-SHA256 token binding a media WebSocket to one call."""
    exp = int(time.time()) + max(60, min(int(ttl_sec), 3600))
    secret = _get_stream_hmac_secret()
    msg = f"{call_id}:{batch_id}:{buyer_uid}:{supplier_uid}:{provider_name}:{exp}".encode("utf-8")
    sig = hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()
    return sig, exp


def verify_stream_token(
    *,
    token: str,
    call_id: str,
    batch_id: str,
    buyer_uid: str,
    supplier_uid: str,
    provider_name: str,
    exp: int,
) -> bool:
    """Verify a short-lived media WebSocket HMAC token in constant time."""
    if not token or exp < int(time.time()):
        return False
    try:
        secret = _get_stream_hmac_secret()
    except RuntimeError:
        return False
    msg = f"{call_id}:{batch_id}:{buyer_uid}:{supplier_uid}:{provider_name}:{exp}".encode("utf-8")
    expected = hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()
    return hmac.compare_digest(token.strip(), expected)


def create_webhook_url_signature(*, call_id: str, provider_name: str) -> str:
    """Mint a per-call HMAC signature for StatusCallback URLs."""
    secret = _get_stream_hmac_secret()
    msg = f"webhook:{provider_name}:{call_id}".encode("utf-8")
    return hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def verify_webhook_url_signature(*, call_id: str, provider_name: str, sig: Optional[str]) -> bool:
    """Verify a per-call StatusCallback URL HMAC signature."""
    if not call_id or not sig:
        return False
    try:
        secret = _get_stream_hmac_secret()
    except RuntimeError:
        return False
    msg = f"webhook:{provider_name}:{call_id}".encode("utf-8")
    expected = hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()
    return hmac.compare_digest(sig.strip(), expected)


def constant_time_equals(a: str, b: str) -> bool:
    return bool(a and b) and hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))
