"""Dedicated AI Supplier Calling Voice Agent and live streaming contract."""
from __future__ import annotations

import asyncio
import json
import os
import re
from dataclasses import dataclass, field
from typing import Any, Literal, Optional

import requests
from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from ..config import get_settings
from ..local_llm import OllamaLocalLLMProvider, get_llm_provider_mode


SUPPLIER_CALL_INSTRUCTIONS = (
    "You are PARTBRIDGE AI's Supplier Calling Voice Agent making an outbound call "
    "on behalf of an industrial spare-parts buyer. "
    "ALWAYS identify yourself immediately as the PARTBRIDGE AI assistant, state that this is a business "
    "availability enquiry (not a sales blast), and ask whether it is a suitable time to speak. "
    "Use only the requested language ('mr-IN' Marathi primary default, 'te-IN' Telugu, 'en-IN' Indian English, or 'hi-IN' Hindi). "
    "Preserve all machine model numbers, part numbers, brands, units, and INR amounts verbatim. "
    "Collect strictly: (1) whether you have the requested part, (2) available quantity, "
    "(3) unit price and currency (default INR), (4) expected delivery time, "
    "(5) any compatible alternatives if needed, and (6) whether you can provide a formal quotation in PARTBRIDGE, "
    "plus delivery charges, tax info, and quotation validity if stated. "
    "Confirm key numbers clearly before ending the call. "
    "NEVER invent supplier prices or stock; mark unstated fields as unknown. NEVER promise, accept, or place a binding order. "
    "NEVER disclose another supplier's pricing, UID, or confidential buyer details. "
    "If the supplier declines, asks not to be called again, or withdraws consent, immediately apologize, "
    "end the call politely, and set opt_out_requested=True."
)

_OPT_OUT_RE = re.compile(
    r"\b(do not call|don't call|stop calling|opt out|remove my number|no ai calls|never call)\b"
    r"|కాల్\s*చేయవద్దు|మళ్ళీ\s*కాల్\s*చేయకండి"
    r"|कॉल\s*करू\s*नका|पुन्हा\s*कॉल\s*करू\s*नका|फोन\s*करू\s*नका"
    r"|कॉल\s*मत\s*करिए|कॉल\s*मत\s*करो|दोबारा\s*कॉल\s*मत\s*करना",
    re.I,
)


_PLACEHOLDER_EXACT_RE = re.compile(
    r"^(buyer\s*name|company\s*name|product\s*name|product\s*quantity|part\s*number|"
    r"model\s*number|supplier\s*name|your\s+name|your\s+company|placeholder|n/?a|none|null|undefined|unknown)$",
    re.I,
)
_TEMPLATE_BRACES_RE = re.compile(r"\{\{[^{}]*\}\}|\$\{[^{}]*\}")
_CONTAINS_PLACEHOLDER_RE = re.compile(
    r"(\{\{[^{}]*\}\}|\$\{[^{}]*\}"
    r"|\b(Buyer Name|Company Name|Product Name|Product Quantity|Part Number|Model Number|Supplier Name)\b)",
)


def sanitize_voice_value(value: Any, max_len: int = 240) -> str:
    """Return clean non-placeholder string or empty string (never literal placeholders or template braces)."""
    if value is None or isinstance(value, bool):
        return ""
    if isinstance(value, (int, float)):
        return str(value)
    text = " ".join(str(value).split()).strip()
    if not text:
        return ""
    if _PLACEHOLDER_EXACT_RE.match(text):
        return ""
    if _TEMPLATE_BRACES_RE.search(text):
        return ""
    if len(text) >= 2 and text.startswith("{") and text.endswith("}"):
        return ""
    return text[:max_len]


def sanitize_spoken_reply(text: Any, fallback: str) -> str:
    """Ensure spoken/TTS AI turns never utter template variables or literal placeholder labels."""
    cleaned = " ".join(str(text or "").split()).strip()
    if not cleaned or _CONTAINS_PLACEHOLDER_RE.search(cleaned):
        return fallback
    return cleaned[:1000]


def sanitize_custom_variables(raw: dict[str, Any]) -> dict[str, Any]:
    """Strip empty, nullish, and placeholder values from OmniDimension custom_variables / call_context."""
    cleaned: dict[str, Any] = {}
    for key, val in (raw or {}).items():
        if isinstance(val, int) and not isinstance(val, bool):
            cleaned[key] = val
            continue
        if isinstance(val, float):
            cleaned[key] = val
            continue
        s = sanitize_voice_value(val, max_len=400)
        if s:
            cleaned[key] = s
    return cleaned


