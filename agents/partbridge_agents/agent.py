"""ADK entry point for PARTBRIDGE AI.

``root_agent`` is the variable ADK looks for. In Stage 2A it is a deliberately
minimal agent: no tools, no database access, no Firebase credentials. The
Buyer and Supplier workflows are added in later stages and will reach
marketplace data only through the Stage 1 Cloud Functions, never directly.
"""
from google.adk.agents.llm_agent import Agent

from .config import get_model_name

root_agent = Agent(
    model=get_model_name(),
    name="root_agent",
    description="PARTBRIDGE AI setup agent (Stage 2A). Has no tools or data access.",
    instruction=(
        "You are the PARTBRIDGE AI setup agent for an industrial spare-parts "
        "marketplace. Buyer and supplier workflows are not enabled yet. "
        "You have no tools and no access to marketplace data. If asked about "
        "inventory, quotations, orders, prices or stock, say that these features "
        "are not available yet and do not invent any. Otherwise answer briefly."
    ),
    tools=[],
)
