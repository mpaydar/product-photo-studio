"""Shutdown while background work runs: closing the library waits for it, then refuses it cleanly.

Closing SQLite under a running query crashes the whole process (CI's exit 139 after test_rules)."""
import asyncio
import threading
import time

import pytest

from backend.services import batch_work, library as library_module, worker
from backend.services.library import LibraryClosed


def test_close_waits_for_an_export_being_claimed(library, monkeypatch):
    inside, release = threading.Event(), threading.Event()
    real_one = library._one

    def slow_one(sql, *args):
        if "FROM exports" in sql:
            inside.set()
            assert release.wait(10)
        return real_one(sql, *args)

    monkeypatch.setattr(library, "_one", slow_one)
    claimed: list = []
    claimer = threading.Thread(target=lambda: claimed.append(library.claim_export()))
    claimer.start()
    assert inside.wait(10), "the claim is inside its transaction"
    closer = threading.Thread(target=library.close)
    closer.start()
    time.sleep(0.2)
    assert closer.is_alive(), "close waits for the transaction"
    release.set()
    claimer.join(10)
    closer.join(10)
    assert claimed == [None] and not closer.is_alive()
    with pytest.raises(LibraryClosed):
        library.claim_export()
    with pytest.raises(LibraryClosed):
        real_one("SELECT 1")


def test_background_work_stops_once_the_library_is_closed(library, monkeypatch):
    library.close()
    monkeypatch.setattr(library_module, "_library", library)
    asyncio.run(asyncio.wait_for(batch_work.run_forever(worker.images, batch_work.build_next_export), 5))


def test_shutdown_waits_for_work_already_running():
    pool = worker.Pool(workers=1, max_waiting=1, retry_after=1)
    release = threading.Event()

    async def main():
        task = asyncio.create_task(pool.run(release.wait, 10))
        await asyncio.sleep(0.1)
        task.cancel()  # what the app does at shutdown: the thread keeps running
        assert not await pool.drain(0.2)
        threading.Timer(0.2, release.set).start()
        assert await pool.drain(5), "drained once the work ends"
    asyncio.run(main())
