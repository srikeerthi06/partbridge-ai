"""Firebase-Admin-backed marketplace REST adapter & in-process RPC dispatcher (Option A Spark+Render parity)."""
from __future__ import annotations

import os
from typing import Any, Callable

from .account_enquiry import (
    create_buyer_enquiry_upload_session,
    finalize_buyer_enquiry,
    get_buyer_enquiry_image_url,
    get_my_account_profile,
    list_my_enquiries,
    request_account_registration,
    update_my_buyer_address,
    update_my_language_preference,
    update_my_supplier_location,
)
from .calls import (
    acquire_distributed_call_lease,
    authorize_buyer_call_batch,
    authorize_order_supplier_calls,
    cancel_pending_calls,
    discover_suppliers_for_calling,
    get_authorized_call_dispatch_targets,
    get_buyer_calling_workspace_context,
    get_internal_call_context,
    get_supplier_call_consent,
    list_buyer_call_batches,
    list_buyer_voice_quotations,
    list_order_calls,
    list_supplier_calls,
    prepare_buyer_call_batch,
    record_call_outcome,
    record_internal_call_update,
    release_distributed_call_lease,
    retry_order_supplier_call,
    update_supplier_call_consent,
)
from .commerce import (
    list_supplier_inventory,
    list_tenant_records,
    place_order,
    request_quotations,
    respond_to_order,
    respond_to_quotation,
    search_catalogue,
    search_my_inventory,
    upsert_inventory_item,
)
from .conversations import (
    append_conversation_event,
    create_conversation_session,
    delete_conversation_session,
    get_conversation_session,
    list_conversation_sessions,
)
from .core import MarketplaceError
from .procurement import (
    approve_order_quotation,
    cancel_buyer_order_request,
    contact_order_suppliers,
    create_buyer_order_request,
    refresh_order_discovery,
    respond_to_supplier_order_request,
    submit_quotation_for_supplier_order,
    update_my_presence,
)

USER_RPCS: dict[str, Callable[..., dict[str, Any]]] = {
    "getMyAccountProfile": get_my_account_profile,
    "updateMySupplierLocation": update_my_supplier_location,
    "updateMyLanguagePreference": update_my_language_preference,
    "updateMyBuyerAddress": update_my_buyer_address,
    "updateMyPresence": update_my_presence,
    "createBuyerEnquiryUploadSession": create_buyer_enquiry_upload_session,
    "finalizeBuyerEnquiry": finalize_buyer_enquiry,
    "getBuyerEnquiryImageUrl": get_buyer_enquiry_image_url,
    "listMyEnquiries": list_my_enquiries,
    "upsertInventoryItem": upsert_inventory_item,
    "searchCatalogue": search_catalogue,
    "listSupplierInventory": list_supplier_inventory,
    "searchMyInventory": search_my_inventory,
    "requestQuotations": request_quotations,
    "respondToQuotation": respond_to_quotation,
    "placeOrder": place_order,
    "respondToOrder": respond_to_order,
    "listTenantRecords": list_tenant_records,
    "createBuyerOrderRequest": create_buyer_order_request,
    "refreshOrderDiscovery": refresh_order_discovery,
    "contactOrderSuppliers": contact_order_suppliers,
    "respondToSupplierOrderRequest": respond_to_supplier_order_request,
    "submitQuotationForSupplierOrder": submit_quotation_for_supplier_order,
    "approveOrderQuotation": approve_order_quotation,
    "cancelBuyerOrderRequest": cancel_buyer_order_request,
    "createConversationSession": create_conversation_session,
    "getConversationSession": get_conversation_session,
    "listConversationSessions": list_conversation_sessions,
    "appendConversationEvent": append_conversation_event,
    "deleteConversationSession": delete_conversation_session,
    "getSupplierCallConsent": get_supplier_call_consent,
    "updateSupplierCallConsent": update_supplier_call_consent,
    "prepareBuyerCallBatch": prepare_buyer_call_batch,
    "authorizeBuyerCallBatch": authorize_buyer_call_batch,
    "cancelPendingCalls": cancel_pending_calls,
    "listBuyerCallBatches": list_buyer_call_batches,
    "listSupplierCalls": list_supplier_calls,
    "authorizeOrderSupplierCalls": authorize_order_supplier_calls,
    "retryOrderSupplierCall": retry_order_supplier_call,
    "listOrderCalls": list_order_calls,
    "getBuyerCallingWorkspaceContext": get_buyer_calling_workspace_context,
    "discoverSuppliersForCalling": discover_suppliers_for_calling,
    "listBuyerVoiceQuotations": list_buyer_voice_quotations,
}

INTERNAL_USER_RPCS: dict[str, Callable[..., dict[str, Any]]] = {
    "getAuthorizedCallDispatchTargets": get_authorized_call_dispatch_targets,
    "recordCallOutcome": record_call_outcome,
}

INTERNAL_ONLY_RPCS: dict[str, Callable[..., dict[str, Any]]] = {
    "recordInternalCallUpdate": record_internal_call_update,
    "getInternalCallContext": get_internal_call_context,
    "acquireDistributedCallLease": acquire_distributed_call_lease,
    "releaseDistributedCallLease": release_distributed_call_lease,
}


def should_use_python_marketplace_backend() -> bool:
    """Select in-process Firebase-Admin backend cleanly for Render+Spark Option (A)."""
    mode = os.getenv("PARTBRIDGE_MARKETPLACE_BACKEND", "").strip().lower()
    if mode == "python":
        return True
    if mode == "functions":
        return False
    emulator = os.getenv("FIREBASE_FUNCTIONS_EMULATOR", "").strip()
    allow_remote = os.getenv("USE_CLOUD_FUNCTIONS", "").strip() == "1"
    in_pytest = bool(os.getenv("PYTEST_CURRENT_TEST"))
    return not emulator and not allow_remote and not in_pytest


def execute_rpc(
    function_name: str,
    data: Any = None,
    *,
    caller_uid: str | None = None,
    caller_email: str | None = None,
    email_verified: bool = False,
    internal_authorized: bool = False,
) -> dict[str, Any]:
    """Dispatch an allowlisted marketplace or telephony RPC safely."""
    payload = data if data is not None else {}
    if function_name == "requestAccountRegistration":
        return request_account_registration(
            caller_uid=caller_uid,
            caller_email=caller_email,
            email_verified=email_verified,
            data=payload,
        )
    if function_name in USER_RPCS:
        return USER_RPCS[function_name](caller_uid=caller_uid, data=payload)
    if function_name in INTERNAL_USER_RPCS:
        if not internal_authorized:
            raise MarketplaceError(
                "permission-denied",
                "Direct client access to telephony dispatch data is not permitted.",
            )
        return INTERNAL_USER_RPCS[function_name](caller_uid=caller_uid, data=payload)
    if function_name in INTERNAL_ONLY_RPCS:
        if not internal_authorized:
            raise MarketplaceError(
                "permission-denied",
                "Direct client access to internal telephony operations is not permitted.",
            )
        return INTERNAL_ONLY_RPCS[function_name](data=payload)
    raise MarketplaceError("not-found", "Unknown marketplace operation.")


__all__ = [
    "INTERNAL_ONLY_RPCS",
    "INTERNAL_USER_RPCS",
    "MarketplaceError",
    "USER_RPCS",
    "execute_rpc",
    "should_use_python_marketplace_backend",
]
