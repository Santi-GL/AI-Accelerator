"""The shipped furniture_designer agent config obeys the framework's rules."""

import pytest

from src.agent.config import load_agent_config


@pytest.fixture
def cfg(monkeypatch):
    monkeypatch.delenv("AGENT_PROVIDER", raising=False)
    return load_agent_config("furniture_designer")


def test_it_may_call_exactly_the_five_furniture_tools(cfg) -> None:
    assert {g.name for g in cfg.tools} == {
        "get_quote_request",
        "get_reference_catalog",
        "compute_quantities",
        "search_material_prices",
        "propose_design",
    }


def test_nothing_is_saved_without_a_human_approval(cfg) -> None:
    assert cfg.requires_approval("propose_design") is True
    assert all(not cfg.requires_approval(n) for n in ("get_quote_request", "get_reference_catalog", "compute_quantities", "search_material_prices"))


def test_it_goes_through_the_proxy_today_and_names_the_model(cfg) -> None:
    assert cfg.provider == "litellm" and cfg.model == "claude-sonnet-5-5"


def test_the_large_proposal_fits_in_the_token_budget(cfg) -> None:
    assert cfg.max_tokens >= 16000 and cfg.max_tool_rounds >= 10
