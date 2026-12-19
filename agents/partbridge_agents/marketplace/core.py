"""Core Firebase Admin Firestore/Auth/Storage helpers, validation, RBAC, rate limits, and marketplace logic."""
from __future__ import annotations

import hashlib
import hmac
import json
import math
import os
import re
import threading
import time
import uuid
from typing import Any, Callable

try:
    from google.cloud.firestore_v1 import SERVER_TIMESTAMP, DELETE_FIELD as FIELD_DELETE, transactional
    from google.cloud.firestore_v1.base_query import FieldFilter
except Exception:  # pragma: no cover - fallback when stubbed in unit tests
    SERVER_TIMESTAMP = None
    FIELD_DELETE = None
    FieldFilter = None

    def transactional(fn):
        return fn


MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_QUOTE_VALIDITY_MS = 7 * 24 * 60 * 60 * 1000
PRESENCE_TTL_MS = 3 * 60 * 1000
MAX_MATCHED_SUPPLIERS = 10
DEFAULT_CITY = "Nagpur"
DEFAULT_STATE = "Maharashtra"

CURRENCIES = ("INR", "USD", "EUR")
GRADES = ("oem", "genuine", "aftermarket", "refurbished", "unspecified")
SUPPORTED_LANGUAGES = ("mr-IN", "te-IN", "en-IN", "hi-IN")
LISTINGS_COLLECTION = "marketplace_listings"
RATE_LIMIT_COLLECTION = "_security_rate_limits"
IDEMPOTENCY_COLLECTION = "_security_idempotency"

HEX32_RE = re.compile(r"^[a-f0-9]{32}$")
IDEM_KEY_RE = re.compile(r"^[A-Za-z0-9._:-]+$")
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
PHONE_E164_RE = re.compile(r"^\+[1-9]\d{7,14}$")
DATE_ISO_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

MIME_TO_EXTENSION = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}

ROLE_PERMISSIONS: dict[str, tuple[str, ...]] = {
    "buyer": (
        "marketplace:search",
        "enquiries:create",
        "enquiries:read",
        "suppliers:shortlist",
        "calls:approve",
        "calls:read",
        "quotations:request",
        "quotations:read",
        "orders:create",
        "orders:read",
        "conversations:read",
        "conversations:send",
    ),
    "supplier": (
        "marketplace:publish",
        "inventory:manage",
        "enquiries:read",
        "enquiries:respond",
        "quotations:create",
        "quotations:read",
        "orders:read",
        "orders:respond",
        "calls:consent",
        "calls:read",
        "presence:update",
        "conversations:read",
        "conversations:send",
    ),
}

RATE_LIMIT_POLICIES: dict[str, tuple[int, int]] = {
    "registration_create": (5, 60 * 60 * 1000),
    "ai_agent_request": (30, 60 * 1000),
    "enquiry_create": (10, 60 * 1000),
    "enquiry_image_read": (30, 60 * 1000),
    "quotation_create": (20, 60 * 1000),
    "supplier_call": (5, 60 * 60 * 1000),
    "call_prepare": (30, 60 * 1000),
    "call_consent": (20, 60 * 1000),
    "conversation_manage": (60, 60 * 1000),
    "conversation_send": (120, 60 * 1000),
    "inventory_write": (60, 60 * 1000),
    "inventory_list": (60, 60 * 1000),
    "profile_update": (30, 60 * 1000),
    "supplier_inventory_search": (30, 60 * 1000),
    "catalogue_search": (60, 60 * 1000),
    "quotation_request": (10, 60 * 1000),
    "quotation_respond": (30, 60 * 1000),
    "order_create": (10, 60 * 1000),
    "order_respond": (30, 60 * 1000),
    "order_request_create": (20, 60 * 1000),
    "order_discovery_refresh": (30, 60 * 1000),
    "presence_update": (60, 60 * 1000),
    "order_call_retry": (15, 60 * 60 * 1000),
    "record_list": (60, 60 * 1000),
}

IDEMPOTENCY_ACTIONS = frozenset({
    "enquiry_create",
    "quotation_create",
    "conversation_send",
    "supplier_call",
    "marketplace_listing_publish",
    "inventory_update",
    "quotation_request",
    "quotation_respond",
    "order_create",
    "order_request_create",
    "order_approve",
    "order_call_authorize",
})

ALLOWED_TENANT_COLLECTIONS = frozenset({
    "inventory",
    "enquiries",
    "quotations",
    "orders",
    "conversations",
    "agent_memory",
    "audit_logs",
    "calls",
    "call_batches",
    "voice_quotations",
})

ERROR_CODE_TO_HTTP = {
    "unauthenticated": 401,
    "permission-denied": 403,
    "not-found": 404,
    "already-exists": 409,
    "aborted": 409,
    "invalid-argument": 422,
    "failed-precondition": 412,
    "resource-exhausted": 429,
    "deadline-exceeded": 504,
    "unavailable": 503,
    "internal": 500,
}


