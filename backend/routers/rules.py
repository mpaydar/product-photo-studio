"""Marketplace rules for notes in the app. They only warn; nothing is ever refused over them."""
import json
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Response

router = APIRouter(prefix="/api", tags=["rules"])
RULES = Path(__file__).parents[1] / "rules" / "marketplaces.json"


@lru_cache(maxsize=1)
def marketplace_rules() -> dict:
    return json.loads(RULES.read_text())


@router.get("/rules")
async def get_rules(response: Response):
    response.headers["Cache-Control"] = "no-cache"  # a changed rule must reach the app without a new version
    return marketplace_rules()
