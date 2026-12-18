"""Normalized call event definitions and idempotent webhook replay guard."""
from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
import time
from typing import Any


TERMINAL_CALL_STATUSES = frozenset({
    "completed",
    "no_answer",
    "busy",
    "rejected",
    "failed",
    "cancelled",
})

ALLOWED_TRANSITIONS: dict[str, frozenset[str]] = {
    "queued": frozenset({"initiating", "ringing", "cancelled", "failed"}),
    "initiating": frozenset({"ringing", "connected", "no_answer", "busy", "rejected", "failed", "cancelled"}),
    "ringing": frozenset({"connected", "no_answer", "busy", "rejected", "failed", "cancelled"}),
    "connected": frozenset({"completed", "failed", "cancelled"}),
    "failed": frozenset({"initiating", "cancelled"}),
}


@dataclass
class TrackedCall:
    call_id: str
    batch_id: str
    buyer_uid: str
    supplier_uid: str
    supplier_company_name: str
    masked_phone: str
    product_name: str
    part_number: str
    quantity: int
    language: str
    mode: str
    is_demo_mode: bool
    status: str = "queued"
    session_id: str = ""
    brand: str = ""
    machine_model: str = ""
    recording_consent: bool = False
    buyer_name: str = ""
    buyer_company_name: str = ""
    buyer_email: str = ""
    buyer_phone: str = ""
    buyer_location: str = ""
    product_id: str = ""
    enquiry_id: str = ""
    product_description: str = ""
    specifications: str = ""
    delivery_location: str = ""
    required_by_date: str = ""
    provider_call_id: str = ""
    attempts: int = 0
    duration_seconds: int = 0
    call_summary: str = ""
    transcript: str | None = None
    extracted: dict[str, Any] | None = None
    opt_out_requested: bool = False
    updated_at: float = field(default_factory=time.time)


class WebhookDeduplicator:
    """Bounded replay guard rejecting duplicate webhook event IDs."""

    def __init__(self, max_entries: int = 5000) -> None:
        self._max_entries = max_entries
        self._order: deque[str] = deque()
        self._seen: set[str] = set()

    def mark_if_new(self, provider: str, event_id: str) -> bool:
        key = f"{provider}:{event_id}"
        if not event_id or key in self._seen:
            return False
        if len(self._order) >= self._max_entries:
            oldest = self._order.popleft()
            self._seen.discard(oldest)
        self._order.append(key)
        self._seen.add(key)
        return True
