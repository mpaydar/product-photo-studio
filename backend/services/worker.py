"""Runs image work off the event loop, so the server stays responsive.

AI models run one at a time: each needs several GB of memory.
"""
import asyncio
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable

from backend.errors import ApiError


class Pool:
    def __init__(self, workers: int, max_waiting: int, retry_after: int):
        self._executor = ThreadPoolExecutor(max_workers=workers)
        self._capacity = workers + max_waiting
        self._retry_after = retry_after
        self._pending = 0
        self._running: set = set()  # futures of work started here, until it ends

    async def run(self, fn: Callable, *args: Any, always_queue: bool = False, **kwargs: Any) -> Any:
        if self._pending >= self._capacity and not always_queue:
            raise ApiError(503, "overloaded", "The server is busy. Try again shortly.", self._retry_after)
        self._pending += 1
        future = self._executor.submit(fn, *args, **kwargs)
        self._running.add(future)
        future.add_done_callback(self._running.discard)
        # Count until the work really ends, even if the client disconnects first
        loop = asyncio.get_running_loop()
        future.add_done_callback(lambda _: self._notify(loop))
        return await asyncio.wrap_future(future)

    async def drain(self, timeout: float) -> bool:
        """At shutdown: wait for work already running in threads, which cancelling its task does not stop.
        Returns whether it all ended in time."""
        running = [asyncio.wrap_future(f) for f in list(self._running)]
        if not running:
            return True
        _, pending = await asyncio.wait(running, timeout=timeout)
        return not pending

    def _notify(self, loop: asyncio.AbstractEventLoop) -> None:
        try:
            loop.call_soon_threadsafe(self._finished)
        except RuntimeError:  # the server shut down while this was running
            pass

    def _finished(self) -> None:
        self._pending -= 1


models = Pool(workers=1, max_waiting=8, retry_after=30)
images = Pool(workers=2, max_waiting=32, retry_after=5)
