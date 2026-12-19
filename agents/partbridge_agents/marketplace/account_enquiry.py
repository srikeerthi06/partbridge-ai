"""Account registration, profile/location/language updates, and buyer enquiries."""
from __future__ import annotations

import hashlib
import os
import struct
from typing import Any
from urllib.parse import quote

from . import core
from .core import (
    DEFAULT_CITY,
    DEFAULT_STATE,
    MAX_IMAGE_BYTES,
    MIME_TO_EXTENSION,
    SUPPORTED_LANGUAGES,
    MarketplaceError,
    audit_denied,
    audit_entry,
    consume_rate_limit,
    format_business_location,
    get_bucket,
    int_in_range,
    is_int,
    is_number,
    now_ms,
    optional_string,
    require_active_user,
    require_hex_id,
    require_permission,
    required_string,
    tenant_col,
    ts_to_ms,
    validate_email,
    validate_geo_coordinates,
    validate_object,
    validate_request_size,
    with_idempotency,
    write_audit_log,
)


def _submitted_enquiry_response(enquiry_id: str) -> dict[str, Any]:
    return {
        "success": True,
        "enquiryId": enquiry_id,
        "status": "submitted",
        "message": "Your enquiry was submitted successfully.",
    }


def _has_valid_image_content(raw_bytes: bytes, content_type: str) -> bool:
    """Validate uploaded image bytes without external paid services."""
    if not raw_bytes:
        return False
    if content_type == "image/jpeg":
        return raw_bytes.startswith(b"\xff\xd8\xff")
    if content_type == "image/png":
        if not raw_bytes.startswith(b"\x89PNG\r\n\x1a\n") or len(raw_bytes) < 24:
            return False
        w, h = struct.unpack(">II", raw_bytes[16:24])
        return w > 0 and h > 0 and (w * h) <= 25_000_000
    if content_type == "image/webp":
        return len(raw_bytes) >= 12 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP"
    return False


def request_account_registration(
    *,
    caller_uid: str | None,
    caller_email: str | None,
    email_verified: bool,
    data: Any,
) -> dict[str, Any]:
    if not caller_uid:
        raise MarketplaceError("unauthenticated", "Please sign in before registering.")
    email = validate_email(caller_email)
    validate_request_size(data, 10000)
    consume_rate_limit(caller_uid, "registration", "registration_create")
    obj = validate_object(
        data,
        [
            "role",
            "name",
            "companyName",
            "phone",
            "industry",
            "location",
            "shopAddress",
            "city",
            "state",
            "latitude",
            "longitude",
            "productCategories",
            "preferredLanguage",
        ],
    )
    role = obj.get("role")
    if role not in ("buyer", "supplier"):
        raise MarketplaceError("invalid-argument", "Invalid role.")

    raw_lang = obj.get("preferredLanguage")
    preferred_language = "mr-IN" if raw_lang is None else (
        raw_lang if raw_lang in SUPPORTED_LANGUAGES else None
    )
    if not preferred_language:
        raise MarketplaceError("invalid-argument", "Unsupported language.")

    name = required_string(obj.get("name"), "name", 150)
    company_name = required_string(obj.get("companyName"), "companyName", 150)
    phone = required_string(obj.get("phone"), "phone", 30)
    industry = required_string(obj.get("industry"), "industry", 150)
    raw_location = optional_string(obj.get("location"), "location", 200)
    shop_address = optional_string(obj.get("shopAddress"), "shopAddress", 250)
    city = optional_string(obj.get("city"), "city", 80)
    state = optional_string(obj.get("state"), "state", 80)

    has_structured_location = bool(
        shop_address
        or city
        or state
        or obj.get("latitude") is not None
        or obj.get("longitude") is not None
    )
    if role != "supplier" and has_structured_location:
        raise MarketplaceError(
            "invalid-argument",
            "Buyers cannot submit supplier coordinates on registration.",
        )

    latitude, longitude = validate_geo_coordinates(obj.get("latitude"), obj.get("longitude"))
    resolved_city = (city or DEFAULT_CITY) if (role == "supplier" and has_structured_location) else (city or None)
    resolved_state = (state or DEFAULT_STATE) if (role == "supplier" and has_structured_location) else (state or None)

    if role == "supplier" and shop_address:
        location = format_business_location(
            shop_address=shop_address,
            city=resolved_city,
            state=resolved_state,
            fallback=raw_location or "",
        )
    else:
        location = raw_location or format_business_location(
            shop_address=shop_address,
            city=resolved_city,
            state=resolved_state,
        )
    if not location:
        raise MarketplaceError("invalid-argument", "Invalid location.")

    product_categories: list[str] = []
    raw_cats = obj.get("productCategories")
    if role == "supplier":
        if not isinstance(raw_cats, list) or len(raw_cats) > 20:
            raise MarketplaceError("invalid-argument", "Invalid product categories.")
        seen_cats: dict[str, None] = {}
        for item in raw_cats:
            seen_cats.setdefault(required_string(item, "productCategories", 80), None)
        product_categories = list(seen_cats.keys())
    elif raw_cats is not None and (not isinstance(raw_cats, list) or len(raw_cats) != 0):
        raise MarketplaceError("invalid-argument", "Buyers cannot submit supplier product categories.")

    db = core.get_db()
    profile_ref = db.collection("users").document(caller_uid)

    @core.transactional
    def _create_profile(tx):
        snap = profile_ref.get(transaction=tx)
        if snap.exists:
            raise MarketplaceError("already-exists", "An account profile already exists.")
        doc: dict[str, Any] = {
            "uid": caller_uid,
            "role": role,
            "name": name,
            "companyName": company_name,
            "email": email,
            "phone": phone,
            "industry": industry,
            "location": location,
            "productCategories": product_categories,
            "preferredLanguage": preferred_language,
            "status": "active",
            "emailVerified": bool(email_verified),
            "createdAt": core.server_timestamp(),
            "updatedAt": core.server_timestamp(),
        }
        if role == "supplier" and has_structured_location:
            doc["shopAddress"] = shop_address or location
            doc["city"] = resolved_city
            doc["state"] = resolved_state
            doc["latitude"] = latitude
            doc["longitude"] = longitude
        tx.create(profile_ref, doc)

    _create_profile(db.transaction())
    return {
        "success": True,
        "status": "active",
        "message": "Registration successful. Your account is active.",
    }


