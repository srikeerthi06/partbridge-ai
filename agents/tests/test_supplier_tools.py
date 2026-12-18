"""Focused tests for ADK supplier private inventory and record tools."""
from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

AGENTS_DIR = Path(__file__).resolve().parents[1]
if str(AGENTS_DIR) not in sys.path:
    sys.path.insert(0, str(AGENTS_DIR))

from partbridge_agents import tools  # noqa: E402


@pytest.fixture
def token_ctx():
    handle = tools.set_request_token("supplier-secret-id-token")
    try:
        yield
    finally:
        tools.reset_request_token(handle)


def test_search_own_inventory_forwards_part_model_and_keywords(monkeypatch, token_ctx):
    monkeypatch.setenv("FIREBASE_PROJECT_ID", "partbridge-ai")
    monkeypatch.setenv("FIREBASE_FUNCTIONS_EMULATOR", "http://127.0.0.1:5001")
    captured = {}

    def fake_post(url, json=None, headers=None, timeout=None):
        captured["url"] = url
        captured["json"] = json
        captured["headers"] = headers
        return SimpleNamespace(
            status_code=200,
            json=lambda: {
                "result": {
                    "success": True,
                    "informationSource": "supplier_private_inventory",
                    "records": [
                        {
                            "itemId": "item1",
                            "partNumber": "7008C-2RZ-HQ1",
                            "exactQuantity": 18,
                            "unitPrice": 4850,
                        }
                    ],
                }
            },
        )

    monkeypatch.setattr(tools.requests, "post", fake_post)
    result = tools.search_own_inventory(
        part_number=" 7008C-2RZ-HQ1 ",
        machine_model="HAAS-VF2",
        keywords="bearing",
    )
    assert result["success"] is True
    assert result["records"][0]["exactQuantity"] == 18
    assert captured["url"] == "http://127.0.0.1:5001/partbridge-ai/asia-south1/searchMyInventory"
    assert captured["json"] == {
        "data": {
            "partNumber": "7008C-2RZ-HQ1",
            "machineModel": "HAAS-VF2",
            "keywords": "bearing",
        }
    }
    assert captured["headers"]["Authorization"] == "Bearer supplier-secret-id-token"


def test_list_own_inventory_filters_active_and_low_stock(monkeypatch, token_ctx):
    monkeypatch.setattr(
        tools.requests,
        "post",
        lambda *a, **k: SimpleNamespace(
            status_code=200,
            json=lambda: {
                "result": {
                    "success": True,
                    "records": [
                        {"id": "1", "partNumber": "HIGH", "quantity": 25, "status": "active"},
                        {"id": "2", "partNumber": "LOW", "quantity": 3, "status": "active"},
                        {"id": "3", "partNumber": "ARCH", "quantity": 1, "status": "archived"},
                    ],
                }
            },
        ),
    )
    all_active = tools.list_own_inventory(low_stock_only=False)
    assert [r["partNumber"] for r in all_active["records"]] == ["HIGH", "LOW"]

    low_only = tools.list_own_inventory(low_stock_only=True)
    assert [r["partNumber"] for r in low_only["records"]] == ["LOW"]


def test_search_own_inventory_empty_falls_back_to_list_own_inventory(monkeypatch, token_ctx):
    called_urls = []

    def fake_post(url, json=None, headers=None, timeout=None):
        called_urls.append(url)
        return SimpleNamespace(
            status_code=200,
            json=lambda: {"result": {"success": True, "records": []}},
        )

    monkeypatch.setattr(tools.requests, "post", fake_post)
    result = tools.search_own_inventory()
    assert result["success"] is True
    assert called_urls and called_urls[0].endswith("/listSupplierInventory")


def test_supplier_tools_reject_missing_token(monkeypatch):
    called = []
    monkeypatch.setattr(tools.requests, "post", lambda *a, **k: called.append(True))
    assert tools.list_own_inventory()["success"] is False
    assert tools.search_own_inventory(part_number="7008C")["success"] is False
    assert tools.prepare_quotation_draft("a" * 32)["success"] is False
    assert called == []


def test_prepare_quotation_draft_builds_advisory_draft_without_submitting(monkeypatch, token_ctx):
    called_actions = []

    def fake_post(url, json=None, headers=None, timeout=None):
        action = url.rsplit("/", 1)[-1]
        called_actions.append(action)
        if action == "listTenantRecords":
            return SimpleNamespace(
                status_code=200,
                json=lambda: {
                    "result": {
                        "success": True,
                        "records": [
                            {
                                "quoteId": "a" * 32,
                                "itemId": "item1",
                                "partNumber": "7008C",
                                "productName": "Spindle Bearing",
                                "requestedQuantity": 10,
                                "buyerCompanyName": "Buyer CNC",
                                "status": "requested",
                            }
                        ],
                    }
                },
            )
        return SimpleNamespace(
            status_code=200,
            json=lambda: {
                "result": {
                    "success": True,
                    "records": [
                        {
                            "id": "item1",
                            "itemId": "item1",
                            "partNumber": "7008C",
                            "productName": "Spindle Bearing",
                            "quantity": 6,
                            "unitPrice": 4500,
                            "currency": "INR",
                            "leadTimeDays": 2,
                            "status": "active",
                        }
                    ],
                }
            },
        )

    monkeypatch.setattr(tools.requests, "post", fake_post)
    draft = tools.prepare_quotation_draft("a" * 32)
    assert draft["success"] is True
    assert draft["requiresExplicitSubmission"] is True
    assert draft["stockSufficient"] is False
    assert draft["availableForQuote"] == 6
    assert draft["suggestedOfferedQuantity"] == 6
    assert draft["suggestedUnitPrice"] == 4500
    assert "respondToQuotation" not in called_actions

    refused = tools.respond_to_supplier_quotation("a" * 32, "quote")
    assert refused["success"] is False