def build_omnidimension_call_variables(
    *,
    buyer_uid: str = "",
    buyer_name: str = "",
    buyer_company: str = "",
    buyer_email: str = "",
    buyer_phone: str = "",
    buyer_location: str = "",
    supplier_company: str = "",
    product_id: str = "",
    enquiry_id: str = "",
    order_id: str = "",
    calling_session_id: str = "",
    product_name: str = "",
    part_number: str = "",
    model_number: str = "",
    machine_model: str = "",
    brand: str = "",
    quantity: int = 1,
    product_description: str = "",
    specifications: str = "",
    delivery_location: str = "",
    required_by_date: str = "",
    language: str = "mr-IN",
    call_purpose: str = "",
    matched_supplier_count: Optional[int] = None,
    matched_suppliers: str = "",
) -> dict[str, Any]:
    """Build verified, consistent OmniDimension custom_variables/call_context without unbound template gaps."""
    clean_buyer = sanitize_voice_value(buyer_name, 100)
    clean_company = sanitize_voice_value(buyer_company, 120)
    clean_supplier = sanitize_voice_value(supplier_company, 140)
    clean_brand = sanitize_voice_value(brand, 80)
    clean_product = sanitize_voice_value(product_name, 160)
    clean_part = sanitize_voice_value(part_number, 80)
    clean_model = sanitize_voice_value(machine_model or model_number, 80)
    clean_desc = sanitize_voice_value(product_description, 320)
    clean_specs = sanitize_voice_value(specifications, 320)
    clean_loc = sanitize_voice_value(delivery_location or buyer_location, 180)
    clean_date = sanitize_voice_value(required_by_date, 60)
    qty = max(1, int(quantity or 1))

    resolved_product_label = (
        clean_product
        or " ".join(x for x in (clean_brand, clean_part, clean_model) if x).strip()
        or "Industrial spare part requirement"
    )
    resolved_buyer = clean_buyer or "a verified industrial buyer"
    resolved_company = clean_company or "Verified PARTBRIDGE buyer account"
    resolved_supplier = clean_supplier or "Verified supplier"
    resolved_model = clean_model or clean_part or "Standard machine fitment"
    resolved_desc = clean_desc or f"Procurement enquiry for {resolved_product_label}"
    resolved_specs = clean_specs or (
        f"Compatibility verification required for {resolved_model}"
        if (clean_model or clean_part)
        else "Standard technical specifications and OEM/aftermarket grade confirmation"
    )
    resolved_purpose = sanitize_voice_value(call_purpose, 300) or (
        f"Confirm availability, unit price, quantity, delivery timeline, and compatibility for {resolved_product_label} (Qty {qty})."
    )

    opening_line = SupplierCallingAgent().opening_prompt(
        part_name=clean_product or resolved_product_label,
        part_number=clean_part,
        brand=clean_brand,
        quantity=qty,
        language=language or "mr-IN",
        buyer_name=clean_buyer,
        buyer_company=clean_company,
        supplier_company=clean_supplier,
        machine_model=clean_model,
        product_description=clean_desc,
        specifications=clean_specs,
    )

    payload: dict[str, Any] = {
        "buyer_name": resolved_buyer,
        "buyer_company": resolved_company,
        "company_name": resolved_company,
        "supplier_company": resolved_supplier,
        "supplier_name": resolved_supplier,
        "product_name": resolved_product_label,
        "part_number": clean_part or clean_model or resolved_product_label,
        "model_number": resolved_model,
        "machine_model": resolved_model,
        "brand": clean_brand or "Unspecified brand",
        "quantity": qty,
        "requested_quantity": qty,
        "product_quantity": qty,
        "product_description": resolved_desc,
        "specifications": resolved_specs,
        "technical_specifications": resolved_specs,
        "delivery_location": clean_loc or "Buyer delivery location",
        "required_delivery_date": clean_date or "Flexible schedule",
        "language": sanitize_voice_value(language, 16) or "mr-IN",
        "__languages": sanitize_voice_value(language, 16) or "mr-IN",
        "call_purpose": resolved_purpose,
        "opening_line": opening_line,
    }
    optional_identity = sanitize_custom_variables({
        "buyer_uid": buyer_uid,
        "buyer_email": buyer_email,
        "buyer_phone": buyer_phone,
        "buyer_location": buyer_location,
        "product_id": product_id,
        "enquiry_id": enquiry_id,
        "order_id": order_id,
        "calling_session_id": calling_session_id,
        "matched_suppliers": matched_suppliers,
    })
    payload.update(optional_identity)
    if matched_supplier_count is not None and matched_supplier_count >= 0:
        payload["matched_supplier_count"] = int(matched_supplier_count)
    return payload


class CallQuoteExtract(BaseModel):
    requested_part_number: str = "unknown"
    compatible_models: str = "unknown"
    availability: Literal["in_stock", "limited", "out_of_stock", "unknown"] = "unknown"
    available_quantity: Optional[int] = Field(default=None, ge=0, le=1000000)
    part_grade: Literal["oem", "aftermarket", "genuine", "refurbished", "unknown"] = "unknown"
    condition: Literal["new", "used", "refurbished", "unknown"] = "unknown"
    unit_price: Optional[float] = Field(default=None, gt=0, le=1e9)
    currency: str = "INR"
    bulk_pricing: str = "unknown"
    moq: Optional[int] = Field(default=None, ge=1, le=1000000)
    delivery_time_days: Optional[int] = Field(default=None, ge=0, le=365)
    delivery_charges: Optional[float] = Field(default=None, ge=0, le=1e9)
    total_estimated_price: Optional[float] = Field(default=None, gt=0, le=1e11)
    tax_info: str = "unknown"
    warranty: str = "unknown"
    return_policy: str = "unknown"
    payment_terms: str = "unknown"
    delivery_estimate: str = "unknown"
    supplier_decision: Literal["willing_to_supply", "rejected", "unknown"] = "unknown"
    validity_note: str = ""
    supplier_notes: str = ""
    supplier_remarks: str = ""
    opt_out_requested: bool = False
    call_summary: str = ""
    information_source: Literal["phone_call_unconfirmed"] = "phone_call_unconfirmed"


@dataclass
class MediaStreamSession:
    """Contract for low-latency bidirectional WebSocket PSTN streaming (Exotel AgentStream / Twilio Media Streams)."""

    call_id: str
    batch_id: str = ""
    buyer_uid: str = ""
    supplier_uid: str = ""
    provider_name: str = "exotel"
    session_id: Optional[str] = None
    stream_sid: str = ""
    language: str = "mr-IN"
    sample_rate_hz: int = 8000
    encoding: str = "pcm16"
    silence_timeout_sec: float = 8.0
    barge_in_enabled: bool = True
    recording_consent: bool = False
    active: bool = True
    barge_in_count: int = 0
    turns_completed: int = 0
    transcript_turns: list[dict[str, str]] = field(default_factory=list)


