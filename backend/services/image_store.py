"""Where images are stored, and removal of files from before they had database records."""
import logging
import os
import re
import time
from pathlib import Path

logger = logging.getLogger(__name__)

UPLOAD_DIR = Path(os.environ.get("STUDIO_UPLOAD_DIR") or Path(__file__).parent.parent / "uploads")
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

LEGACY_RETENTION = 24 * 3600

# Only files with names the old store created are ever removed
_LEGACY_NAME = re.compile(r"[0-9a-f]{12}(_[a-z]+)?\.(png|jpe?g|webp)")


def cleanup_legacy_files() -> None:
    cutoff = time.time() - LEGACY_RETENTION
    for path in UPLOAD_DIR.iterdir():
        if not _LEGACY_NAME.fullmatch(path.name):
            continue
        try:
            if path.stat().st_mtime < cutoff:
                path.unlink()
        except FileNotFoundError:
            pass
        except OSError:  # one stuck file must not keep the others
            logger.exception("Could not delete %s", path.name)
