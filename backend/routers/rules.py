"""Marketplace rules for notes in the app. They only warn; nothing is ever refused over them."""
from fastapi import APIRouter, Response

from backend.routers.items import items_enabled
from backend.services.library import SINGLE_RETENTION
from backend.services.rules import guess_categories, marketplace_rules, surfaces

router = APIRouter(prefix="/api", tags=["rules"])


@router.get("/rules")
async def get_rules(response: Response):
    response.headers["Cache-Control"] = "no-cache"  # a changed rule must reach the app without a new version
    # The surfaces the clutter check never mentions, so the live camera uses the same list
    # How long a single photo and its listing draft are kept after their last use, for "N more days"
    # Features this server has, so the app doesn't ask for what isn't there (no 404 in the console)
    return {**marketplace_rules(), "surfaces": sorted(surfaces()), "guess_categories": guess_categories(),
            "retention_hours": SINGLE_RETENTION / 3600, "features": {"items": items_enabled()}}