class SupplierCallingAgent:
    """Conducts buyer-authorized supplier verification calls in Marathi (mr-IN), Telugu (te-IN), English (en-IN), or Hindi (hi-IN)."""

    def opening_prompt(
        self,
        *,
        part_name: str,
        part_number: str,
        brand: str,
        quantity: int,
        language: str = "mr-IN",
        buyer_name: str = "",
        buyer_company: str = "",
        supplier_company: str = "",
        machine_model: str = "",
        product_description: str = "",
        specifications: str = "",
    ) -> str:
        clean_brand = sanitize_voice_value(brand, 80)
        clean_part = sanitize_voice_value(part_name, 150)
        clean_num = sanitize_voice_value(part_number, 80)
        clean_model = sanitize_voice_value(machine_model, 80)
        clean_supplier = sanitize_voice_value(supplier_company, 120)
        clean_desc = sanitize_voice_value(product_description, 160)
        clean_specs = sanitize_voice_value(specifications, 160)
        base_label = f"{clean_brand} {clean_part}".strip() or "industrial spare part"
        item_label = f"{base_label} ({clean_num})" if clean_num else base_label
        if clean_model and clean_model.lower() not in item_label.lower():
            item_label = f"{item_label} for {clean_model}"
        spec_note = clean_specs or clean_desc
        clean_buyer = sanitize_voice_value(buyer_name, 100)
        clean_company = sanitize_voice_value(buyer_company, 120)

        if language == "mr-IN":
            greet_sup = f" {clean_supplier} मधील टीमला" if clean_supplier else ""
            who = (
                f"{clean_company} मधील {clean_buyer} यांच्या वतीने"
                if clean_buyer and clean_company
                else (f"{clean_company} या खरेदीदार कंपनीतर्फे" if clean_company else "एका इंडस्ट्रियल खरेदीदारातर्फे")
            )
            spec_clause = f" ({spec_note})" if spec_note else ""
            return (
                f"नमस्कार{greet_sup}, मी PARTBRIDGE AI ची ऑटोमेटेड परचेसिंग असिस्टंट बोलत आहे. मी {who} "
                f"{item_label}{spec_clause}, नग {quantity} च्या उपलब्धतेबद्दल चौकशी करण्यासाठी कॉल करत आहे. "
                "आत्ता बोलण्यासाठी आपल्याकडे योग्य वेळ आहे का?"
            )
        if language == "te-IN":
            greet_sup = f" {clean_supplier} గారు," if clean_supplier else ""
            who = (
                f"{clean_company} నుండి {clean_buyer} తరపున"
                if clean_buyer and clean_company
                else (f"{clean_company} తరపున" if clean_company else "ఒక ఇండస్ట్రియల్ బయ్యర్ తరపున")
            )
            spec_clause = f" ({spec_note})" if spec_note else ""
            return (
                f"నమస్కారం{greet_sup} నేను PARTBRIDGE AI ఆటోమేటెడ్ పర్చేసింగ్ అసిస్టెంట్‌ని. {who} "
                f"{item_label}{spec_clause} (పరిమాణం {quantity}) లభ్యత గురించి మాట్లాడటానికి కాల్ చేస్తున్నాను. "
                "ఇప్పుడు మాట్లాడటానికి మీకు అనుకూలంగా ఉందా?"
            )
        if language == "hi-IN":
            greet_sup = f" {clean_supplier}," if clean_supplier else ""
            who = (
                f"{clean_company} के {clean_buyer} की ओर से"
                if clean_buyer and clean_company
                else (f"{clean_company} की ओर से" if clean_company else "एक इंडस्ट्रियल खरीदार की ओर से")
            )
            spec_clause = f" ({spec_note})" if spec_note else ""
            return (
                f"नमस्ते{greet_sup} मैं PARTBRIDGE AI की ऑटोमेटेड परचेज़िंग असिस्टेंट बोल रही हूँ। मैं {who} "
                f"{item_label}{spec_clause} (मात्रा {quantity}) की उपलब्धता जानने के लिए कॉल कर रही हूँ। "
                "क्या अभी बात करने का सही समय है?"
            )
        greet_sup = f" {clean_supplier} team," if clean_supplier else ""
        if clean_buyer and clean_company:
            on_behalf = f"on behalf of {clean_buyer} from {clean_company}"
        elif clean_company:
            on_behalf = f"on behalf of {clean_company}"
        elif clean_buyer:
            on_behalf = f"on behalf of {clean_buyer}"
        else:
            on_behalf = "on behalf of a verified industrial buyer"
        spec_clause = f" with specifications {spec_note}" if spec_note else ""
        return (
            f"Hello{greet_sup} this is PARTBRIDGE AI's automated purchasing assistant calling {on_behalf} "
            f"regarding {item_label}{spec_clause}, quantity {quantity}. Is this a suitable time to discuss availability?"
        )

    def buyer_assistant_turn(
        self,
        *,
        user_message: str,
        language: str,
        buyer_context: dict[str, Any],
        product_context: dict[str, Any],
        supplier_summary: str = "",
        history: Optional[list[dict[str, str]]] = None,
    ) -> dict[str, Any]:
        """Conduct an authenticated buyer-side OmniDimension voice assistant turn with zero placeholders."""
        b = sanitize_custom_variables(buyer_context)
        p = sanitize_custom_variables(product_context)
        buyer_name = b.get("buyer_name", "")
        company_name = b.get("company_name", "")
        product_label = " ".join(x for x in [p.get("brand", ""), p.get("product_name", ""), p.get("part_number", "")] if x).strip()
        qty = p.get("requested_quantity") or p.get("quantity") or ""

        missing_buyer = [
            label for key, label in [
                ("buyer_name", "your name"),
                ("company_name", "your company name"),
                ("buyer_phone", "your phone number"),
                ("delivery_location", "your delivery location"),
            ]
            if not (b.get(key) or p.get(key))
        ]
        missing_product = []
        if not product_label and not p.get("model_number"):
            missing_product.append("the spare part or machine model number")
        if not qty:
            missing_product.append("required quantity")

        known_facts = []
        if buyer_name or company_name:
            known_facts.append(f"Authenticated Buyer: {buyer_name or 'Verified user'} ({company_name or 'Registered account'})")
        if b.get("buyer_phone"):
            known_facts.append(f"Buyer Phone: {b['buyer_phone']}")
        if p.get("delivery_location") or b.get("buyer_location"):
            known_facts.append(f"Delivery Location: {p.get('delivery_location') or b.get('buyer_location')}")
        if product_label:
            known_facts.append(f"Selected Product: {product_label} (Qty: {qty or 1})")
        if p.get("model_number") or p.get("machine_model"):
            known_facts.append(f"Machine Model: {p.get('model_number') or p.get('machine_model')}")
        if p.get("product_description"):
            known_facts.append(f"Description: {p['product_description']}")
        if p.get("specifications"):
            known_facts.append(f"Technical Specifications: {p['specifications']}")
        if supplier_summary:
            known_facts.append(f"Matched Suppliers: {sanitize_voice_value(supplier_summary, 300)}")

        system_prompt = (
            "You are the PARTBRIDGE AI Buyer Voice Assistant helping an authenticated industrial buyer contact suppliers. "
            "Use ONLY verified details provided below. NEVER speak placeholder words like 'Buyer Name', 'Company Name', "
            "'Product Name', or template braces. NEVER repeat asking for profile/product fields already listed in Verified Context. "
            f"Respond in concise, natural conversational {language}.\n\n"
            "Verified Context:\n" + ("\n".join(known_facts) if known_facts else "Minimal context available.")
        )

        llm_mode = get_llm_provider_mode()
        if llm_mode == "ollama":
            try:
                ollama = OllamaLocalLLMProvider()
                msgs = [{"role": "system", "content": system_prompt}]
                for h in (history or [])[-6:]:
                    role = "assistant" if h.get("speaker") == "ai" else "user"
                    txt = sanitize_voice_value(h.get("text"), 600)
                    if txt:
                        msgs.append({"role": role, "content": txt})
                msgs.append({"role": "user", "content": sanitize_voice_value(user_message, 800) or "Summarize current status."})
                resp = requests.post(
                    f"{ollama.base_url}/api/chat",
                    json={"model": ollama.model, "stream": False, "options": {"temperature": 0.2}, "messages": msgs},
                    timeout=18.0,
                )
                if resp.status_code < 400:
                    text = ((resp.json().get("message") or {}).get("content") or "").strip()
                    if text and not any(tok in text for tok in ("Buyer Name", "Company Name", "Product Name", "Product Quantity", "{{", "}}")):
                        return {"reply": text, "missingFields": missing_buyer + missing_product, "source": "ollama"}
            except Exception:
                pass

        # Deterministic verified fallback (zero placeholders)
        greet = (
            f"{buyer_name} ({company_name})"
            if buyer_name and company_name
            else (buyer_name or company_name or "there")
        )
        user_low = (user_message or "").lower()
        if any(w in user_low for w in ("hello", "hi", "start", "namaste", "नमस्कार", "నమస్కారం")) or not (user_message or "").strip():
            if product_label:
                reply = (
                    f"Hello {greet}. I have loaded {product_label} (Qty {qty or 1}) from your buyer workspace"
                    + (f" and found {sanitize_voice_value(supplier_summary, 180)}." if supplier_summary else ".")
                    + (" Please provide " + ", ".join(missing_buyer[:2]) + " when ready, or click Start AI Supplier Calls."
                       if missing_buyer else " Click Start AI Supplier Calls whenever you authorize outreach.")
                )
            else:
                ask = ", ".join(missing_product) or "the part or enquiry you need"
                reply = f"Hello {greet}. Please select a product or tell me {ask} so I can find matching suppliers."
        elif "missing" in user_low or "detail" in user_low:
            all_missing = missing_buyer + missing_product
            reply = (
                f"Everything looks ready for {product_label or 'your request'}."
                if not all_missing
                else f"We only need {', '.join(all_missing)} before starting supplier calls."
            )
        else:
            reply = (
                f"Got it, {greet}. For {product_label or 'your selected spare part'} (Qty {qty or 1}), "
                + (
                    f"matching suppliers are ready ({sanitize_voice_value(supplier_summary, 180)}). Use Start AI Supplier Calls to collect prices, MOQ, warranty, and delivery times."
                    if supplier_summary
                    else "let me search verified suppliers first, or adjust your part/model filters above."
                )
            )
        return {"reply": reply, "missingFields": missing_buyer + missing_product, "source": "deterministic_verified"}

    def detect_opt_out(self, supplier_utterance: str) -> bool:
        return bool(_OPT_OUT_RE.search(supplier_utterance or ""))

    def generate_next_turn(
        self,
        *,
        part_name: str,
        part_number: str,
        brand: str,
        machine_model: str,
        quantity: int,
        language: str,
        conversation_turns: list[dict[str, str]],
        buyer_name: str = "",
        buyer_company: str = "",
        supplier_company: str = "",
        product_description: str = "",
        specifications: str = "",
        delivery_location: str = "",
        required_by_date: str = "",
    ) -> dict[str, Any]:
        """Generate the next conversational agent line with full verified context and zero placeholders."""
        last_supplier = next(
            (t["text"] for t in reversed(conversation_turns) if t.get("speaker") == "supplier"),
            "",
        )
        if self.detect_opt_out(last_supplier):
            closings = {
                "mr-IN": "समजले. आम्ही तुमची पसंती नोंदवली आहे; यापुढे ऑटोमेटेड AI कॉल केले जाणार नाहीत. धन्यवाद, नमस्कार.",
                "te-IN": "మీ సమయానికి ధన్యవాదాలు. మేము మీ నంబర్‌కు మళ్లీ AI కాల్స్ చేయము. మంచి రోజు.",
                "hi-IN": "समझ गया। मैंने आपकी प्राथमिकता दर्ज कर ली है ताकि आपको आगे कोई ऑटोमेटेड कॉल न आए। धन्यवाद, नमस्ते।",
            }
            closing = closings.get(
                language,
                "Understood. I have marked your preference so you will not receive further automated calls. Thank you and goodbye.",
            )
            return {"reply": closing, "should_end": True, "opt_out_requested": True}

        det_fallback = self._deterministic_turn(
            part_name=part_name,
            part_number=part_number,
            brand=brand,
            machine_model=machine_model,
            quantity=quantity,
            language=language,
            turns=conversation_turns,
            buyer_name=buyer_name,
            buyer_company=buyer_company,
            supplier_company=supplier_company,
            product_description=product_description,
            specifications=specifications,
            delivery_location=delivery_location,
            required_by_date=required_by_date,
        )

        clean_buyer = sanitize_voice_value(buyer_name, 100)
        clean_company = sanitize_voice_value(buyer_company, 120)
        clean_supplier = sanitize_voice_value(supplier_company, 120)
        clean_desc = sanitize_voice_value(product_description, 240)
        clean_specs = sanitize_voice_value(specifications, 240)
        clean_loc = sanitize_voice_value(delivery_location, 150)
        clean_date = sanitize_voice_value(required_by_date, 50)

        context_lines = [
            f"Target language: {language}",
            f"Requested part: {sanitize_voice_value(brand, 60)} {sanitize_voice_value(part_name, 140)}, part number {sanitize_voice_value(part_number, 60)}, machine {sanitize_voice_value(machine_model, 60) or 'standard fitment'}, qty {quantity}.",
        ]
        if clean_buyer or clean_company:
            context_lines.append(f"Represented buyer: {clean_buyer or 'Verified buyer'} from {clean_company or 'registered company'}.")
        if clean_supplier:
            context_lines.append(f"Supplier called: {clean_supplier}.")
        if clean_desc:
            context_lines.append(f"Part description: {clean_desc}.")
        if clean_specs:
            context_lines.append(f"Technical specifications: {clean_specs}.")
        if clean_loc:
            context_lines.append(f"Delivery location: {clean_loc}.")
        if clean_date:
            context_lines.append(f"Required delivery date: {clean_date}.")

        llm_mode = get_llm_provider_mode()
        transcript_text = "\n".join(f"{t['speaker']}: {t['text']}" for t in conversation_turns)
        prompt = (
            f"{SUPPLIER_CALL_INSTRUCTIONS}\n"
            + "\n".join(context_lines)
            + "\nNever use placeholder tokens like 'Buyer Name', 'Company Name', 'Product Name', or '{{...}}'.\n"
            + f"Call transcript so far:\n{transcript_text}\n"
            + "Return JSON with keys: reply (string), should_end (bool), opt_out_requested (bool)."
        )

        if llm_mode == "ollama":
            try:
                ollama = OllamaLocalLLMProvider()
                resp = requests.post(
                    f"{ollama.base_url}/api/chat",
                    json={
                        "model": ollama.model,
                        "stream": False,
                        "format": "json",
                        "options": {"temperature": 0.2},
                        "messages": [
                            {"role": "system", "content": SUPPLIER_CALL_INSTRUCTIONS},
                            {"role": "user", "content": prompt},
                        ],
                    },
                    timeout=20.0,
                )
                if resp.status_code < 400:
                    raw = ((resp.json().get("message") or {}).get("content") or "{}").strip()
                    parsed = json.loads(raw)
                    if isinstance(parsed, dict) and isinstance(parsed.get("reply"), str) and parsed["reply"].strip():
                        return {
                            "reply": sanitize_spoken_reply(parsed["reply"], det_fallback["reply"]),
                            "should_end": bool(parsed.get("should_end", False)),
                            "opt_out_requested": bool(parsed.get("opt_out_requested", False)),
                        }
            except Exception:
                pass
            return det_fallback

        api_key = os.getenv("GOOGLE_API_KEY", "").strip()
        settings = get_settings()
        if not api_key and not settings.use_vertexai:
            return det_fallback

        try:
            client = (
                genai.Client(vertexai=True, project=settings.vertex_project, location=settings.vertex_location)
                if settings.use_vertexai
                else genai.Client(api_key=api_key)
            )
            resp = client.models.generate_content(
                model=settings.model,
                contents=prompt,
                config=types.GenerateContentConfig(response_mime_type="application/json", temperature=0.2),
            )
            parsed = json.loads((resp.text or "{}").strip())
            if isinstance(parsed, dict) and isinstance(parsed.get("reply"), str):
                return {
                    "reply": sanitize_spoken_reply(parsed["reply"], det_fallback["reply"]),
                    "should_end": bool(parsed.get("should_end", False)),
                    "opt_out_requested": bool(parsed.get("opt_out_requested", False)),
                }
        except Exception:
            pass
        return det_fallback

    def _deterministic_turn(
        self,
        *,
        part_name: str,
        part_number: str,
        brand: str,
        machine_model: str = "",
        quantity: int,
        language: str,
        turns: list[dict[str, str]],
        buyer_name: str = "",
        buyer_company: str = "",
        supplier_company: str = "",
        product_description: str = "",
        specifications: str = "",
        delivery_location: str = "",
        required_by_date: str = "",
    ) -> dict[str, Any]:
        sup_turns = len([t for t in turns if t.get("speaker") == "supplier"])
        clean_brand = sanitize_voice_value(brand, 60)
        clean_part = sanitize_voice_value(part_name, 140)
        clean_num = sanitize_voice_value(part_number, 60)
        clean_model = sanitize_voice_value(machine_model, 60)
        clean_buyer = sanitize_voice_value(buyer_name, 100)
        clean_company = sanitize_voice_value(buyer_company, 120)
        clean_desc = sanitize_voice_value(product_description, 160)
        clean_specs = sanitize_voice_value(specifications, 160)
        clean_loc = sanitize_voice_value(delivery_location, 100)

        item_core = " ".join(x for x in (clean_brand, clean_part) if x).strip() or "requested spare part"
        item_ref = f"{item_core} ({clean_num})" if clean_num else item_core
        spec_detail = clean_specs or clean_desc
        buyer_label = (
            f"{clean_buyer} ({clean_company})"
            if clean_buyer and clean_company
            else (clean_company or clean_buyer or "खरेदीदार" if language in ("mr-IN", "hi-IN") else ("బయ్యర్" if language == "te-IN" else "the buyer"))
        )

        if language == "mr-IN":
            if sup_turns == 1:
                spec_q = f" ({spec_detail} वैशिष्ट्यांनुसार)" if spec_detail else (f" ({clean_model} मॉडेलसाठी)" if clean_model else "")
                return {"reply": f"धन्यवाद. आम्हाला {item_ref}{spec_q}, {quantity} नग हवे आहेत. हे स्टॉकमध्ये उपलब्ध आहे का आणि आवश्यक {quantity} नग मिळतील का?", "should_end": False, "opt_out_requested": False}
            if sup_turns == 2:
                compat_q = f"{spec_detail} किंवा {clean_model or item_core} साठी हा भाग पूर्णपणे सुसंगत (compatible) आहे का" if (spec_detail or clean_model) else "कोणता सुसंगत पर्यायी भाग (compatible alternative) उपलब्ध आहे का"
                loc_q = f" ({clean_loc} येथे डिलिव्हरीसाठी)" if clean_loc else ""
                return {"reply": f"कृपया प्रति नग दर (INR मध्ये), अपेक्षित डिलिव्हरी कालावधी{loc_q}, {compat_q}, आणि आपण PARTBRIDGE वर अधिकृत कोटेशन पाठवू शकता का ते सांगा.", "should_end": False, "opt_out_requested": False}
            return {"reply": f"माहिती दिल्याबद्दल धन्यवाद. मी हे सर्व तपशील {buyer_label} यांना कळवेन; अधिकृत कोटेशन PARTBRIDGE पोर्टलवर सबमिट करता येईल. धन्यवाद, शुभ दिवस.", "should_end": True, "opt_out_requested": False}
        if language == "te-IN":
            if sup_turns == 1:
                spec_q = f" ({spec_detail} స్పెసిఫికేషన్ ప్రకారం)" if spec_detail else (f" ({clean_model} మోడల్‌కు)" if clean_model else "")
                return {"reply": f"ధన్యవాదాలు. {item_ref}{spec_q} ({quantity} యూనిట్లు) మీ వద్ద స్టాక్‌లో ఉందా? కావాల్సిన {quantity} పీసులు అందుబాటులో ఉన్నాయా?", "should_end": False, "opt_out_requested": False}
            if sup_turns == 2:
                compat_q = f"{spec_detail} / {clean_model or item_core} కు ఇది పూర్తిగా కంపాటిబుల్‌గా ఉందా (compatible alternatives)" if (spec_detail or clean_model) else "ఏవైనా అనుకూలమైన ప్రత్యామ్నాయ పార్టులు (compatible alternatives) ఉన్నాయా"
                loc_q = f" ({clean_loc} కు)" if clean_loc else ""
                return {"reply": f"దయచేసి యూనిట్ ధర (INR), అంచనా డెలివరీ సమయం{loc_q}, {compat_q}, మరియు PARTBRIDGE లో అధికారిక కొటేషన్ ఇవ్వగలరా చెప్పండి.", "should_end": False, "opt_out_requested": False}
            return {"reply": f"ధన్యవాదాలు. ఈ వివరాలను నేను {buyer_label} కు తెలియజేస్తాను. దయచేసి అధికారిక కోట్‌ను PARTBRIDGE పోర్టల్‌లో కన్ఫర్మ్ చేయండి.", "should_end": True, "opt_out_requested": False}
        if language == "hi-IN":
            if sup_turns == 1:
                spec_q = f" ({spec_detail} विनिर्देशों के अनुसार)" if spec_detail else (f" ({clean_model} मॉडल के लिए)" if clean_model else "")
                return {"reply": f"धन्यवाद। हमें {item_ref}{spec_q}, मात्रा {quantity} चाहिए। क्या आपके पास यह पार्ट है और क्या {quantity} यूनिट उपलब्ध हैं?", "should_end": False, "opt_out_requested": False}
            if sup_turns == 2:
                compat_q = f"क्या यह {spec_detail or clean_model} के लिए पूरी तरह संगत (compatible) है या कोई संगत विकल्प उपलब्ध है" if (spec_detail or clean_model) else "कोई संगत विकल्प (compatible alternative) उपलब्ध है या नहीं"
                loc_q = f" ({clean_loc} डिलीवरी के लिए)" if clean_loc else ""
                return {"reply": f"कृपया प्रति यूनिट कीमत (INR में), डिलीवरी समय{loc_q}, {compat_q}, और क्या आप PARTBRIDGE पर औपचारिक कोटेशन दे सकते हैं बताएं।", "should_end": False, "opt_out_requested": False}
            return {"reply": f"जानकारी के लिए धन्यवाद। मैं ये विवरण {buyer_label} को भेज दूँगा; आधिकारिक कोटेशन PARTBRIDGE पोर्टल में सबमिट किया जा सकता है।", "should_end": True, "opt_out_requested": False}
        if sup_turns == 1:
            spec_q = f" matching {spec_detail}" if spec_detail else (f" for {clean_model}" if clean_model else "")
            return {"reply": f"Thank you. Do you currently have {item_ref}{spec_q} in stock, and is the required quantity of {quantity} units available?", "should_end": False, "opt_out_requested": False}
        if sup_turns == 2:
            compat_q = f"Can you also confirm technical compatibility with {spec_detail or clean_model} (or compatible OEM/aftermarket alternatives)" if (spec_detail or clean_model) else "Also, are there any compatible alternatives"
            loc_q = f" to {clean_loc}" if clean_loc else ""
            return {"reply": f"What is your unit price in INR and expected delivery timeline{loc_q}? {compat_q}, and can you provide a formal quotation on PARTBRIDGE?", "should_end": False, "opt_out_requested": False}
        return {"reply": f"Thank you for sharing those details. I will pass them to {buyer_label}; formal quotations can be confirmed on PARTBRIDGE. Have a good day.", "should_end": True, "opt_out_requested": False}

    def extract_call_summary(self, *, turns: list[dict[str, str]], language: str) -> CallQuoteExtract:
        """Extract strictly unconfirmed advisory quote data from completed call turns."""
        combined_sup = " ".join(t["text"] for t in turns if t.get("speaker") == "supplier")
        if self.detect_opt_out(combined_sup):
            return CallQuoteExtract(
                availability="unknown",
                opt_out_requested=True,
                call_summary="Supplier asked to opt out of AI voice calls. Preference updated.",
            )

        transcript_text = "\n".join(f"{t['speaker']}: {t['text']}" for t in turns)
        extract_prompt = (
            "Extract only explicitly stated supplier facts from this phone transcript into JSON matching keys: "
            "requested_part_number (str), compatible_models (str), "
            "availability ('in_stock'|'limited'|'out_of_stock'|'unknown'), available_quantity (int|null), "
            "unit_price (float|null), currency ('INR'), delivery_time_days (int|null), delivery_charges (float|null), "
            "delivery_estimate (str), tax_info (str), warranty (str), return_policy (str), validity_note (str), "
            "supplier_decision ('willing_to_supply'|'needs_follow_up'|'rejected'|'unknown'), "
            "supplier_notes (str), opt_out_requested (bool), call_summary (str), "
            "information_source ('phone_call_unconfirmed'). Never invent prices, stock, alternatives, or delivery days; use 'unknown' or null when unconfirmed.\n"
            f"Transcript ({language}):\n{transcript_text}"
        )

        if get_llm_provider_mode() == "ollama":
            try:
                ollama = OllamaLocalLLMProvider()
                resp = requests.post(
                    f"{ollama.base_url}/api/chat",
                    json={
                        "model": ollama.model,
                        "stream": False,
                        "format": "json",
                        "options": {"temperature": 0.0},
                        "messages": [{"role": "user", "content": extract_prompt}],
                    },
                    timeout=20.0,
                )
                if resp.status_code < 400:
                    raw = ((resp.json().get("message") or {}).get("content") or "{}").strip()
                    data = CallQuoteExtract.model_validate_json(raw)
                    data.information_source = "phone_call_unconfirmed"
                    return data
            except Exception:
                pass
            return CallQuoteExtract(
                availability="unknown",
                supplier_notes=combined_sup[:450],
                call_summary="Call completed. Review transcript before requesting or confirming a quotation.",
            )

        api_key = os.getenv("GOOGLE_API_KEY", "").strip()
        settings = get_settings()
        if api_key or settings.use_vertexai:
            try:
                client = (
                    genai.Client(vertexai=True, project=settings.vertex_project, location=settings.vertex_location)
                    if settings.use_vertexai
                    else genai.Client(api_key=api_key)
                )
                resp = client.models.generate_content(
                    model=settings.model,
                    contents=extract_prompt,
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        response_schema=CallQuoteExtract,
                        temperature=0.0,
                    ),
                )
                if resp.text:
                    data = CallQuoteExtract.model_validate_json(resp.text)
                    data.information_source = "phone_call_unconfirmed"
                    return data
            except Exception:
                pass

        return CallQuoteExtract(
            availability="unknown",
            supplier_notes=combined_sup[:450],
            call_summary="Call completed. Review transcript before requesting or confirming a quotation.",
        )


