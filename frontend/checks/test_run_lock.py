"""Tests of how run.sh takes the computer's heavy-job lock, on macOS and Linux. From the repository root, as one
heavy job, with the backend's Python and the pages built:  python frontend/checks/test_run_lock.py
Uses a lock and a home folder of its own, and starts no Chrome: the check it asks for does not exist, so a run that
gets the lock starts the server, finds no check and ends. About a minute."""
import fcntl
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RUN = [str(ROOT / "frontend/checks/run.sh"), "no-such-check", "390x844"]
STARTED = "server errors:"  # printed once the server ran
home = Path(tempfile.mkdtemp(prefix="run-lock-"))
lock, marker = home / "photo-studio/.lock", home / "photo-studio/tmp/ci-waiting"
marker.parent.mkdir(parents=True)
with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
env = {k: v for k, v in os.environ.items() if k not in ("GITHUB_ACTIONS", "RUNNER_ENVIRONMENT")}
env |= {"HOME": str(home), "LOCK": str(lock), "LOCK_WAIT": "40", "PORT": str(port), "OUT": str(home / "out"),
        "CHECK_DATA": str(home / "data"), "STANDINS": str(home), "CHROME": shutil.which("true"),
        "PYTHON": sys.executable}
failed = []


def check(name, good, detail=""):
    print("ok  " if good else "FAIL", name, "" if good else detail, flush=True)
    if not good:
        failed.append(name)


def start(command=RUN, **extra):
    began = time.monotonic()
    process = subprocess.Popen(command, env=env | extra, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    process.began = began
    return process


def finish(process):
    """What it printed, its exit code, and how long it took."""
    try:
        text, _ = process.communicate(timeout=60)
    except subprocess.TimeoutExpired:
        process.terminate()
        text = process.communicate()[0] + "HUNG"
    return text, process.returncode, time.monotonic() - process.began


def take(path=lock):
    """Hold the lock in this process, on a file nothing we start inherits."""
    handle = open(path, "a")
    fcntl.flock(handle, fcntl.LOCK_EX)
    return handle


def is_free():
    with open(lock, "a") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except BlockingIOError:
            return False


def in_shell(fd):
    """A caller that holds the lock on its file `fd`, as the server's script for heavy jobs does."""
    code = f"exec {fd}>\"$LOCK\"; \"$PYTHON\" -c 'import fcntl; fcntl.flock({fd}, fcntl.LOCK_EX)'; exec bash -c '\"$@\"' x \"$@\""
    return ["bash", "-c", code, "x", *RUN]


try:
    text, _, alone = finish(start())
    check("free lock, no marker: starts at once", STARTED in text and "wait" not in text, text)

    held = take()
    text, code, took = finish(start(LOCK_WAIT="2"))
    check("held: gives up at the limit with 75", code == 75 and "GAVE UP" in text and STARTED not in text, text)
    text, code, _ = finish(start(LOCK_WAIT="2", GITHUB_ACTIONS="true", RUNNER_ENVIRONMENT="github-hosted"))
    check("held, on GitHub's own runner: no exception", code == 75, text)
    marker.touch()
    text, code, took = finish(start(LOCK_WAIT="3"))
    check("held and CI waiting: one limit for both waits", code == 75 and took < 3 + 2, f"{took:.1f}s {text}")
    text, code, _ = finish(start(LOCK_WAIT="2", GITHUB_ACTIONS="true", RUNNER_ENVIRONMENT="self-hosted"))
    check("the CI job itself, lock held by its hook: starts at once", STARTED in text and "wait" not in text, text)
    held.close()

    tool = [shutil.which("flock"), str(lock)] if shutil.which("flock") else [shutil.which("lockf"), "-k", str(lock)]
    for name, command in (("file 9", in_shell(9)), ("file 7", in_shell(7)), (Path(tool[0]).name, tool + RUN)):
        text, _, _ = finish(start(command))
        check(f"caller holds it with {name}, CI waiting: starts at once", STARTED in text and "wait" not in text, text)

    text, _, _ = finish(start(LOCK_WAIT="3"))
    check("CI waiting past the limit, lock free: runs, as the server's script does", STARTED in text, text)
    other = home / "other.lock"
    text, _, _ = finish(start(LOCK=str(other)))
    check("another lock, as on the Macs: the marker means nothing", STARTED in text and "wait" not in text, text)
    old = time.time() - 121
    os.utime(marker, (old, old))
    text, _, _ = finish(start())
    check("old marker: starts at once", STARTED in text and "wait" not in text, text)

    marker.touch()
    process = start()
    time.sleep(3)
    waited = process.poll() is None and is_free()
    marker.unlink()
    text, _, took = finish(process)
    check("fresh marker: waits without the lock, then runs", waited and "goes first" in text and STARTED in text, text)

    held = take()
    process = start()
    time.sleep(1.5)
    marker.touch()
    held.close()  # run.sh gets the lock now, and must hand it back
    time.sleep(1)
    try:
        ci = subprocess.run([sys.executable, "-c", "import fcntl, sys, time; f = open(sys.argv[1], 'a'); fcntl.flock(f, 2); "
                             "time.sleep(1); print(time.monotonic())", str(lock)], capture_output=True, text=True, timeout=10)
        first = process.poll() is None
    except subprocess.TimeoutExpired:
        first = False
    marker.unlink()
    text, _, _ = finish(process)
    check("CI arrives while we wait: it goes first, then we run", first and "goes first" in text and STARTED in text, text)

    stop = threading.Event()

    def flicker():
        while not stop.is_set():
            marker.touch()
            marker.unlink()

    thread = threading.Thread(target=flicker)
    thread.start()
    process, seen, unlocked = start(LOCK_WAIT="10"), 0, 0
    note = home / ".cache/studio-checks"
    while process.poll() is None:
        if list(note.glob("left-*")):  # its server is running
            free = is_free()
            if list(note.glob("left-*")):
                seen, unlocked = seen + 1, unlocked + free
        time.sleep(.02)
    stop.set()
    thread.join()
    text, _, _ = finish(process)
    check("marker comes and goes during the checks: never runs without the lock",
          seen and not unlocked and STARTED in text and "Traceback" not in text, f"seen {seen}, unlocked {unlocked} {text}")
    check("nothing holds the lock afterwards", is_free())
finally:
    shutil.rmtree(home, ignore_errors=True)
print("all ok" if not failed else f"{len(failed)} FAILED")
sys.exit(1 if failed else 0)