class MarketplaceError(Exception):
    """Domain error mapped cleanly to both HTTP status codes and Cloud Function error codes."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.http_status = ERROR_CODE_TO_HTTP.get(code, 400)


class UserContext:
    """Trusted caller identity resolved strictly server-side from Firebase Auth + users/{uid}."""

    def __init__(self, uid: str, role: str, profile: dict[str, Any]) -> None:
        self.uid = uid
        self.tenant_id = uid
        self.role = role
        self.profile = profile


_CREDENTIAL_WARNING_LOGGED = False


def _is_permission_denied_error(exc: Exception) -> bool:
    name = type(exc).__name__
    msg = str(exc)
    if (
        name == "PermissionDenied"
        or "Missing or insufficient permissions" in msg
        or "PERMISSION_DENIED" in msg
        or "The transaction has no transaction ID, so it cannot be rolled back" in msg
    ):
        return True
    cause = exc.__cause__ or exc.__context__
    if cause is not None and cause is not exc:
        return _is_permission_denied_error(cause)
    return False


def _raise_firestore_config_error(exc: Exception, context: str) -> None:
    if _is_permission_denied_error(exc):
        raise MarketplaceError(
            "failed-precondition",
            f"Backend Firestore access denied during {context}. "
            "Configure FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS with a service account "
            "that has Cloud Datastore User / Firebase Admin access to the target project, "
            "or set FIRESTORE_EMULATOR_HOST for local emulator runs.",
        ) from exc


def get_db():
    """Return Firebase Admin Firestore client lazily so unit-test stubs never break imports."""
    global _CREDENTIAL_WARNING_LOGGED
    if (
        not _CREDENTIAL_WARNING_LOGGED
        and not os.getenv("FIRESTORE_EMULATOR_HOST", "").strip()
        and not os.getenv("FIREBASE_SERVICE_ACCOUNT_JSON", "").strip()
        and not os.getenv("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
    ):
        _CREDENTIAL_WARNING_LOGGED = True
        import logging
        logging.getLogger("partbridge.marketplace").warning(
            "No FIRESTORE_EMULATOR_HOST, FIREBASE_SERVICE_ACCOUNT_JSON, or GOOGLE_APPLICATION_CREDENTIALS set. "
            "Live Firestore calls may fail with 403 PermissionDenied if Application Default Credentials lack access."
        )
    from firebase_admin import firestore as fb_firestore
    return fb_firestore.client()


def run_transaction(fn: Callable[[Any], Any]) -> Any:
    """Execute a Firestore transaction cleanly via `core.get_db` and `core.transactional`."""
    db = get_db()
    try:
        return transactional(fn)(db.transaction())
    except Exception as exc:
        _raise_firestore_config_error(exc, "run_transaction")
        raise


def get_bucket():
    """Return default Firebase Storage bucket lazily, syncing emulator host if configured."""
    raw_emu = os.getenv("FIREBASE_STORAGE_EMULATOR_HOST", "").strip()
    if raw_emu and not os.getenv("STORAGE_EMULATOR_HOST"):
        os.environ["STORAGE_EMULATOR_HOST"] = (
            raw_emu if raw_emu.startswith(("http://", "https://")) else f"http://{raw_emu}"
        )
    import firebase_admin
    from firebase_admin import storage as fb_storage

    bucket_name = os.getenv("FIREBASE_STORAGE_BUCKET", "").strip()
    if not bucket_name and firebase_admin._apps:
        app = firebase_admin.get_app()
        bucket_name = str((app.options or {}).get("storageBucket") or "").strip()
    if not bucket_name:
        project_id = os.getenv("FIREBASE_PROJECT_ID", "partbridge-ai").strip() or "partbridge-ai"
        bucket_name = f"{project_id}.firebasestorage.app"
    return fb_storage.bucket(bucket_name)


def server_timestamp():
    """Return Firestore SERVER_TIMESTAMP sentinel."""
    if SERVER_TIMESTAMP is not None:
        return SERVER_TIMESTAMP
    from firebase_admin import firestore as fb_firestore
    return fb_firestore.SERVER_TIMESTAMP


def delete_field():
    """Return Firestore DELETE_FIELD sentinel."""
    if FIELD_DELETE is not None:
        return FIELD_DELETE
    from firebase_admin import firestore as fb_firestore
    return fb_firestore.DELETE_FIELD


def query_where(query_obj: Any, field: str, op: str, value: Any) -> Any:
    """Apply Firestore where filter using FieldFilter when available."""
    if FieldFilter is not None:
        return query_obj.where(filter=FieldFilter(field, op, value))
    return query_obj.where(field, op, value)


def now_ms() -> int:
    return int(time.time() * 1000)


def round2(value: float) -> float:
    return round(float(value) * 100.0) / 100.0


def ts_to_ms(value: Any) -> int | None:
    """Convert Firestore DatetimeWithNanoseconds / Timestamp / int / float into epoch ms."""
    if value is None:
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return int(value)
    if hasattr(value, "timestamp"):
        return int(value.timestamp() * 1000)
    if hasattr(value, "toMillis"):
        return int(value.toMillis())
    return None


def deterministic_id(*parts: str) -> str:
    """Compute 32-hex SHA-256 deterministic document identifier."""
    return hashlib.sha256(":".join(str(p) for p in parts).encode("utf-8")).hexdigest()[:32]


def require_hex_id(value: Any, field: str) -> str:
    if not isinstance(value, str) or not HEX32_RE.match(value):
        raise MarketplaceError("invalid-argument", f"Invalid {field}.")
    return value


def validate_request_size(data: Any, max_bytes: int = 20000) -> None:
    try:
        raw = json.dumps(data if data is not None else {}, separators=(",", ":")).encode("utf-8")
    except (TypeError, ValueError) as exc:
        raise MarketplaceError("invalid-argument", "Invalid request object.") from exc
    if len(raw) > max_bytes:
        raise MarketplaceError("invalid-argument", "Request payload exceeds allowed size.")


def validate_object(data: Any, allowed_fields: list[str] | tuple[str, ...]) -> dict[str, Any]:
    if not isinstance(data, dict):
        raise MarketplaceError("invalid-argument", "Invalid request object.")
    allowed = set(allowed_fields)
    for key in data.keys():
        if key not in allowed:
            raise MarketplaceError("invalid-argument", "Request contains unsupported fields.")
    return data


def required_string(value: Any, field: str, max_length: int = 200) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > max_length:
        raise MarketplaceError("invalid-argument", f"Invalid {field}.")
    return value.strip()


def optional_string(value: Any, field: str, max_length: int = 200) -> str | None:
    if value is None or value == "":
        return None
    return required_string(value, field, max_length)


def validate_email(value: Any) -> str:
    email = required_string(value, "email", 254).lower()
    if not EMAIL_RE.match(email):
        raise MarketplaceError("invalid-argument", "Invalid email address.")
    return email


def validate_phone(value: Any) -> str:
    phone = required_string(value, "phone", 16)
    if not PHONE_E164_RE.match(phone):
        raise MarketplaceError(
            "invalid-argument",
            "Phone must use international format, such as +919876543210.",
        )
    return phone


def validate_enum(value: Any, allowed: tuple[str, ...] | list[str], field: str) -> str:
    if not isinstance(value, str) or value not in allowed:
        raise MarketplaceError("invalid-argument", f"Invalid {field}.")
    return value


def is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def is_number(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )


def int_in_range(value: Any, field: str, min_val: int, max_val: int) -> int:
    if not is_int(value) or value < min_val or value > max_val:
        raise MarketplaceError("invalid-argument", f"Invalid {field}.")
    return value


def normalize_code(value: Any) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(value or "").upper())


def tokenize(text: Any, limit: int = 40) -> list[str]:
    parts = [t for t in re.split(r"[^a-z0-9]+", str(text or "").lower()) if 2 <= len(t) <= 40]
    seen: dict[str, None] = {}
    for p in parts:
        seen.setdefault(p, None)
        if len(seen) >= limit:
            break
    return list(seen.keys())


def validate_geo_coordinates(lat_raw: Any, lng_raw: Any) -> tuple[float | None, float | None]:
    has_lat = lat_raw is not None and lat_raw != ""
    has_lng = lng_raw is not None and lng_raw != ""
    if not has_lat and not has_lng:
        return None, None
    if has_lat != has_lng:
        raise MarketplaceError(
            "invalid-argument",
            "Provide both latitude and longitude, or leave both empty.",
        )
    if isinstance(lat_raw, bool) or isinstance(lng_raw, bool):
        raise MarketplaceError(
            "invalid-argument",
            "Coordinates must be latitude (-90..90) and longitude (-180..180).",
        )
    try:
        lat = float(lat_raw)
        lng = float(lng_raw)
    except (TypeError, ValueError) as exc:
        raise MarketplaceError(
            "invalid-argument",
            "Coordinates must be latitude (-90..90) and longitude (-180..180).",
        ) from exc
    if not math.isfinite(lat) or not math.isfinite(lng) or lat < -90 or lat > 90 or lng < -180 or lng > 180:
        raise MarketplaceError(
            "invalid-argument",
            "Coordinates must be latitude (-90..90) and longitude (-180..180).",
        )
    return round(lat * 1_000_000) / 1_000_000, round(lng * 1_000_000) / 1_000_000


def format_business_location(
    shop_address: str | None = None,
    city: str | None = None,
    state: str | None = None,
    fallback: str = "",
) -> str:
    seen: list[str] = []
    for raw in (shop_address, city, state):
        if isinstance(raw, str) and raw.strip():
            v = raw.strip()
            if v not in seen:
                seen.append(v)
    if seen:
        return ", ".join(seen)[:200]
    return fallback.strip() if isinstance(fallback, str) else ""


def haversine_distance_km(lat1: Any, lng1: Any, lat2: Any, lng2: Any) -> float | None:
    if not all(is_number(v) for v in (lat1, lng1, lat2, lng2)):
        return None
    f_lat1, f_lng1, f_lat2, f_lng2 = float(lat1), float(lng1), float(lat2), float(lng2)
    if not (-90 <= f_lat1 <= 90 and -90 <= f_lat2 <= 90 and -180 <= f_lng1 <= 180 and -180 <= f_lng2 <= 180):
        return None
    d_lat = math.radians(f_lat2 - f_lat1)
    d_lng = math.radians(f_lng2 - f_lng1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(f_lat1)) * math.cos(math.radians(f_lat2)) * math.sin(d_lng / 2) ** 2
    )
    clamped = min(1.0, max(0.0, a))
    c = 2.0 * math.atan2(math.sqrt(clamped), math.sqrt(1.0 - clamped))
    return round2(6371.0 * c)


def availability_from_quantity(quantity: int) -> str:
    if quantity <= 0:
        return "out_of_stock"
    if quantity <= 5:
        return "limited"
    return "in_stock"


def tenant_col(tenant_uid: str, collection_name: str):
    if not isinstance(tenant_uid, str) or not tenant_uid or collection_name not in ALLOWED_TENANT_COLLECTIONS:
        raise MarketplaceError("permission-denied", "Invalid tenant context.")
    return get_db().collection("tenants").document(tenant_uid).collection(collection_name)


def tenant_doc(tenant_uid: str, collection_name: str, doc_id: str):
    return tenant_col(tenant_uid, collection_name).document(doc_id)


def audit_entry(tenant_uid: str, *, actor_uid: str | None = None, actor_role: str, action: str, resource_type: str, resource_id: str, outcome: str = "success") -> tuple[Any, dict[str, Any]]:
    ref = tenant_doc(tenant_uid, "audit_logs", str(uuid.uuid4()))
    data = {
        "actorUid": actor_uid,
        "actorRole": actor_role,
        "tenantId": tenant_uid,
        "action": action,
        "resourceType": resource_type,
        "resourceId": resource_id,
        "outcome": outcome,
        "createdAt": server_timestamp(),
    }
    return ref, data


def write_audit_log(user: UserContext, *, action: str, resource_type: str, resource_id: str | None = None, outcome: str = "success") -> None:
    try:
        ref, data = audit_entry(
            user.tenant_id,
            actor_uid=user.uid,
            actor_role=user.role,
            action=action,
            resource_type=resource_type,
            resource_id=str(resource_id or "")[:128],
            outcome=outcome,
        )
        ref.set(data)
    except Exception:
        pass


def audit_denied(user: UserContext, resource_type: str, resource_id: str | None = None) -> None:
    if not user or user.tenant_id != user.uid:
        return
    write_audit_log(
        user,
        action="account.access_denied",
        resource_type=resource_type,
        resource_id=resource_id,
        outcome="denied",
    )


def require_active_user(caller_uid: str | None, allowed_roles: tuple[str, ...] = ("buyer", "supplier")) -> UserContext:
    if not isinstance(caller_uid, str) or not caller_uid:
        raise MarketplaceError("unauthenticated", "Authentication is required.")
    try:
        snap = get_db().collection("users").document(caller_uid).get()
    except Exception as exc:
        _raise_firestore_config_error(exc, "require_active_user")
        raise
    if not snap.exists:
        raise MarketplaceError("permission-denied", "Account profile not found.")
    profile = snap.to_dict() or {}
    role = profile.get("role")
    if profile.get("uid") != caller_uid or role not in ("buyer", "supplier"):
        raise MarketplaceError("permission-denied", "Invalid account identity or role.")
    if profile.get("status") != "active":
        raise MarketplaceError("permission-denied", "Your account is not active.")
    if role not in allowed_roles:
        raise MarketplaceError("permission-denied", "You are not authorized for this operation.")
    return UserContext(uid=caller_uid, role=role, profile=profile)


def require_permission(caller_uid: str | None, permission: str) -> UserContext:
    user = require_active_user(caller_uid)
    perms = ROLE_PERMISSIONS.get(user.role, ())
    if permission not in perms:
        raise MarketplaceError(
            "permission-denied",
            "Your account role does not have permission for this operation.",
        )
    return user


def authorize_role(caller_uid: str | None, permission: str, role: str) -> UserContext:
    user = require_permission(caller_uid, permission)
    if user.role != role:
        audit_denied(user, permission, None)
        raise MarketplaceError("permission-denied", "Not allowed for your role.")
    return user


def load_active_supplier(supplier_uid: str) -> dict[str, Any] | None:
    snap = get_db().collection("users").document(supplier_uid).get()
    if not snap.exists:
        return None
    p = snap.to_dict() or {}
    if p.get("role") != "supplier" or p.get("status") != "active" or p.get("uid") != supplier_uid:
        return None
    return p


_RATE_LIMIT_MASTER_LOCK = threading.Lock()
_RATE_LIMIT_KEY_LOCKS: dict[str, threading.Lock] = {}


def _get_rate_limit_lock(lock_key: str) -> threading.Lock:
    with _RATE_LIMIT_MASTER_LOCK:
        lock = _RATE_LIMIT_KEY_LOCKS.get(lock_key)
        if lock is None:
            if len(_RATE_LIMIT_KEY_LOCKS) >= 2000:
                _RATE_LIMIT_KEY_LOCKS.clear()
            lock = threading.Lock()
            _RATE_LIMIT_KEY_LOCKS[lock_key] = lock
        return lock


def consume_rate_limit(uid: str, role: str, action: str) -> None:
    policy = RATE_LIMIT_POLICIES.get(action)
    if policy is None:
        raise MarketplaceError("invalid-argument", "This rate-limit action is not permitted.")
    max_requests, window_ms = policy
    valid_role = (action == "registration_create" and role == "registration") or (
        action != "registration_create" and role in ("buyer", "supplier")
    )
    if not uid or not valid_role:
        raise MarketplaceError("permission-denied", "A valid authenticated user context is required.")

    doc_id = hashlib.sha256(f"{uid}:{action}".encode("utf-8")).hexdigest()
    ref = get_db().collection(RATE_LIMIT_COLLECTION).document(doc_id)
    ts_ms = now_ms()
    db = get_db()
    key_lock = _get_rate_limit_lock(doc_id)

    with key_lock:
        @transactional
        def _tx(tx):
            snap = ref.get(transaction=tx)
            window_start = ts_ms
            req_count = 1
            if snap.exists:
                existing = snap.to_dict() or {}
                old_start = existing.get("windowStartMs")
                old_count = existing.get("count")
                if is_int(old_start) and ts_ms - old_start < window_ms:
                    window_start = old_start
                    req_count = (old_count if is_int(old_count) else 0) + 1
                    if req_count > max_requests:
                        raise MarketplaceError(
                            "resource-exhausted",
                            "Too many requests. Please try again shortly.",
                        )
            tx.set(ref, {
                "uid": uid,
                "action": action,
                "windowStartMs": window_start,
                "count": req_count,
                "updatedAt": server_timestamp(),
            })

        try:
            tx_obj = db.transaction(max_attempts=10)
        except TypeError:
            tx_obj = db.transaction()
        try:
            _tx(tx_obj)
        except Exception as exc:
            _raise_firestore_config_error(exc, f"consume_rate_limit({action})")
            raise


def _canonical_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def with_idempotency(
    user: UserContext,
    action: str,
    key: str,
    payload: Any,
    fn: Callable[[], dict[str, Any]],
) -> dict[str, Any]:
    if action not in IDEMPOTENCY_ACTIONS:
        raise MarketplaceError("invalid-argument", "This idempotency action is not permitted.")
    if not isinstance(key, str) or len(key) < 16 or len(key) > 128 or not IDEM_KEY_RE.match(key):
        raise MarketplaceError("invalid-argument", "A valid idempotency key is required.")
    req_hash = hashlib.sha256(_canonical_json(payload).encode("utf-8")).hexdigest()
    doc_id = f"{action}_{hashlib.sha256(key.encode('utf-8')).hexdigest()[:32]}"
    ref = get_db().collection("tenants").document(user.tenant_id).collection(IDEMPOTENCY_COLLECTION).document(doc_id)
    owner_token = str(uuid.uuid4())
    ts_ms = now_ms()
    db = get_db()

    @transactional
    def _reserve(tx):
        snap = ref.get(transaction=tx)
        if snap.exists:
            saved = snap.to_dict() or {}
            if saved.get("requestHash") != req_hash:
                raise MarketplaceError(
                    "already-exists",
                    "This request key belongs to a different operation.",
                )
            if saved.get("status") == "completed" and isinstance(saved.get("result"), dict):
                return {"status": "replay", "result": saved["result"]}
            lease_exp = saved.get("leaseExpiresAtMs") or 0
            if saved.get("status") == "processing" and lease_exp > ts_ms:
                raise MarketplaceError(
                    "aborted",
                    "This request is already being processed. Please retry shortly.",
                )
        tx.set(ref, {
            "action": action,
            "requestHash": req_hash,
            "status": "processing",
            "ownerToken": owner_token,
            "leaseExpiresAtMs": ts_ms + 2 * 60 * 1000,
            "updatedAt": server_timestamp(),
        })
        return {"status": "acquired"}

    res = _reserve(db.transaction())
    if res["status"] == "replay":
        return res["result"]

    try:
        result = fn()
        try:
            ref.set({
                "action": action,
                "requestHash": req_hash,
                "status": "completed",
                "ownerToken": owner_token,
                "result": result,
                "completedAtMs": now_ms(),
                "updatedAt": server_timestamp(),
            })
        except Exception:
            pass
        return result
    except Exception:
        try:
            snap = ref.get()
            if snap.exists and (snap.to_dict() or {}).get("ownerToken") == owner_token and (snap.to_dict() or {}).get("status") == "processing":
                ref.delete()
        except Exception:
            pass
        raise


def validate_quote_expiry(valid_until_ms: Any, current_ms: int) -> int:
    if not is_int(valid_until_ms) or valid_until_ms <= current_ms or valid_until_ms > current_ms + MAX_QUOTE_VALIDITY_MS:
        raise MarketplaceError(
            "invalid-argument",
            "Quote validity must be in the future and within 7 days.",
        )
    return int(valid_until_ms)


def summarize_active_quotes(
    active_quotes: Any,
    current_ms: int,
    exclude_quote_id: str | None = None,
) -> tuple[dict[str, dict[str, int]], int]:
    cleaned: dict[str, dict[str, int]] = {}
    reserved = 0
    if isinstance(active_quotes, dict):
        for qid, entry in active_quotes.items():
            if qid == exclude_quote_id or not isinstance(entry, dict):
                continue
            qty = entry.get("quantity")
            exp = entry.get("validUntilMs")
            if is_int(qty) and qty > 0 and is_int(exp) and exp > current_ms:
                cleaned[qid] = {"quantity": qty, "validUntilMs": exp}
                reserved += qty
    return cleaned, reserved


def evaluate_order(
    *,
    buyer_quote: dict[str, Any] | None,
    supplier_quote: dict[str, Any] | None,
    item: dict[str, Any] | None,
    supplier_active: bool,
    buyer_uid: str,
    quantity: int,
    current_ms: int,
) -> float:
    bq = buyer_quote
    sq = supplier_quote
    if not bq or not sq:
        raise MarketplaceError("not-found", "Quotation not found.")
    if bq.get("buyerUid") != buyer_uid or sq.get("buyerUid") != buyer_uid:
        raise MarketplaceError("permission-denied", "Not your quotation.")
    if bq.get("status") == "ordered" or sq.get("status") == "ordered":
        raise MarketplaceError("already-exists", "This quotation has already been ordered.")
    if bq.get("status") != "issued" or sq.get("status") != "issued":
        raise MarketplaceError("failed-precondition", "Quotation is not issued by the supplier.")
    if not ((bq.get("validUntilMs") or 0) > current_ms):
        raise MarketplaceError("failed-precondition", "Quotation has expired.")
    if not is_int(quantity) or quantity < 1 or quantity > (bq.get("quotedQuantity") or 0):
        raise MarketplaceError("invalid-argument", "Quantity exceeds the quoted quantity.")
    for f in ("quotedUnitPrice", "quotedQuantity", "currency", "itemId", "validUntilMs", "supplierUid", "buyerUid"):
        if bq.get(f) != sq.get(f):
            raise MarketplaceError("failed-precondition", "Quotation integrity check failed.")
    b_deliv = float(bq.get("deliveryCharges") or 0) if is_number(bq.get("deliveryCharges")) else 0.0
    s_deliv = float(sq.get("deliveryCharges") or 0) if is_number(sq.get("deliveryCharges")) else 0.0
    if b_deliv != s_deliv:
        raise MarketplaceError("failed-precondition", "Quotation integrity check failed.")
    if not supplier_active:
        raise MarketplaceError("failed-precondition", "Supplier account is not active.")
    if not item or item.get("status") != "active":
        raise MarketplaceError("failed-precondition", "Product is no longer available.")
    expected_inv_price = sq.get(
        "inventoryUnitPriceAtQuote",
        bq.get("inventoryUnitPriceAtQuote", bq.get("quotedUnitPrice")),
    )
    if item.get("unitPrice") != expected_inv_price or item.get("currency") != bq.get("currency"):
        raise MarketplaceError(
            "failed-precondition",
            "Price has changed since the quotation. Request a new quotation.",
        )
    if (item.get("quantity") or 0) < quantity:
        raise MarketplaceError("failed-precondition", "Insufficient stock.")
    delivery = b_deliv if b_deliv >= 0 else 0.0
    return round2(float(bq["quotedUnitPrice"]) * quantity + delivery)


def build_listing(item: dict[str, Any], supplier: dict[str, Any]) -> dict[str, Any]:
    models = item.get("compatibleModels") or []
    lat = supplier.get("latitude")
    lng = supplier.get("longitude")
    has_coords = is_number(lat) and is_number(lng)
    shop_address = (
        supplier["shopAddress"].strip()
        if isinstance(supplier.get("shopAddress"), str) and supplier["shopAddress"].strip()
        else (supplier.get("location") or "").strip()
    )
    city = supplier["city"].strip() if isinstance(supplier.get("city"), str) and supplier["city"].strip() else None
    state = supplier["state"].strip() if isinstance(supplier.get("state"), str) and supplier["state"].strip() else None
    return {
        "supplierUid": supplier["uid"],
        "itemId": item["itemId"],
        "companyName": supplier["companyName"],
        "location": supplier.get("location", ""),
        "shopAddress": shop_address,
        "city": city,
        "state": state,
        "latitude": float(lat) if has_coords else None,
        "longitude": float(lng) if has_coords else None,
        "productName": item["productName"],
        "partNumber": item["partNumber"],
        "partNumberNorm": normalize_code(item["partNumber"]),
        "brand": item["brand"],
        "brandNorm": normalize_code(item["brand"]),
        "category": item.get("category", ""),
        "grade": item.get("grade", "unspecified"),
        "compatibleModels": models,
        "compatibleModelsNorm": [normalize_code(m) for m in models],
        "searchTokens": tokenize(
            " ".join([
                str(item.get("productName", "")),
                str(item.get("brand", "")),
                str(item.get("category", "")),
                str(item.get("specifications", "")),
            ])
        ),
        "availability": availability_from_quantity(int(item.get("quantity", 0))),
        "leadTimeDays": int(item.get("leadTimeDays", 0)),
        "verificationStatus": supplier.get("verificationStatus") or "unverified",
        "status": "approved",
    }


def _mask_public_phone(raw_phone: Any) -> str | None:
    if not isinstance(raw_phone, str):
        return None
    cleaned = raw_phone.strip()
    if len(cleaned) < 4:
        return None
    digits = "".join(ch for ch in cleaned if ch.isdigit())
    if len(digits) < 4:
        return None
    tail = digits[-4:]
    if cleaned.startswith("+91") or (len(digits) == 12 and digits.startswith("91")):
        return f"+91 ••••••{tail}"
    return f"••••••{tail}"


def public_listing_view(listing_id: str, listing: dict[str, Any], supplier: dict[str, Any] | None = None) -> dict[str, Any]:
    lat_raw = listing.get("latitude") if is_number(listing.get("latitude")) else (
        supplier.get("latitude") if supplier and is_number(supplier.get("latitude")) else None
    )
    lng_raw = listing.get("longitude") if is_number(listing.get("longitude")) else (
        supplier.get("longitude") if supplier and is_number(supplier.get("longitude")) else None
    )
    has_coords = is_number(lat_raw) and is_number(lng_raw)
    shop_address = (
        (listing.get("shopAddress") or "").strip()
        or ((supplier.get("shopAddress") or "").strip() if supplier else "")
        or (listing.get("location") or "").strip()
        or ((supplier.get("location") or "").strip() if supplier else "")
    )
    consent = derive_supplier_call_consent(supplier) if isinstance(supplier, dict) else {"eligible": False, "reason": "No opt-in consent recorded."}
    masked_phone = _mask_public_phone(
        (supplier.get("callPhone") or supplier.get("phone")) if isinstance(supplier, dict) else None
    )
    return {
        "listingId": listing_id,
        "companyName": listing.get("companyName") or (supplier.get("companyName") if supplier else "") or "",
        "supplierName": (supplier.get("name") if supplier else "") or listing.get("companyName") or "",
        "location": listing.get("location") or (supplier.get("location") if supplier else "") or "",
        "shopAddress": shop_address,
        "city": listing.get("city") or (supplier.get("city") if supplier else None) or None,
        "state": listing.get("state") or (supplier.get("state") if supplier else None) or None,
        "latitude": float(lat_raw) if has_coords else None,
        "longitude": float(lng_raw) if has_coords else None,
        "productName": listing.get("productName", ""),
        "partNumber": listing.get("partNumber", ""),
        "brand": listing.get("brand", ""),
        "category": listing.get("category", ""),
        "grade": listing.get("grade", "unspecified"),
        "compatibleModels": listing.get("compatibleModels") or [],
        "availability": listing.get("availability", "in_stock"),
        "leadTimeDays": listing.get("leadTimeDays", 0),
        "verificationStatus": listing.get("verificationStatus", "unverified"),
        "callConsentEligible": bool(consent.get("eligible")),
        "callIneligibleReason": consent.get("reason"),
        "maskedPhone": masked_phone,
        "informationSource": "catalogue",
    }


def derive_supplier_presence(supplier: dict[str, Any] | None, current_ms: int | None = None) -> dict[str, Any]:
    if not isinstance(supplier, dict):
        return {"status": "unknown", "lastSeenAtMs": None, "reliable": False}
    ts = now_ms() if current_ms is None else current_ms
    last_seen = supplier.get("lastSeenAtMs")
    if not is_number(last_seen):
        return {"status": "unknown", "lastSeenAtMs": None, "reliable": False}
    last_seen_int = int(last_seen)
    if supplier.get("presenceStatus") == "online" and ts - last_seen_int <= PRESENCE_TTL_MS:
        return {"status": "online", "lastSeenAtMs": last_seen_int, "reliable": True}
    return {"status": "offline", "lastSeenAtMs": last_seen_int, "reliable": True}


def derive_supplier_call_consent(supplier: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(supplier, dict):
        return {
            "eligible": False,
            "preferredLanguage": "mr-IN",
            "reason": "Supplier account is unavailable.",
        }
    consent = supplier.get("aiCallConsent")
    lang = (
        consent["preferredLanguage"]
        if isinstance(consent, dict) and isinstance(consent.get("preferredLanguage"), str)
        else (supplier.get("preferredLanguage") or "mr-IN")
    )
    if not isinstance(consent, dict) or consent.get("optedIn") is not True:
        return {
            "eligible": False,
            "preferredLanguage": lang,
            "reason": "Supplier has not opted in to AI voice calls.",
        }
    cleaned_phone = re.sub(r"[\s()-]", "", str(supplier.get("phone") or "").strip())
    if not re.match(r"^\+[1-9]\d{6,14}$", cleaned_phone):
        return {
            "eligible": False,
            "preferredLanguage": lang,
            "reason": "Supplier phone number is not in verified E.164 format.",
        }
    return {"eligible": True, "preferredLanguage": lang, "reason": None}


def append_status_history(
    existing: Any,
    status: str,
    actor_role: str,
    note: str,
    current_ms: int,
) -> list[dict[str, Any]]:
    base = list(existing[-29:]) if isinstance(existing, list) else []
    base.append({
        "status": status,
        "actorRole": actor_role,
        "note": str(note or "")[:200],
        "atMs": current_ms,
    })
    return base


def sanitize_discovery_entry(entry: Any) -> Any:
    if not isinstance(entry, dict):
        return entry
    hidden = {"supplierUid", "itemId", "phone", "email"}
    return {k: v for k, v in entry.items() if k not in hidden}


def compute_buyer_workflow_status(buyer_order: dict[str, Any], entries: Any) -> str:
    current = buyer_order.get("status")
    if current in ("confirmed", "awaiting_approval", "pending_supplier_acceptance", "cancelled"):
        return str(current)
    if not isinstance(entries, list) or len(entries) == 0:
        return "supplier_discovery_pending"
    if any(e.get("quotationStatus") == "issued" for e in entries if isinstance(e, dict)):
        return "quotation_received"
    if any(
        isinstance(e, dict) and (e.get("supplierResponseStatus") == "available" or e.get("discoveryStatus") == "responded")
        for e in entries
    ):
        return "supplier_responded"
    if all(
        isinstance(e, dict)
        and (e.get("supplierResponseStatus") in ("declined", "unavailable", "rejected") or e.get("discoveryStatus") == "declined")
        for e in entries
    ):
        return "rejected"
    if any(
        isinstance(e, dict) and (e.get("discoveryStatus") == "contacted" or e.get("quotationStatus") == "requested")
        for e in entries
    ):
        return "supplier_contacted"
    return "request_submitted"


def sanitize_record(doc_id: str, data: dict[str, Any]) -> dict[str, Any]:
    hidden = {
        "buyerUid",
        "supplierUid",
        "requestHash",
        "inventoryUnitPriceAtQuote",
        "activeQuotes",
        "supplierMatchMap",
        "itemId",
    }
    out: dict[str, Any] = {"id": doc_id}
    for key, val in data.items():
        if key in hidden:
            continue
        if key == "discoverySuppliers" and isinstance(val, list):
            out[key] = [sanitize_discovery_entry(e) for e in val]
            continue
        ms = ts_to_ms(val)
        out[key] = ms if (ms is not None and not isinstance(val, (int, float))) else val
    if out.get("status") == "issued" and isinstance(out.get("validUntilMs"), (int, float)) and out["validUntilMs"] <= now_ms():
        out["status"] = "expired"
    return out


def validate_date_yyyy_mm_dd(value: Any, field: str) -> str | None:
    val = optional_string(value, field, 10)
    if val is None:
        return None
    if not DATE_ISO_RE.match(val):
        raise MarketplaceError("invalid-argument", f"Invalid {field}.")
    try:
        time.strptime(val, "%Y-%m-%d")
    except ValueError as exc:
        raise MarketplaceError("invalid-argument", f"Invalid {field}.") from exc
    return val


def constant_time_equal(a: str | None, b: str | None) -> bool:
    if not a or not b:
        return False
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))
