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


class CallQuoteExtract(BaseModel):
    requested_part_number: str = "unknown"
    compatible_models: str = "unknown"
    availability: Literal["in_stock", "limited", "out_of_stock", "unknown"] = "unknown"
    available_quantity: Optional[int] = Field(default=None, ge=0, le=1000000)
    part_grade: Literal["oem", "aftermarket", "genuine", "refurbished", "unknown"] = "unknown"
    condition: Literal["new", "used", "refurbished", "unknown"] = "unknown"
    unit_price: Optional[float] = Field(default=None, gt=0, le=1e9)
    currency: str = "INR"
    delivery_time_days: Optional[int] = Field(default=None, ge=0, le=365)
    delivery_charges: Optional[float] = Field(default=None, ge=0, le=1e9)
    total_estimated_price: Optional[float] = Field(default=None, gt=0, le=1e11)
    tax_info: str = "unknown"
    warranty: str = "unknown"
    return_policy: str = "unknown"
    delivery_estimate: str = "unknown"
    supplier_decision: Literal["willing_to_supply", "rejected", "unknown"] = "unknown"
    validity_note: str = ""
    supplier_notes: str = ""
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

    def opening_prompt(self, *, part_name: str, part_number: str, brand: str, quantity: int, language: str = "mr-IN") -> str:
        item_label = f"{brand} {part_name} ({part_number})".strip()
        if language == "mr-IN":
            return (
                "नमस्कार, मी PARTBRIDGE AI असिस्टंट बोलत आहे. एका इंडस्ट्रियल खरेदीदारातर्फे "
                f"{item_label} (नग {quantity}) च्या उपलब्धतेबद्दल चौकशी करण्यासाठी कॉल करत आहे. "
                "आत्ता बोलण्यासाठी आपल्याकडे योग्य वेळ आहे का?"
            )
        if language == "te-IN":
            return (
                "నమస్కారం, నేను PARTBRIDGE AI అసిస్టెంట్‌ని. ఒక ఇండస్ట్రియల్ బయ్యర్ తరపున "
                f"{item_label} (పరిమాణం {quantity}) లభ్యత గురించి మాట్లాడటానికి కాల్ చేస్తున్నాను. "
                "ఇప్పుడు మాట్లాడటానికి మీకు అనుకూలంగా ఉందా?"
            )
        if language == "hi-IN":
            return (
                "नमस्ते, मैं PARTBRIDGE AI असिस्टेंट बोल रहा हूँ। एक इंडस्ट्रियल खरीदार की ओर से "
                f"{item_label} (मात्रा {quantity}) की उपलब्धता जानने के लिए कॉल कर रहा हूँ। "
                "क्या अभी बात करने का सही समय है?"
            )
        return (
            "Hello, this is the PARTBRIDGE AI assistant calling on behalf of an industrial buyer "
            f"looking for {item_label}, quantity {quantity}. Is this a suitable time to discuss availability?"
        )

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
    ) -> dict[str, Any]:
        """Generate the next conversational agent line or structured extraction when Gemini is configured."""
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

        llm_mode = get_llm_provider_mode()
        transcript_text = "\n".join(f"{t['speaker']}: {t['text']}" for t in conversation_turns)
        prompt = (
            f"{SUPPLIER_CALL_INSTRUCTIONS}\n"
            f"Target language: {language}\n"
            f"Requested part: {brand} {part_name}, part number {part_number}, machine {machine_model}, qty {quantity}.\n"
            f"Call transcript so far:\n{transcript_text}\n"
            "Return JSON with keys: reply (string), should_end (bool), opt_out_requested (bool)."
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
                            "reply": parsed["reply"].strip(),
                            "should_end": bool(parsed.get("should_end", False)),
                            "opt_out_requested": bool(parsed.get("opt_out_requested", False)),
                        }
            except Exception:
                pass
            return self._deterministic_turn(
                part_name=part_name,
                part_number=part_number,
                brand=brand,
                quantity=quantity,
                language=language,
                turns=conversation_turns,
            )

        api_key = os.getenv("GOOGLE_API_KEY", "").strip()
        settings = get_settings()
        if not api_key and not settings.use_vertexai:
            return self._deterministic_turn(
                part_name=part_name,
                part_number=part_number,
                brand=brand,
                quantity=quantity,
                language=language,
                turns=conversation_turns,
            )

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
                    "reply": parsed["reply"].strip(),
                    "should_end": bool(parsed.get("should_end", False)),
                    "opt_out_requested": bool(parsed.get("opt_out_requested", False)),
                }
        except Exception:
            pass
        return self._deterministic_turn(
            part_name=part_name,
            part_number=part_number,
            brand=brand,
            quantity=quantity,
            language=language,
            turns=conversation_turns,
        )

    def _deterministic_turn(
        self,
        *,
        part_name: str,
        part_number: str,
        brand: str,
        quantity: int,
        language: str,
        turns: list[dict[str, str]],
    ) -> dict[str, Any]:
        sup_turns = len([t for t in turns if t.get("speaker") == "supplier"])
        if language == "mr-IN":
            if sup_turns == 1:
                return {"reply": f"धन्यवाद. आम्हाला {brand} {part_name} ({part_number}), {quantity} नग हवे आहेत. हे स्टॉकमध्ये उपलब्ध आहे का आणि आवश्यक {quantity} नग मिळतील का?", "should_end": False, "opt_out_requested": False}
            if sup_turns == 2:
                return {"reply": "कृपया प्रति नग दर (INR मध्ये), अपेक्षित डिलिव्हरी कालावधी, कोणता सुसंगत पर्यायी भाग (compatible alternative) उपलब्ध आहे का, आणि आपण PARTBRIDGE वर अधिकृत कोटेशन पाठवू शकता का?", "should_end": False, "opt_out_requested": False}
            return {"reply": "माहिती दिल्याबद्दल धन्यवाद. मी हे तपशील खरेदीदाराला कळवेन; अधिकृत कोटेशन PARTBRIDGE पोर्टलवर सबमिट करता येईल. धन्यवाद.", "should_end": True, "opt_out_requested": False}
        if language == "te-IN":
            if sup_turns == 1:
                return {"reply": f"ధన్యవాదాలు. {brand} {part_number} ({quantity} యూనిట్లు) మీ వద్ద స్టాక్‌లో ఉందా? కావాల్సిన {quantity} పీసులు అందుబాటులో ఉన్నాయా?", "should_end": False, "opt_out_requested": False}
            if sup_turns == 2:
                return {"reply": "దయచేసి యూనిట్ ధర (INR), అంచనా డెలివరీ సమయం, ఏవైనా అనుకూలమైన ప్రత్యామ్నాయ పార్టులు (compatible alternatives) ఉన్నాయా, మరియు PARTBRIDGE లో అధికారిక కొటేషన్ ఇవ్వగలరా చెప్పండి.", "should_end": False, "opt_out_requested": False}
            return {"reply": "ధన్యవాదాలు. ఈ వివరాలను నేను బయ్యర్‌కు తెలియజేస్తాను. దయచేసి అధికారిక కోట్‌ను PARTBRIDGE పోర్టల్‌లో కన్ఫర్మ్ చేయండి.", "should_end": True, "opt_out_requested": False}
        if language == "hi-IN":
            if sup_turns == 1:
                return {"reply": f"धन्यवाद। हमें {brand} {part_name} ({part_number}), मात्रा {quantity} चाहिए। क्या आपके पास यह पार्ट है और क्या {quantity} यूनिट उपलब्ध हैं?", "should_end": False, "opt_out_requested": False}
            if sup_turns == 2:
                return {"reply": "कृपया प्रति यूनिट कीमत (INR में), डिलीवरी समय, कोई संगत विकल्प (compatible alternative) उपलब्ध है या नहीं, और क्या आप PARTBRIDGE पर औपचारिक कोटेशन दे सकते हैं बताएं।", "should_end": False, "opt_out_requested": False}
            return {"reply": "जानकारी के लिए धन्यवाद। मैं ये विवरण खरीदार को बता दूंगा; आधिकारिक कोटेशन PARTBRIDGE पोर्टल में सबमिट किया जा सकता है।", "should_end": True, "opt_out_requested": False}
        if sup_turns == 1:
            return {"reply": f"Thank you. Do you have {brand} {part_name} ({part_number}) in stock, and is the required quantity of {quantity} units available?", "should_end": False, "opt_out_requested": False}
        if sup_turns == 2:
            return {"reply": "What is your unit price in INR and expected delivery time? Also, are there any compatible alternatives, and can you provide a formal quotation on PARTBRIDGE?", "should_end": False, "opt_out_requested": False}
        return {"reply": "Thank you for confirming those details. I will pass them to the buyer; formal quotes can be issued in PARTBRIDGE. Have a good day.", "should_end": True, "opt_out_requested": False}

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
) -> tuple[str, CallQuoteExtract]:
    """Local DEMO MODE dialogue generator (no PSTN audio, labeled clearly in output)."""
    turns: list[dict[str, str]] = []
    open_line = agent.opening_prompt(
        part_name=part_name, part_number=part_number, brand=brand, quantity=quantity, language=language,
    )
    turns.append({"speaker": "ai", "text": open_line})
    ack_map = {
        "mr-IN": "हो, बोला.",
        "te-IN": "అవును, చెప్పండి.",
        "hi-IN": "हाँ, बताइए।",
    }
    turns.append({
        "speaker": "supplier",
        "text": ack_map.get(language, "Yes, tell me."),
    })
    q1 = await asyncio.to_thread(
        agent.generate_next_turn,
        part_name=part_name, part_number=part_number, brand=brand,
        machine_model=machine_model, quantity=quantity, language=language, conversation_turns=turns,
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
        "text": stock_map.get(language, f"Yes, I have {qty} units available in stock."),
    })
    q2 = await asyncio.to_thread(
        agent.generate_next_turn,
        part_name=part_name, part_number=part_number, brand=brand,
        machine_model=machine_model, quantity=quantity, language=language, conversation_turns=turns,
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
        part_name=part_name, part_number=part_number, brand=brand,
        machine_model=machine_model, quantity=quantity, language=language, conversation_turns=turns,
    )
    turns.append({"speaker": "ai", "text": q3["reply"]})

    transcript = "\n".join(f"{'AI' if t['speaker'] == 'ai' else 'Supplier (DEMO)'}: {t['text']}" for t in turns)
    extract = CallQuoteExtract(
        requested_part_number=part_number or "unknown",
        compatible_models=machine_model or "unknown",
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
            f"[DEMO MODE — Not a real phone call] Simulated supplier response for {part_number}: "
            f"{max(quantity, 8)} units at INR 2500/unit, 2 days delivery."
        ),
        information_source="phone_call_unconfirmed",
    )
    return transcript, extract
