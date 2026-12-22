"""Marketplace rules for notes in the app. They only warn; nothing is ever refused over them."""
from fastapi import APIRouter, Response

from backend.services.rules import guess_categories, marketplace_rules, surfaces

router = APIRouter(prefix="/api", tags=["rules"])


@router.get("/rules")
async def get_rules(response: Response):
    response.headers["Cache-Control"] = "no-cache"  # a changed rule must reach the app without a new version
    # The surfaces the clutter check never mentions, so the live camera uses the same list
    return {**marketplace_rules(), "surfaces": sorted(surfaces()), "guess_categories": guess_categories()}