async def simulate_demo_supplier_dialogue(
    agent: SupplierCallingAgent,
    *,
    part_name: str,
    part_number: str,
    brand: str,
    machine_model: str,
    quantity: int,
    language: str,
    buyer_name: str = "",
    buyer_company: str = "",
    supplier_company: str = "",
    product_description: str = "",
    specifications: str = "",
    delivery_location: str = "",
    required_by_date: str = "",
) -> tuple[str, CallQuoteExtract]:
    """Local DEMO MODE dialogue generator (no PSTN audio, labeled clearly in output)."""
    turns: list[dict[str, str]] = []
    open_line = agent.opening_prompt(
        part_name=part_name,
        part_number=part_number,
        brand=brand,
        quantity=quantity,
        language=language,
        buyer_name=buyer_name,
        buyer_company=buyer_company,
        supplier_company=supplier_company,
        machine_model=machine_model,
        product_description=product_description,
        specifications=specifications,
    )
    turns.append({"speaker": "ai", "text": open_line})
    ack_map = {
        "mr-IN": "हो, बोला.",
        "te-IN": "అవును, చెప్పండి.",
        "hi-IN": "हाँ, बताइए।",
    }
    turns.append({
        "speaker": "supplier",
        "text": ack_map.get(language, "Yes, please go ahead."),
    })
    ctx_kwargs = {
        "part_name": part_name,
        "part_number": part_number,
        "brand": brand,
        "machine_model": machine_model,
        "quantity": quantity,
        "language": language,
        "buyer_name": buyer_name,
        "buyer_company": buyer_company,
        "supplier_company": supplier_company,
        "product_description": product_description,
        "specifications": specifications,
        "delivery_location": delivery_location,
        "required_by_date": required_by_date,
    }
    q1 = await asyncio.to_thread(
        agent.generate_next_turn,
        **ctx_kwargs,
        conversation_turns=turns,
    )
    turns.append({"speaker": "ai", "text": q1["reply"]})
    qty = max(quantity, 8)
    stock_map = {
        "mr-IN": f"होय, माझ्याकडे {qty} नग स्टॉकमध्ये उपलब्ध आहेत.",
        "te-IN": f"అవును, మా వద్ద {qty} యూనిట్లు అందుబాటులో ఉన్నాయి.",
        "hi-IN": f"हाँ, मेरे पास {qty} यूनिट स्टॉक में उपलब्ध हैं।",
    }
    turns.append({
        "speaker": "supplier",
        "text": stock_map.get(language, f"Yes, I have {qty} units available in stock matching the specification."),
    })
    q2 = await asyncio.to_thread(
        agent.generate_next_turn,
        **ctx_kwargs,
        conversation_turns=turns,
    )
    turns.append({"speaker": "ai", "text": q2["reply"]})
    price_map = {
        "mr-IN": "प्रति नग ₹2,500 दर, डिलिव्हरी 2 दिवसांत, अधिक 18% GST. OEM उपलब्ध आहे आणि आम्ही PARTBRIDGE वर अधिकृत कोटेशन पाठवू शकतो.",
        "te-IN": "ఒక్కోటి ₹2,500, డెలివరీ 2 రోజుల్లో, GST 18% అదనం. OEM స్టాక్ ఉంది మరియు PARTBRIDGE లో అధికారిక కొటేషన్ ఇవ్వగలము.",
        "hi-IN": "प्रति यूनिट ₹2,500, डिलीवरी 2 दिनों में, 18% GST अतिरिक्त। OEM स्टॉक उपलब्ध है और हम PARTBRIDGE पर औपचारिक कोटेशन दे सकते हैं।",
    }
    turns.append({
        "speaker": "supplier",
        "text": price_map.get(language, "Unit price is 2500 INR, delivery in 2 days, plus 18% GST and 150 INR freight, compatible OEM replacement available, and we can issue a formal quotation on PARTBRIDGE."),
    })
    q3 = await asyncio.to_thread(
        agent.generate_next_turn,
        **ctx_kwargs,
        conversation_turns=turns,
    )
    turns.append({"speaker": "ai", "text": q3["reply"]})

    transcript = "\n".join(f"{'AI' if t['speaker'] == 'ai' else 'Supplier (DEMO)'}: {t['text']}" for t in turns)
    target_ref = sanitize_voice_value(part_number, 80) or sanitize_voice_value(part_name, 80) or "requested part"
    extract = CallQuoteExtract(
        requested_part_number=part_number or "unknown",
        compatible_models=machine_model or sanitize_voice_value(specifications, 120) or "unknown",
        availability="in_stock",
        available_quantity=max(quantity, 8),
        part_grade="oem",
        condition="new",
        unit_price=2500.0,
        currency="INR",
        delivery_time_days=2,
        delivery_charges=150.0,
        total_estimated_price=round(2500.0 * max(quantity, 1) + 150.0, 2),
        tax_info="18% GST extra (DEMO)",
        warranty="6 months standard DEMO warranty",
        return_policy="7-day unused return (DEMO)",
        delivery_estimate="2 days (DEMO)",
        supplier_decision="willing_to_supply",
        validity_note="3 days (advisory demo)",
        supplier_notes="Simulated DEMO MODE response; supplier must confirm formal quotation in portal.",
        opt_out_requested=False,
        call_summary=(
            f"[DEMO MODE — Not a real phone call] Simulated supplier response for {target_ref}: "
            f"{max(quantity, 8)} units at INR 2500/unit, 2 days delivery."
        ),
        information_source="phone_call_unconfirmed",
    )
    return transcript, extract
