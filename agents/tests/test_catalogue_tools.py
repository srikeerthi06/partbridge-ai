"""Focused tests for ADK buyer catalogue tools and backend error mapping."""
from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
import requests

AGENTS_DIR = Path(__file__).resolve().parents[1]
if str(AGENTS_DIR) not in sys.path:
    sys.path.insert(0, str(AGENTS_DIR))

from partbridge_agents import tools  # noqa: E402


@pytest.fixture
def token_ctx():
    handle = tools.set_request_token("buyer-secret-id-token")
    try:
        yield
    finally:
        tools.reset_request_token(handle)


def test_search_catalogue_success_uses_emulator_and_token(monkeypatch, token_ctx):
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
                    "informationSource": "catalogue",
                    "results": [
                        {
                            "listingId": "abc123",
                            "companyName": "Precision Spares",
                            "productName": "Spindle Bearing",
                            "partNumber": "7008C-2RZ-HQ1",
                            "availability": "in_stock",
                        }
                    ],
                }
            },
        )

    monkeypatch.setattr(tools.requests, "post", fake_post)
    result = tools.search_catalogue(part_number=" 7008C-2RZ-HQ1 ", machine_model="HAAS-VF2")
    assert result["success"] is True
    assert result["informationSource"] == "catalogue"
    assert len(result["results"]) == 1
    assert captured["url"] == "http://127.0.0.1:5001/partbridge-ai/asia-south1/searchCatalogue"
    assert captured["json"] == {"data": {"partNumber": "7008C-2RZ-HQ1", "machineModel": "HAAS-VF2"}}
    assert captured["headers"]["Authorization"] == "Bearer buyer-secret-id-token"


def test_search_catalogue_no_matches_returns_empty_results(monkeypatch, token_ctx):
    monkeypatch.setattr(
        tools.requests,
        "post",
        lambda *a, **k: SimpleNamespace(
            status_code=200,
            json=lambda: {"result": {"success": True, "informationSource": "catalogue", "results": []}},
        ),
    )
    result = tools.search_catalogue(part_number="NONEXISTENT-999")
    assert result == {"success": True, "informationSource": "catalogue", "results": []}


def test_search_catalogue_rejects_empty_input_without_network(monkeypatch, token_ctx):
    called = []
    monkeypatch.setattr(tools.requests, "post", lambda *a, **k: called.append(True))
    result = tools.search_catalogue(part_number="   ", keywords="")
    assert result["success"] is False
    assert "search term" in result["error"].lower()
    assert called == []


def test_search_catalogue_requires_token_context(monkeypatch):
    called = []
    monkeypatch.setattr(tools.requests, "post", lambda *a, **k: called.append(True))
    result = tools.search_catalogue(part_number="6205-2RS")
    assert result["success"] is False
    assert "missing" in result["error"].lower()
    assert called == []


@pytest.mark.parametrize(
    "status_code,expected_phrase",
    [
        (400, "invalid search"),
        (401, "invalid or expired"),
        (403, "not permitted"),
        (429, "too many"),
        (503, "temporarily unavailable"),
    ],
)
def test_search_catalogue_maps_http_errors_without_leaking_token(
    monkeypatch, token_ctx, status_code, expected_phrase
):
    monkeypatch.setattr(
        tools.requests,
        "post",
        lambda *a, **k: SimpleNamespace(
            status_code=status_code,
            json=lambda: {"error": {"message": "raw internal detail"}},
        ),
    )
    result = tools.search_catalogue(brand="SKF")
    assert result["success"] is False
    assert expected_phrase in result["error"].lower()
    assert "buyer-secret-id-token" not in result["error"]


def test_search_catalogue_handles_network_exception_safely(monkeypatch, token_ctx):
    def boom(*args, **kwargs):
        raise requests.ConnectionError("secret header dump")

    monkeypatch.setattr(tools.requests, "post", boom)
    result = tools.search_catalogue(brand="SKF")
    assert result == {"success": False, "error": "Marketplace service is temporarily unavailable."}
