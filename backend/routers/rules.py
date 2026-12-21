"""Marketplace rules for notes in the app. They only warn; nothing is ever refused over them."""
from fastapi import APIRouter, Response

from backend.services.rules import marketplace_rules

router = APIRouter(prefix="/api", tags=["rules"])


@router.get("/rules")
async def get_rules(response: Response):
    response.headers["Cache-Control"] = "no-cache"  # a changed rule must reach the app without a new version
    return marketplace_rules()