def get_my_account_profile(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_active_user(caller_uid)
    p = user.profile
    return {
        "success": True,
        "profile": {
            "uid": user.uid,
            "role": user.role,
            "name": p.get("name"),
            "companyName": p.get("companyName"),
            "location": p.get("location") or "",
            "shopAddress": p.get("shopAddress") or None,
            "city": p.get("city") or None,
            "state": p.get("state") or None,
            "latitude": float(p["latitude"]) if is_number(p.get("latitude")) else None,
            "longitude": float(p["longitude"]) if is_number(p.get("longitude")) else None,
            "deliveryAddress": p.get("deliveryAddress") or None,
            "preferredLanguage": p.get("preferredLanguage") or "mr-IN",
            "status": p.get("status"),
        },
    }


def update_my_supplier_location(*, caller_uid: str | None, data: Any) -> dict[str, Any]:
    user = require_permission(caller_uid, "inventory:manage")
    if user.role != "supplier":
        raise MarketplaceError("permission-denied", "Only suppliers can save shop locations.")
    validate_request_size(data or {}, 4000)
    obj = validate_object(data or {}, ["shopAddress", "city", "state", "latitude", "longitude"])
    shop_address = required_string(obj.get("shopAddress"), "shopAddress", 250)
    city = optional_string(obj.get("city"), "city", 80) or DEFAULT_CITY
    state = optional_string(obj.get("state"), "state", 80) or DEFAULT_STATE
    latitude, longitude = validate_geo_coordinates(obj.get("latitude"), obj.get("longitude"))
    formatted_location = format_business_location(shop_address=shop_address, city=city, state=state)
    consume_rate_limit(user.uid, user.role, "profile_update")

    db = core.get_db()
    listings = list(db.collection("marketplace_listings").where("supplierUid", "==", user.uid).stream())
    user_ref = db.collection("users").document(user.uid)
    patch = {
        "shopAddress": shop_address,
        "city": city,
        "state": state,
        "location": formatted_location,
        "latitude": latitude,
        "longitude": longitude,
        "updatedAt": core.server_timestamp(),
    }
    listing_refs = [doc.reference for doc in listings]
    chunk = 400

    @core.transactional
    def _update_first(tx):
        tx.update(user_ref, patch)
        for ref in listing_refs[:chunk]:
            tx.update(ref, patch)

    _update_first(db.transaction())

    for i in range(chunk, len(listing_refs), chunk):
        slice_refs = listing_refs[i : i + chunk]

        @core.transactional
        def _update_chunk(tx, refs=slice_refs):
            for ref in refs:
                tx.update(ref, patch)

        _update_chunk(db.transaction())

    write_audit_log(user, action="supplier.location_updated", resource_type="user_profile", resource_id=user.uid)
    return {
        "success": True,
        "location": {
            "shopAddress": shop_address,
            "city": city,
            "state": state,
            "location": formatted_location,
            "latitude": latitude,
            "longitude": longitude,
        },
    }


def update_my_language_preference(*, caller_uid: str | None, data: Any) -> dict[str, Any]:
    user = require_active_user(caller_uid)
    validate_request_size(data or {}, 500)
    obj = validate_object(data or {}, ["preferredLanguage"])
    lang = obj.get("preferredLanguage")
    if not isinstance(lang, str) or lang not in SUPPORTED_LANGUAGES:
        raise MarketplaceError("invalid-argument", "Unsupported preferredLanguage.")
    consume_rate_limit(user.uid, user.role, "profile_update")
    core.get_db().collection("users").document(user.uid).update({
        "preferredLanguage": lang,
        "updatedAt": core.server_timestamp(),
    })
    write_audit_log(user, action="account.language_updated", resource_type="user_profile", resource_id=user.uid)
    return {"success": True, "preferredLanguage": lang}


def update_my_buyer_address(*, caller_uid: str | None, data: Any) -> dict[str, Any]:
    user = require_permission(caller_uid, "enquiries:create")
    if user.role != "buyer":
        raise MarketplaceError("permission-denied", "Only buyers can save a buyer delivery address.")
    validate_request_size(data or {}, 4000)
    obj = validate_object(
        data or {},
        ["place", "mandal", "district", "state", "pincode", "country", "formattedAddress", "latitude", "longitude"],
    )
    place = optional_string(obj.get("place"), "place", 120) or ""
    mandal = optional_string(obj.get("mandal"), "mandal", 120) or ""
    district = optional_string(obj.get("district"), "district", 120) or ""
    state = optional_string(obj.get("state"), "state", 80) or ""
    pincode = optional_string(obj.get("pincode"), "pincode", 16) or ""
    country = optional_string(obj.get("country"), "country", 80) or ""
    raw_formatted = optional_string(obj.get("formattedAddress"), "formattedAddress", 300) or ""
    latitude, longitude = validate_geo_coordinates(obj.get("latitude"), obj.get("longitude"))
    assembled = ", ".join(p for p in (place, mandal, district, state, pincode, country) if p)
    formatted_address = raw_formatted or assembled
    if not formatted_address:
        raise MarketplaceError(
            "invalid-argument",
            "Enter at least one confirmed address field before saving.",
        )
    consume_rate_limit(user.uid, user.role, "profile_update")
    delivery_address: dict[str, Any] = {
        "place": place,
        "mandal": mandal,
        "district": district,
        "state": state,
        "pincode": pincode,
        "country": country,
        "formattedAddress": formatted_address,
    }
    user_patch: dict[str, Any] = {
        "deliveryAddress": delivery_address,
        "location": formatted_address[:150],
        "updatedAt": core.server_timestamp(),
    }
    if latitude is not None and longitude is not None:
        delivery_address["latitude"] = latitude
        delivery_address["longitude"] = longitude
        user_patch["latitude"] = latitude
        user_patch["longitude"] = longitude
    core.get_db().collection("users").document(user.uid).update(user_patch)
    write_audit_log(user, action="buyer.address_updated", resource_type="user_profile", resource_id=user.uid)
    return {"success": True, "deliveryAddress": delivery_address}


def create_buyer_enquiry_upload_session(*, caller_uid: str | None, data: Any) -> dict[str, Any]:
    user = require_permission(caller_uid, "enquiries:create")
    if user.role != "buyer":
        raise MarketplaceError("permission-denied", "Only buyers can create enquiries.")
    validate_request_size(data, 12000)
    obj = validate_object(
        data,
        ["idempotencyKey", "modelNumber", "partNumber", "brand", "quantity", "description", "contentType", "deliveryAddress"],
    )
    idempotency_key = required_string(obj.get("idempotencyKey"), "idempotencyKey", 128)
    model_number = required_string(obj.get("modelNumber"), "modelNumber", 100).upper()
    part_number = optional_string(obj.get("partNumber"), "partNumber", 80)
    brand = optional_string(obj.get("brand"), "brand", 80)
    quantity = 1 if obj.get("quantity") is None else obj.get("quantity")
    if not is_int(quantity) or quantity < 1 or quantity > 1_000_000:
        raise MarketplaceError("invalid-argument", "Quantity must be between 1 and 1000000.")
    description = required_string(obj.get("description"), "description", 3000)
    content_type = optional_string(obj.get("contentType"), "contentType", 40)
    delivery_address = optional_string(obj.get("deliveryAddress"), "deliveryAddress", 250)

    if content_type is not None and content_type not in MIME_TO_EXTENSION:
        raise MarketplaceError("invalid-argument", "Only JPEG, PNG and WEBP images are accepted.")

    enquiry_id = hashlib.sha256(f"{user.uid}:{idempotency_key}".encode("utf-8")).hexdigest()[:32]
    enquiry_ref = tenant_col(user.uid, "enquiries").document(enquiry_id)
    has_photo = content_type is not None
    upload_file_name = f"photo.{MIME_TO_EXTENSION[content_type]}" if has_photo else None
    upload_path = f"tenants/{user.uid}/enquiry_uploads/{enquiry_id}/{upload_file_name}" if has_photo else None

    existing = enquiry_ref.get()
    if existing.exists:
        saved = existing.to_dict() or {}
        if (
            saved.get("buyerUid") != user.uid
            or saved.get("modelNumber") != model_number
            or (saved.get("partNumber") or None) != part_number
            or (saved.get("brand") or None) != brand
            or (saved.get("quantity") or 1) != quantity
            or saved.get("description") != description
            or (saved.get("contentType") or None) != content_type
            or (saved.get("deliveryAddress") or None) != delivery_address
        ):
            raise MarketplaceError("already-exists", "This request key belongs to a different enquiry.")
        if saved.get("status") == "submitted":
            return _submitted_enquiry_response(enquiry_id)
        if has_photo and saved.get("status") == "awaiting_upload":
            return {
                "success": True,
                "enquiryId": enquiry_id,
                "status": "awaiting_upload",
                "uploadPath": upload_path,
                "contentType": content_type,
            }
        raise MarketplaceError("failed-precondition", "This enquiry session cannot be reused.")

    payload = {
        "modelNumber": model_number,
        "partNumber": part_number,
        "brand": brand,
        "quantity": quantity,
        "description": description,
        "contentType": content_type,
        **({"deliveryAddress": delivery_address} if delivery_address else {}),
    }

    def _run():
        consume_rate_limit(user.uid, user.role, "enquiry_create")
        db = core.get_db()
        if not has_photo:
            @core.transactional
            def _create_text_enquiry(tx):
                latest = enquiry_ref.get(transaction=tx)
                if latest.exists:
                    raise MarketplaceError("already-exists", "This enquiry already exists.")
                doc_data = {
                    "enquiryId": enquiry_id,
                    "tenantId": user.tenant_id,
                    "buyerUid": user.uid,
                    "status": "submitted",
                    "modelNumber": model_number,
                    "partNumber": part_number,
                    "brand": brand,
                    "quantity": quantity,
                    "description": description,
                    **({"deliveryAddress": delivery_address} if delivery_address else {}),
                    "createdAt": core.server_timestamp(),
                    "submittedAt": core.server_timestamp(),
                    "updatedAt": core.server_timestamp(),
                }
                tx.create(enquiry_ref, doc_data)
                a_ref, a_data = audit_entry(
                    user.uid,
                    actor_uid=user.uid,
                    actor_role=user.role,
                    action="enquiry.created",
                    resource_type="enquiry",
                    resource_id=enquiry_id,
                )
                tx.create(a_ref, a_data)

            _create_text_enquiry(db.transaction())
            return _submitted_enquiry_response(enquiry_id)

        from datetime import datetime, timezone, timedelta

        enquiry_ref.set({
            "enquiryId": enquiry_id,
            "tenantId": user.tenant_id,
            "buyerUid": user.uid,
            "status": "awaiting_upload",
            "modelNumber": model_number,
            "partNumber": part_number,
            "brand": brand,
            "quantity": quantity,
            "description": description,
            **({"deliveryAddress": delivery_address} if delivery_address else {}),
            "contentType": content_type,
            "uploadFileName": upload_file_name,
            "uploadPath": upload_path,
            "createdAt": core.server_timestamp(),
            "expiresAt": datetime.now(timezone.utc) + timedelta(minutes=30),
        })
        return {
            "success": True,
            "enquiryId": enquiry_id,
            "status": "awaiting_upload",
            "uploadPath": upload_path,
            "contentType": content_type,
        }

    return with_idempotency(user, "enquiry_create", idempotency_key, payload, _run)


def finalize_buyer_enquiry(*, caller_uid: str | None, data: Any) -> dict[str, Any]:
    user = require_permission(caller_uid, "enquiries:create")
    if user.role != "buyer":
        raise MarketplaceError("permission-denied", "Only buyers can submit enquiries.")
    validate_request_size(data, 4000)
    obj = validate_object(data, ["idempotencyKey", "enquiryId"])
    idempotency_key = required_string(obj.get("idempotencyKey"), "idempotencyKey", 128)
    enquiry_id = require_hex_id(required_string(obj.get("enquiryId"), "enquiryId", 64), "enquiryId")

    enquiry_ref = tenant_col(user.uid, "enquiries").document(enquiry_id)
    current_snap = enquiry_ref.get()
    if not current_snap.exists or (current_snap.to_dict() or {}).get("buyerUid") != user.uid:
        raise MarketplaceError("not-found", "Enquiry upload session was not found.")
    current = current_snap.to_dict() or {}
    if current.get("status") == "submitted":
        return _submitted_enquiry_response(enquiry_id)
    if current.get("status") != "awaiting_upload":
        raise MarketplaceError("failed-precondition", "This enquiry is not awaiting an upload.")
    exp_ms = ts_to_ms(current.get("expiresAt"))
    if exp_ms is not None and exp_ms <= now_ms():
        raise MarketplaceError("deadline-exceeded", "Upload session expired. Please start a new enquiry.")

    def _run():
        consume_rate_limit(user.uid, user.role, "enquiry_create")
        upload_path = current.get("uploadPath") or ""
        blob = get_bucket().blob(upload_path)
        try:
            blob.reload()
        except Exception as exc:
            raise MarketplaceError("failed-precondition", "Upload the enquiry photo before submitting.") from exc
        size = int(blob.size or 0)
        if size <= 0 or size > MAX_IMAGE_BYTES:
            raise MarketplaceError("invalid-argument", "Image must be between 1 byte and 10 MB.")
        if blob.content_type != current.get("contentType"):
            raise MarketplaceError("invalid-argument", "Uploaded image type does not match the session.")
        meta = blob.metadata or {}
        if meta.get("ownerUid") != user.uid or meta.get("enquiryId") != enquiry_id:
            raise MarketplaceError("permission-denied", "Uploaded image ownership metadata is invalid.")
        raw_bytes = blob.download_as_bytes()
        if len(raw_bytes) != size or not _has_valid_image_content(raw_bytes, str(current.get("contentType"))):
            raise MarketplaceError("invalid-argument", "The uploaded file is not a valid supported image.")

        db = core.get_db()

        @core.transactional
        def _finalize_tx(tx):
            latest = enquiry_ref.get(transaction=tx)
            if not latest.exists or (latest.to_dict() or {}).get("buyerUid") != user.uid:
                raise MarketplaceError("not-found", "Enquiry not found.")
            latest_data = latest.to_dict() or {}
            if latest_data.get("status") == "submitted":
                return
            if latest_data.get("status") != "awaiting_upload":
                raise MarketplaceError("failed-precondition", "Enquiry is not awaiting upload.")
            tx.update(enquiry_ref, {
                "status": "submitted",
                "photo": {
                    "storagePath": upload_path,
                    "contentType": current.get("contentType"),
                    "sizeBytes": size,
                    "verified": True,
                },
                "submittedAt": core.server_timestamp(),
                "updatedAt": core.server_timestamp(),
            })
            a_ref, a_data = audit_entry(
                user.uid,
                actor_uid=user.uid,
                actor_role=user.role,
                action="enquiry.created",
                resource_type="enquiry",
                resource_id=enquiry_id,
            )
            tx.create(a_ref, a_data)

        _finalize_tx(db.transaction())
        return _submitted_enquiry_response(enquiry_id)

    return with_idempotency(
        user,
        "enquiry_create",
        idempotency_key,
        {"operation": "finalize", "enquiryId": enquiry_id},
        _run,
    )


def get_buyer_enquiry_image_url(*, caller_uid: str | None, data: Any) -> dict[str, Any]:
    user = require_permission(caller_uid, "enquiries:read")
    if user.role != "buyer":
        audit_denied(user, "enquiry_image", None)
        raise MarketplaceError("permission-denied", "Only buyers can analyze their enquiry images.")
    validate_request_size(data, 1000)
    obj = validate_object(data, ["enquiryId"])
    enquiry_id = require_hex_id(required_string(obj.get("enquiryId"), "enquiryId", 32), "enquiryId")
    consume_rate_limit(user.uid, user.role, "enquiry_image_read")

    snap = tenant_col(user.uid, "enquiries").document(enquiry_id).get()
    if not snap.exists or (snap.to_dict() or {}).get("buyerUid") != user.uid:
        audit_denied(user, "enquiry_image", enquiry_id)
        raise MarketplaceError("not-found", "Enquiry image was not found.")
    record = snap.to_dict() or {}
    photo = record.get("photo")
    expected_prefix = f"tenants/{user.uid}/enquiry_uploads/{enquiry_id}/"
    if (
        record.get("status") != "submitted"
        or not isinstance(photo, dict)
        or photo.get("verified") is not True
        or not isinstance(photo.get("storagePath"), str)
        or not photo["storagePath"].startswith(expected_prefix)
        or photo.get("contentType") not in ("image/jpeg", "image/png", "image/webp")
        or not is_int(photo.get("sizeBytes"))
        or photo["sizeBytes"] < 1
        or photo["sizeBytes"] > MAX_IMAGE_BYTES
    ):
        raise MarketplaceError("failed-precondition", "This enquiry has no verified image to analyze.")

    try:
        blob = get_bucket().blob(photo["storagePath"])
        storage_emulator = os.getenv("FIREBASE_STORAGE_EMULATOR_HOST", "").strip()
        if storage_emulator:
            blob.reload()
            meta = blob.metadata or {}
            raw_tokens = meta.get("firebaseStorageDownloadTokens", "")
            dl_token = raw_tokens.split(",")[0].strip() if isinstance(raw_tokens, str) else ""
            host = storage_emulator.replace("http://", "").replace("https://", "").rstrip("/")
            encoded_path = quote(photo["storagePath"], safe="")
            download_url = (
                f"http://{host}/v0/b/{blob.bucket.name}/o/{encoded_path}?alt=media&token={quote(dl_token)}"
                if dl_token
                else f"http://{host}/v0/b/{blob.bucket.name}/o/{encoded_path}?alt=media"
            )
        else:
            from datetime import timedelta
            download_url = blob.generate_signed_url(version="v4", expiration=timedelta(minutes=5), method="GET")
    except Exception as exc:
        raise MarketplaceError("unavailable", "Image analysis is temporarily unavailable.") from exc

    return {
        "success": True,
        "downloadUrl": download_url,
        "contentType": photo["contentType"],
        "sizeBytes": photo["sizeBytes"],
        "expiresInSeconds": 300,
    }


def list_my_enquiries(*, caller_uid: str | None, data: Any = None) -> dict[str, Any]:
    user = require_permission(caller_uid, "enquiries:read")
    if user.role != "buyer":
        raise MarketplaceError("permission-denied", "Only buyers can list their enquiries.")
    obj = data or {}
    validate_request_size(obj, 1000)
    validate_object(obj, ["limit"])
    limit = 25 if obj.get("limit") is None else int_in_range(obj.get("limit"), "limit", 1, 50)
    consume_rate_limit(user.uid, user.role, "record_list")

    snaps = list(tenant_col(user.uid, "enquiries").limit(100).stream())
    records = []
    for doc in snaps:
        d = doc.to_dict() or {}
        photo = d.get("photo")
        records.append({
            "id": doc.id,
            "enquiryId": d.get("enquiryId") or doc.id,
            "modelNumber": d.get("modelNumber") or "",
            "partNumber": d.get("partNumber") or None,
            "brand": d.get("brand") or None,
            "quantity": d.get("quantity") or 1,
            "description": d.get("description") or "",
            "deliveryAddress": d.get("deliveryAddress") or None,
            "status": d.get("status") or "submitted",
            "createdAt": ts_to_ms(d.get("createdAt")),
            "submittedAt": ts_to_ms(d.get("submittedAt")),
            "photo": (
                {
                    "contentType": photo.get("contentType"),
                    "sizeBytes": photo.get("sizeBytes"),
                    "verified": photo.get("verified") is True,
                }
                if isinstance(photo, dict)
                else None
            ),
        })
    records.sort(key=lambda r: r.get("createdAt") or 0, reverse=True)
    return {"success": True, "records": records[:limit]}
