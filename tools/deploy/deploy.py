#!/usr/bin/env python3
"""Build, trial, go live and roll back the preview. See README.md next to this file.

Standard library only (Python 3.10+), plus git, npm, tar, rsync and ps. It never pushes, never touches the
password gates or the tunnels, and never replaces the photo library without --restore-data.
"""
import argparse
import contextlib
import fcntl
import http.client
import json
import os
import re
import shutil
import signal
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

COMMIT_FILE = "frontend/dist/.build-commit"  # inside app/
POINTER = "deploy-current.json"  # in the root: which backup belongs to the running release
DATA_SETTING = "STUDIO_UPLOAD_DIR"  # in app.env: where the app keeps the library and the photos
SPARE_BYTES = 5 * 1024**3  # the app refuses new photos below this
QUIET_SECONDS = 90
DB_FILES = "/library/library.db*"  # copied with SQLite's backup API, never as plain files

EXIT_FAILED = 1
EXIT_ASK = 3  # stopped for a person to decide


class DeployError(Exception):
    code = EXIT_FAILED


class AskFirst(DeployError):
    code = EXIT_ASK


def say(text: str) -> None:
    print(f"[deploy] {text}", flush=True)


def run(*args, cwd=None, env=None) -> str:
    """Run a command and return its output; its errors go straight to the terminal."""
    lasting = {"user": os.geteuid(), "group": os.getegid()} if os.getuid() != os.geteuid() else {}  # see give_up_root
    result = subprocess.run([str(a) for a in args], cwd=cwd, env=env, stdout=subprocess.PIPE, text=True, **lasting)
    if result.returncode:
        raise DeployError(f"failed ({result.returncode}): {' '.join(str(a) for a in args)}\n{result.stdout[-3000:]}")
    return result.stdout.strip()


def stamp() -> str:
    return time.strftime("%Y%m%d-%H%M%S")


def write_json(path: Path, value: dict) -> None:
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(json.dumps(value, indent=2) + "\n")
    os.replace(temp, path)


def read_json(path: Path) -> dict:
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        raise DeployError(f"{path} is missing") from None


@contextlib.contextmanager
def locked(root: Path):
    """One deploy at a time per root."""
    with open(root / ".deploy.lock", "w") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise DeployError(f"another deploy is running in {root}") from None
        yield


# --- the data folder

def database(data: Path) -> Path:
    return data / "library" / "library.db"


def open_read_only(path: Path) -> sqlite3.Connection:
    if not path.exists():
        raise DeployError(f"{path} is missing")
    return sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True, timeout=30)


def schema_of(data: Path) -> int:
    with contextlib.closing(open_read_only(database(data))) as db:
        return db.execute("PRAGMA user_version").fetchone()[0]


def busy_work(data: Path) -> int:
    """Photos and exports being made right now."""
    with contextlib.closing(open_read_only(database(data))) as db:
        return db.execute("SELECT (SELECT COUNT(*) FROM photos WHERE state = 'working')"
                          " + (SELECT COUNT(*) FROM exports WHERE status = 'working')").fetchone()[0]


def back_up_database(source: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_name("library.db.new")
    temp.unlink(missing_ok=True)
    with contextlib.closing(open_read_only(source)) as live, contextlib.closing(sqlite3.connect(temp)) as copy:
        live.backup(copy)
        copy.execute("PRAGMA journal_mode = DELETE")  # one file, no -wal beside it
        if copy.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise DeployError(f"the copy of {source} is damaged")
    os.replace(temp, target)


def files_in(data: Path) -> dict[str, int]:
    """Every file but the database, with its size."""
    found = {}
    for path in data.rglob("*"):
        name = path.relative_to(data).as_posix()
        if path.is_file() and not name.startswith("library/library.db"):
            found[name] = path.stat().st_size
    return found


def copy_data(source: Path, target: Path) -> None:
    """Copy the database and the files. Run again, it only tops up what changed."""
    target.mkdir(parents=True, exist_ok=True)
    back_up_database(database(source), database(target))
    run("rsync", "-a", "--delete", f"--exclude={DB_FILES}", f"{source}/", f"{target}/")


def check_copy(source: Path, target: Path) -> None:
    """Only meaningful while nothing writes to source."""
    a, b = files_in(source), files_in(target)
    if a != b:
        raise DeployError(f"the copy differs: {len(a)} files, {sum(a.values())} bytes in {source};"
                          f" {len(b)} files, {sum(b.values())} bytes in {target}")
    say(f"copy verified: {len(a)} files, {sum(a.values())} bytes")


def need_space(root: Path, data: Path) -> None:
    size = sum(files_in(data).values()) + database(data).stat().st_size
    free = shutil.disk_usage(root).free
    if free < size + SPARE_BYTES:
        raise DeployError(f"not enough disk: a copy needs {size / 1e9:.1f} GB plus {SPARE_BYTES / 1e9:.1f} GB spare,"
                          f" {free / 1e9:.1f} GB is free")


def wait_quiet(data: Path, seconds: float, timeout: float) -> None:
    """Wait until nothing was written for a while and no photo or export is being made."""
    def state():
        marks = []
        for name in ("library.db", "library.db-wal"):
            try:
                info = (data / "library" / name).stat()
                marks.append((info.st_mtime_ns, info.st_size))
            except FileNotFoundError:
                marks.append(None)
        return marks

    say(f"waiting for {seconds:.0f} s without writes")
    give_up = time.monotonic() + timeout
    last, since = state(), time.monotonic()
    while True:
        now = state()
        if now != last or busy_work(data):
            last, since = now, time.monotonic()
        elif time.monotonic() - since >= seconds:
            return
        if time.monotonic() > give_up:
            raise DeployError("the app stayed busy; nothing was changed. Try again later")
        time.sleep(min(1, seconds / 4 or 0.05))


# --- the server process: serve.py on a port, or a systemd service on a Unix socket

class Service:
    """The app as a systemd service, as on moeserver: <root> is /srv/studio/live for the service studio-app@live,
    which listens on <root>/run/app.sock and reads its settings from <root>/app.env. Takes the place of a port."""

    def __init__(self, root: Path):
        self.name, self.socket = f"studio-app@{root.name}", root / "run/app.sock"

    def __str__(self) -> str:
        return self.name

    def control(self, *args) -> str:
        # Only root may start and stop it. Everything else is done as the app's own user: see give_up_root
        again = {"user": 0, "group": 0} if os.getuid() == 0 else {}
        result = subprocess.run(["systemctl", "--no-ask-password", *args, self.name], stdout=subprocess.PIPE, text=True, **again)
        if result.returncode:
            raise DeployError(f"systemctl {args[0]} {self.name} failed ({result.returncode}): see journalctl -u {self.name}")
        return result.stdout

    def show(self) -> dict[str, str]:
        lines = self.control("show", "-p", "MainPID,ActiveState,NRestarts").splitlines()
        return dict(line.split("=", 1) for line in lines if "=" in line)

    def answers(self) -> bool:
        with socket.socket(socket.AF_UNIX) as probe:
            probe.settimeout(1)
            return probe.connect_ex(str(self.socket)) == 0

    def pid(self):
        """None once it is really off. 0 while systemd is about to start it again."""
        state = self.show()
        return None if state["ActiveState"] in ("inactive", "failed") else int(state["MainPID"])

    def stop(self) -> None:
        say(f"stopping {self.name}")
        self.control("stop")
        state = self.show()["ActiveState"]
        if state not in ("inactive", "failed") or self.answers():
            raise DeployError(f"{self.name} did not stop: it is {state}")

    def start(self, timeout: float) -> None:
        if self.answers():
            raise DeployError(f"something already answers on {self.socket}")
        self.control("start")
        say(f"started {self.name}")
        give_up = time.monotonic() + timeout
        while time.monotonic() < give_up:
            state = self.show()
            # systemd would go on restarting one that crashes at once
            if state["ActiveState"] == "failed" or int(state["NRestarts"]):
                self.control("stop")
                raise DeployError(f"the server stopped at once: see journalctl -u {self.name}")
            with contextlib.suppress(OSError, DeployError):
                if fetch(f"{base_of(self)}/api/health", timeout=5)[0] == 200:
                    return
            time.sleep(0.3)
        raise DeployError(f"no answer from {self.name} within {timeout:.0f} s: see journalctl -u {self.name}")


def base_of(port) -> str:
    return f"unix:{port.socket}:" if isinstance(port, Service) else f"http://127.0.0.1:{port}"


def settings_of(port) -> str:
    """The file in the root that decides how the app runs. Swapped, backed up and put back with the app."""
    return "app.env" if isinstance(port, Service) else "serve.py"


def give_up_root(root: Path) -> None:
    """As root: do all file work as the app's own user, so that the app can write to what a restore puts back.
    The real user stays root, for systemctl alone."""
    if os.getuid() != 0:
        return
    owner = root.stat()
    if owner.st_uid == 0:
        raise DeployError(f"{root} belongs to root, not to the app's own user")
    os.umask(0o077)
    os.chdir(root)  # the folder this was started from may be closed to that user
    os.setgroups([])
    os.setegid(owner.st_gid)
    os.seteuid(owner.st_uid)


def python_of(root: Path) -> Path:
    for name in ("venv-next", "venv"):
        if (root / name / "bin" / "python").exists():
            return root / name / "bin" / "python"
    raise DeployError(f"no venv-next or venv in {root}")


def port_open(port: int) -> bool:
    with socket.socket() as probe:
        probe.settimeout(1)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def alive(pid: int) -> bool:
    with contextlib.suppress(ChildProcessError):
        os.waitpid(pid, os.WNOHANG)  # a trial is our own child: collect it
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False


def running_pid(root: Path, port):
    """The server's pid, or None. A pid file left by a crash may name an unrelated process: that is not ours."""
    if isinstance(port, Service):
        return port.pid()
    try:
        pid = int((root / f"server-{port}.pid").read_text())
    except (FileNotFoundError, ValueError):
        return None
    if not alive(pid):
        return None
    # -ww: the whole command line. Without it, ps may cut it off before "serve.py"
    command = subprocess.run(["ps", "-ww", "-o", "command=", "-p", str(pid)], capture_output=True, text=True).stdout
    return pid if "serve.py" in command else None


def stop(root: Path, port, timeout: float = 60) -> None:
    if isinstance(port, Service):
        return port.stop()
    pid = running_pid(root, port)
    if pid is None:
        if port_open(port):
            raise DeployError(f"port {port} is in use, but not by the server in {root}")
        return
    say(f"stopping pid {pid}")
    os.kill(pid, signal.SIGTERM)
    give_up = time.monotonic() + timeout
    while alive(pid) or port_open(port):
        if time.monotonic() > give_up:
            raise DeployError(f"pid {pid} did not stop within {timeout:.0f} s. It was not killed: look at it first")
        time.sleep(0.2)


def start(root: Path, port, timeout: float = 120) -> None:
    """Start serve.py detached, so it outlives this script and its terminal, and wait until it answers."""
    if isinstance(port, Service):
        return port.start(timeout)
    if port_open(port):
        raise DeployError(f"port {port} is already in use")
    with open(root / f"server-{port}.log", "ab") as log:
        process = subprocess.Popen([python_of(root), root / "serve.py"], cwd=root, stdin=subprocess.DEVNULL,
                                   stdout=log, stderr=log, start_new_session=True,
                                   env={**os.environ, "PORT": str(port), "PYTHONDONTWRITEBYTECODE": "1"})
    say(f"started pid {process.pid} on port {port}")
    give_up = time.monotonic() + timeout
    while time.monotonic() < give_up:
        if process.poll() is not None:
            raise DeployError(f"the server stopped at once: see {root / f'server-{port}.log'}")
        with contextlib.suppress(OSError, DeployError):
            if fetch(f"http://127.0.0.1:{port}/api/health", timeout=5)[0] == 200:
                return
        time.sleep(0.3)
    raise DeployError(f"no answer on port {port} within {timeout:.0f} s: see {root / f'server-{port}.log'}")


# --- the health check (what check.sh does, plus the commit)

_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class SocketConnection(http.client.HTTPConnection):
    def __init__(self, path: str, timeout: float):
        super().__init__("app", timeout=timeout)
        self.path = path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self.path)


def fetch(url: str, timeout: float = 30) -> tuple[int, bytes]:
    """http://..., or unix:/path/to/app.sock:/page"""
    if url.startswith("unix:"):
        path, page = url[len("unix:"):].split(":", 1)
        with contextlib.closing(SocketConnection(path, timeout)) as connection:
            try:
                connection.request("GET", page)
                answer = connection.getresponse()
                return answer.status, answer.read()
            except http.client.HTTPException as error:
                raise OSError(f"broken answer: {error!r}") from error
    try:
        with _opener.open(url, timeout=timeout) as answer:
            return answer.status, answer.read()
    except urllib.error.HTTPError as error:
        return error.code, b""


def image_count(base: str) -> int:
    status, body = fetch(f"{base}/api/images")
    if status != 200:
        raise DeployError(f"/api/images answered {status}")
    return len(json.loads(body)["images"])


def check(base: str, count=None, commit=None, scan_test: bool = True) -> None:
    """Read-only. Raises with every problem found."""
    problems = []

    def get(path: str) -> bytes:
        try:
            status, body = fetch(base + path)
        except OSError as error:
            status, body = error, b""
        if status != 200:
            problems.append(f"{path}: {status}")
        return body

    def get_json(path: str) -> dict:
        try:
            return json.loads(get(path) or b"{}")
        except ValueError:
            problems.append(f"{path}: not JSON")
            return {}

    page = get("/").decode(errors="replace")
    script = re.search(r"/assets/[^\"' ]+\.js", page)
    if script:
        get(script.group())
    else:
        problems.append("/: names no /assets/*.js")
    get("/favicon.svg")
    if scan_test:
        get("/scan-test/")
    health = get_json("/api/health")
    images = get_json("/api/images").get("images")
    if count is not None and (images is None or len(images) != count):
        problems.append(f"/api/images: {'none' if images is None else len(images)}, expected {count}")
    hours = get_json("/api/rules").get("retention_hours")
    if hours != 168.0:
        problems.append(f"/api/rules: retention_hours is {hours}, expected 168.0")
    if commit:
        served = get("/.build-commit").decode(errors="replace").strip()
        if served != commit:
            problems.append(f"/.build-commit: {served or 'none'}, expected {commit}")
        if health.get("commit", commit) != commit:  # once Backend adds it
            problems.append(f"/api/health: commit {health['commit']}, expected {commit}")
    if problems:
        raise DeployError(f"check failed for {base}:\n  " + "\n  ".join(problems))
    say(f"check passed: {base}")


# --- build

def commit_of(app: Path):
    try:
        return (app / COMMIT_FILE).read_text().strip() or None
    except FileNotFoundError:
        return None


def has_scan_test(app: Path) -> bool:
    return (app / "frontend/dist/scan-test").is_dir()


def build(repo: Path, ref: str, out: Path, flags=(), scan_test=None) -> Path:
    """Make a release folder, out/app, from exactly what is committed at ref."""
    commit = run("git", "-C", repo, "rev-parse", "--verify", f"{ref}^{{commit}}")
    if out.exists():
        raise DeployError(f"{out} already exists")
    env = dict(os.environ)
    for name in [n for n in env if n.startswith("VITE_")]:
        del env[name]  # only the flags asked for
    for flag in flags:
        name, sep, value = flag.partition("=")
        if not sep or not re.fullmatch(r"VITE_[A-Z0-9_]+", name):
            raise DeployError(f"not a build flag: {flag} (expected VITE_NAME=value)")
        env[name] = value
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".build-", dir=out.parent) as work_name:
        work = Path(work_name)
        source = work / "source"
        source.mkdir()
        run("git", "-C", repo, "archive", "--format=tar", "-o", work / "source.tar", commit)
        run("tar", "-xf", work / "source.tar", "-C", source)
        wanted = (source / "frontend/.nvmrc").read_text().strip().lstrip("v").split(".")[0]
        node = run("node", "--version").lstrip("v")
        if node.split(".")[0] != wanted:
            raise DeployError(f"Node {node} is active, the repo wants {wanted}")
        say(f"building {commit}")
        run("npm", "ci", cwd=source / "frontend", env=env)
        run("npm", "run", "build", cwd=source / "frontend", env=env)
        release = work / "release"
        (release / "app/frontend").mkdir(parents=True)
        shutil.move(source / "backend", release / "app/backend")
        shutil.move(source / "frontend/dist", release / "app/frontend/dist")
        if scan_test:
            shutil.copytree(scan_test, release / "app/frontend/dist/scan-test")
        (release / "app" / COMMIT_FILE).write_text(commit + "\n")
        write_json(release / "release.json", {"commit": commit, "flags": list(flags), "built": stamp()})
        os.rename(release, out)
    say(f"release ready: {out}")
    return out


# --- trial

def serve_file(root: Path, release: Path, name: str = "serve.py") -> Path:
    """A release folder may bring a changed serve.py (or app.env); otherwise the running one is used."""
    return release / name if (release / name).exists() else root / name


def passed_trial(root: Path, release: Path, info: dict, settings: Path, before: int, after: int) -> None:
    info["trial"] = {"root": str(root.resolve()), "at": stamp(), "schema_before": before, "schema_after": after,
                     "serve": settings.read_text()}
    write_json(release / "release.json", info)
    if before != after:
        say(f"NOTE: this release upgrades the database, {before} to {after}. Rolling back later means restoring the"
            " backup and losing anything added since")
    say("trial passed")


def data_in(text: str, name: Path) -> Path:
    """The data folder in the text of an app.env, links followed. Models may be anywhere, the photos may not."""
    lines = [line for line in text.splitlines() if DATA_SETTING in line and line.lstrip()[:1] not in ("#", ";")]
    # Only the plain form: systemd also reads quotes, spaces and continued lines, and takes the last of several
    found = re.fullmatch(DATA_SETTING + r"=(/[^\s\"'\\\\]*)", lines[0]) if len(lines) == 1 else None
    if not found:
        raise DeployError(f"{name} must hold exactly one line {DATA_SETTING}=/full/path, without quotes or spaces")
    return Path(found.group(1)).resolve()


def empty(folder: Path) -> None:
    """Delete everything in it, even while something still writes there."""
    for _ in range(5):
        shutil.rmtree(folder, ignore_errors=True)
        if not folder.exists():
            break
        time.sleep(0.2)
    folder.mkdir(exist_ok=True)
    if any(folder.iterdir()):
        raise DeployError(f"{folder} still holds a copy of the photos: delete what is in it")


def trial_service(root: Path, release: Path) -> None:
    """The same trial for a service: in <root>/../trial, whose own service runs under the same limits as the live one."""
    info = read_json(release / "release.json")
    app, folder, settings = release / "app", root.parent / "trial", serve_file(root, release, "app.env")
    live, tried = Service(root), Service(folder)
    if folder == root:
        raise DeployError("this is the trial's own folder: --root is the live one")
    if has_scan_test(root / "app") and not has_scan_test(app):
        raise DeployError("the running app has /scan-test and this release does not: build with --scan-test")
    if tried.pid() is not None or tried.answers():
        raise DeployError(f"{tried} is running: stop it first")
    data = folder / "data"
    if data.is_dir() and any(data.iterdir()):
        raise DeployError(f"{data} is not empty: look at what it holds, and empty it first")
    if busy_work(root / "data"):
        raise DeployError("a photo or export is being made: run the trial again when it is done")  # memory is short
    need_space(root, root / "data")
    text = settings.read_text()
    # What is backed up and restored is <root>/data, so the app must use that, and the trial only its own copy
    if data_in(text, settings) != (root / "data").resolve():
        raise DeployError(f"{settings} puts the data outside {root}/data: nothing was started")
    trial_text = re.sub(re.escape(str(root)) + r"(?![\w.-])", str(folder), text)
    if data.is_symlink() or data_in(trial_text, settings) != folder.resolve() / "data":
        raise DeployError(f"the trial would not use {data}: write the path in {settings} out in full, without links")
    try:
        count = image_count(base_of(live))
        say("copying the data for the trial")
        copy_data(root / "data", data)
        if image_count(base_of(live)) != count:
            raise DeployError("photos changed while they were being copied: run the trial again")
        shutil.rmtree(folder / "app", ignore_errors=True)
        shutil.copytree(app, folder / "app")
        (folder / "app.env").write_text(trial_text)
        before = schema_of(data)
        try:
            tried.start(120)
            check(base_of(tried), count, info["commit"], has_scan_test(app))
        finally:
            tried.stop()
        after = schema_of(data)
    finally:
        # A copy of the user's photos: deleted first, whatever else goes wrong
        try:
            empty(data)
        finally:
            try:
                running = tried.pid() is not None
            except (DeployError, OSError):
                running = True
            if running:
                say(f"{tried} may still be running: stop it")
    passed_trial(root, release, info, settings, before, after)


def trial(root: Path, release: Path, live_port: int, port: int) -> None:
    """Run the release on a spare port with a copy of the data. The live app keeps running, untouched."""
    info = read_json(release / "release.json")
    app = release / "app"
    if port == live_port:
        raise DeployError("the trial needs a port of its own")
    if port_open(port):
        raise DeployError(f"port {port} is already in use")
    if has_scan_test(root / "app") and not has_scan_test(app):
        raise DeployError("the running app has /scan-test and this release does not: build with --scan-test")
    need_space(root, root / "data")
    live = f"http://127.0.0.1:{live_port}"
    folder = root / f"trial-{info['commit'][:12]}-{stamp()}"
    folder.mkdir()
    try:
        count = image_count(live)
        say("copying the data for the trial")
        copy_data(root / "data", folder / "data")
        if image_count(live) != count:
            raise DeployError("photos changed while they were being copied: run the trial again")
        shutil.copytree(app, folder / "app")
        shutil.copy2(serve_file(root, release), folder / "serve.py")
        for name in ("venv-next", "venv"):
            if (root / name).exists():
                (folder / name).symlink_to((root / name).absolute())
        before = schema_of(folder / "data")
        try:
            start(folder, port)
            check(f"http://127.0.0.1:{port}", count, info["commit"], has_scan_test(app))
        finally:
            stop(folder, port)
            log = folder / f"server-{port}.log"
            if log.exists():
                shutil.copy2(log, release / "trial.log")
        after = schema_of(folder / "data")
    finally:
        if running_pid(folder, port) is None:
            shutil.rmtree(folder)  # a copy of the user's photos: never left lying around
        else:
            say(f"the trial server is still running: stop it, then delete {folder}")
    passed_trial(root, release, info, serve_file(root, release), before, after)


# --- go live and roll back

def go_live(root: Path, release: Path, port, quiet: float = QUIET_SECONDS, quiet_timeout: float = 900) -> None:
    settings = settings_of(port)
    info = read_json(release / "release.json")
    commit, passed = info["commit"], info.get("trial")
    if not passed or passed["root"] != str(root.resolve()):
        raise DeployError("this release has not passed a trial here")
    if commit_of(release / "app") != commit or passed["serve"] != serve_file(root, release, settings).read_text():
        raise DeployError(f"the release or {settings} changed after the trial: run the trial again")
    if running_pid(root, port) is None:
        raise DeployError(f"no server from {root} is running on {'' if isinstance(port, Service) else 'port '}{port}")
    data, base = root / "data", base_of(port)
    need_space(root, data)
    old = commit_of(root / "app")
    backup = root / "backups" / f"before-{commit[:12]}-{stamp()}"
    backup.mkdir(parents=True)
    say(f"backing up to {backup}")
    copy_data(data, backup / "data")
    shutil.copy2(root / settings, backup / settings)
    incoming = root / f"app-next-{commit[:12]}"
    shutil.rmtree(incoming, ignore_errors=True)
    shutil.copytree(release / "app", incoming)

    wait_quiet(data, quiet, quiet_timeout)
    count = image_count(base)
    stopped = time.monotonic()
    stop(root, port)
    previous = root / f"app-prev-{(old or 'unknown')[:12]}-{stamp()}"
    try:
        copy_data(data, backup / "data")  # what was written since the first copy
        check_copy(data, backup / "data")
        write_json(backup / "manifest.json", {
            "commit": commit, "previous_commit": old, "previous_app": previous.name, "images": count,
            "schema": schema_of(backup / "data"), "at": stamp()})
        write_json(root / POINTER, {"backup": backup.name})
        os.rename(root / "app", previous)
        os.rename(incoming, root / "app")
        if serve_file(root, release, settings) != root / settings:
            shutil.copy2(release / settings, root / settings)
    except BaseException:
        say("the swap did not finish: starting the previous version again")
        if previous.exists():
            if (root / "app").exists():
                os.rename(root / "app", incoming)
            os.rename(previous, root / "app")
        shutil.copy2(backup / settings, root / settings)
        (root / POINTER).unlink(missing_ok=True)
        start(root, port)
        raise
    try:
        start(root, port)
        down = time.monotonic() - stopped
        check(base, count, commit, has_scan_test(root / "app"))
    except DeployError as error:
        say(f"the new version is not healthy: {error}")
        roll_back(root, port, count=count)  # stops and asks if the database was upgraded
        raise DeployError("the new version failed and the previous one is running again") from error
    say(f"the app was down for {down:.0f} s")
    say(f"live: {commit}. Previous app: {previous.name}; backup: backups/{backup.name}")


def roll_back(root: Path, port, restore_data: bool = False, count=None) -> None:
    """Back to the previous app. The data is only put back when asked, database and files together.

    count: how many photos it must then list, when that is known for sure. The failing version's own count is not.
    """
    settings = settings_of(port)
    backup = root / "backups" / read_json(root / POINTER)["backup"]
    manifest = read_json(backup / "manifest.json")
    previous, data, base = root / manifest["previous_app"], root / "data", base_of(port)
    if not previous.is_dir():
        raise DeployError(f"{previous} is missing")
    try:
        now = image_count(base)
    except (OSError, ValueError, DeployError):
        now = None  # it may be down: that is why we are here
    schema = schema_of(data)
    if schema != manifest["schema"] and not restore_data:
        raise AskFirst(
            f"STOPPED, nothing was changed. The database is now version {schema}; the previous app needs"
            f" {manifest['schema']}.\nGoing back means restoring the backup from {manifest['at']}"
            f" ({manifest['images']} photos; now {'unknown' if now is None else now}).\n"
            "Anything added or edited since then would disappear from the app, and photos the user deleted since"
            " then would come back.\n"
            "Ask the user first. If they agree, run rollback again with --restore-data")
    if restore_data:
        need_space(root, backup / "data")
        restored = root / f"data-restored-{stamp()}"
        copy_data(backup / "data", restored)
        check_copy(backup / "data", restored)
    stop(root, port)
    if restore_data:
        aside = root / f"data-after-{manifest['commit'][:12]}-{stamp()}"
        os.rename(data, aside)
        os.rename(restored, data)
        say(f"data restored from {backup.name}. The newer data is kept in {aside.name}")
    failed = root / f"app-failed-{manifest['commit'][:12]}-{stamp()}"
    os.rename(root / "app", failed)
    os.rename(previous, root / "app")
    shutil.copy2(backup / settings, root / settings)
    (root / POINTER).unlink()
    start(root, port)
    check(base, count, manifest["previous_commit"], has_scan_test(root / "app"))
    say(f"rolled back to {manifest['previous_commit'] or 'the previous app'}: {image_count(base)} photos")


# --- old copies of the user's photos

KEEP_DAYS = 7  # as long as the app keeps a single photo
COPIES = ("backups/before-*", "data-after-*", "data-restored-*", "trial-*")


def made_at(folder: Path) -> float:
    """From the time in its name; a folder made by hand has none, and is as old as its library or itself."""
    named = re.search(r"-(\d{8}-\d{6})$", folder.name)
    if named:
        return time.mktime(time.strptime(named.group(1), "%Y%m%d-%H%M%S"))
    return max([folder.stat().st_mtime, *(path.stat().st_mtime for path in folder.rglob("library.db"))])


def old_copies(root: Path) -> dict[str, dict]:
    """Copies of the photos past KEEP_DAYS, by name. Read-only."""
    current = None
    if (root / POINTER).exists():
        current = root / "backups" / read_json(root / POINTER)["backup"]
    found = {}
    for pattern in COPIES:
        for folder in sorted(root.glob(pattern)):
            age = (time.time() - made_at(folder)) / 86400
            if folder.is_symlink() or not folder.is_dir() or age <= KEEP_DAYS:
                continue
            size = sum(path.lstat().st_size for path in folder.rglob("*") if path.is_file() and not path.is_symlink())
            photos = 0
            for library in folder.rglob("library.db"):
                try:
                    with contextlib.closing(open_read_only(library)) as db:
                        photos += db.execute("SELECT COUNT(*) FROM photos").fetchone()[0]
                except sqlite3.Error:
                    photos = None
                    break
            found[folder.relative_to(root).as_posix()] = {
                "days": age, "bytes": size, "photos": photos, "current": folder == current}
    return found


def size_and_photos(copies: list[dict]) -> str:
    counts = [copy["photos"] for copy in copies]
    photos = f"{sum(n for n in counts if n is not None)} photos"
    if None in counts:
        photos += f" plus {counts.count(None)} libraries that could not be read"
    return f"{sum(copy['bytes'] for copy in copies) / 1e6:.1f} MB, {photos}"


def prune(root: Path, delete=()) -> None:
    """List old copies, or delete the ones named. A person must have agreed to each: this cannot be undone."""
    found = old_copies(root)
    names = list(dict.fromkeys(name.rstrip("/") for name in delete))
    for name in names:
        if name not in found:
            raise DeployError(f"{name} is not in prune's list; nothing was deleted")
        for file in (root / name).glob("server-*.pid"):
            port = int(re.sub(r"\D", "", file.stem) or 0)
            if running_pid(root / name, port) is not None:
                raise DeployError(f"a server is still running in {name}; nothing was deleted")
    chosen = names or list(found)
    for name in chosen:
        say(f"{'deleting' if delete else 'could delete'} {name}: {found[name]['days']:.0f} days old,"
            f" {size_and_photos([found[name]])}{' - THE CURRENT ROLLBACK BACKUP' if found[name]['current'] else ''}")
    if not delete:
        say(f"{len(chosen)} old copies, {size_and_photos([found[name] for name in chosen])}; nothing was deleted. After the user agrees: prune --delete NAME...")
        return
    for name in names:
        shutil.rmtree(root / name)
        if found[name]["current"]:
            (root / POINTER).unlink()  # nothing left to go back to
    say(f"deleted {len(names)} old copies, {size_and_photos([found[name] for name in names])}")


# --- the feature preview

def merge_branches(clone: Path, branches, resume: bool = False) -> str:
    """origin/main plus the branches, in order, in a clone kept for this. Nothing is ever pushed."""
    def git(*args) -> str:
        return run("git", "-C", clone, *args)

    if git("status", "--porcelain", "--untracked-files=no"):
        raise DeployError(f"{clone} has unfinished changes: resolve and commit them, then add --continue")
    if resume:
        if git("branch", "--show-current") != "preview":
            raise DeployError(f"{clone} is not on its preview branch: run without --continue")
    else:
        git("fetch", "origin")
        git("checkout", "--no-track", "-B", "preview", "origin/main")
    for branch in branches:
        say(f"merging {branch}")
        try:
            git("merge", "--no-edit", f"origin/{branch}")
        except DeployError as error:
            files = git("diff", "--name-only", "--diff-filter=U")
            if not files:
                raise
            raise AskFirst(f"STOPPED: {branch} conflicts in:\n  " + "\n  ".join(files.splitlines()) +
                           f"\nThe preview was not changed. Resolve them in {clone}, commit (never push), then run the"
                           " same command with --continue") from error
    return git("rev-parse", "HEAD")


def preview_rebuild(clone: Path, root: Path, releases: Path, branches, flags, port: int, trial_port: int,
                    resume: bool = False, quiet: float = QUIET_SECONDS) -> None:
    commit = merge_branches(clone, branches, resume)
    scan = root / "app/frontend/dist/scan-test"
    release = build(clone, commit, releases / f"preview-{commit[:12]}-{stamp()}", flags, scan if scan.is_dir() else None)
    trial(root, release, port, trial_port)
    go_live(root, release, port, quiet)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)

    def command(name: str, text: str, *, root: bool = True, port: bool = True, service: bool = False):
        sub = commands.add_parser(name, help=text, description=text)
        if root:
            sub.add_argument("--root", type=Path, required=True, help="folder with app/, data/ and serve.py")
        if root and port:
            where = sub.add_mutually_exclusive_group(required=True) if service else sub
            where.add_argument("--port", type=int, required=not service, help="the running server's port")
            if service:
                where.add_argument("--service", action="store_true",
                                   help="no port: the systemd service studio-app@<name of the root>, on a Unix socket")
        return sub

    sub = command("build", "make a release folder from a commit", root=False)
    sub.add_argument("--repo", type=Path, required=True)
    sub.add_argument("--ref", required=True)
    sub.add_argument("--out", type=Path, required=True)
    sub.add_argument("--scan-test", type=Path, help="the /scan-test folder, which is not in the repo")
    sub.add_argument("--flag", action="append", default=[], help="VITE_NAME=value; may be repeated")

    sub = command("trial", "try a release on a spare port with a copy of the data", service=True)
    sub.add_argument("--release", type=Path, required=True)
    sub.add_argument("--trial-port", type=int, help="with --port. A service is tried in the folder trial beside the root")

    sub = command("go-live", "back up, swap to a tried release, check it", service=True)
    sub.add_argument("--release", type=Path, required=True)
    sub.add_argument("--quiet", type=float, default=QUIET_SECONDS, help="seconds without writes before the swap")

    sub = command("rollback", "go back to the previous app", service=True)
    sub.add_argument("--restore-data", action="store_true",
                     help="also put back the backed-up library and photos: loses what was added since. Ask the user first")

    sub = command("prune", "list copies of the photos older than 7 days, or delete the ones named", port=False)
    sub.add_argument("--delete", nargs="+", default=[], metavar="NAME",
                     help="names from the list. Permanent: the user must have agreed to each")

    sub = command("check", "check a running server, read-only", root=False)
    sub.add_argument("base", help="for example http://127.0.0.1:8023, or unix:/srv/studio/live/run/app.sock:")
    sub.add_argument("count", type=int, help="how many photos it must list")
    sub.add_argument("--commit")
    sub.add_argument("--no-scan-test", action="store_true")

    sub = command("preview-rebuild", "rebuild the feature preview from origin/main and branches")
    sub.add_argument("branches", nargs="+")
    sub.add_argument("--clone", type=Path, required=True, help="a git clone kept only for this")
    sub.add_argument("--releases", type=Path, required=True, help="where release folders are made")
    sub.add_argument("--trial-port", type=int, required=True)
    sub.add_argument("--flag", action="append", default=[], help="VITE_NAME=value; may be repeated")
    sub.add_argument("--quiet", type=float, default=QUIET_SECONDS)
    sub.add_argument("--continue", dest="resume", action="store_true", help="after resolving a conflict")

    args = parser.parse_args(argv)
    try:
        if args.command == "build":
            build(args.repo, args.ref, args.out, args.flag, args.scan_test)
        elif args.command == "check":
            check(args.base.rstrip("/"), args.count, args.commit, not args.no_scan_test)
        else:
            root = args.root.resolve()
            port = Service(root) if getattr(args, "service", False) else getattr(args, "port", None)
            if args.command == "trial" and (args.trial_port is None) != isinstance(port, Service):
                parser.error("--trial-port goes with --port, not with --service")
            release = args.release.resolve() if "release" in args else None
            if isinstance(port, Service) or args.command == "prune":
                give_up_root(root)
            with locked(root):
                if args.command == "trial" and isinstance(port, Service):
                    trial_service(root, release)
                elif args.command == "trial":
                    trial(root, release, port, args.trial_port)
                elif args.command == "go-live":
                    go_live(root, release, port, args.quiet)
                elif args.command == "rollback":
                    roll_back(root, port, args.restore_data)
                elif args.command == "prune":
                    prune(root, args.delete)
                else:
                    preview_rebuild(args.clone, root, args.releases, args.branches, args.flag, args.port,
                                    args.trial_port, args.resume, args.quiet)
    except DeployError as error:
        print(f"[deploy] {error}", file=sys.stderr)
        return error.code
    return 0


if __name__ == "__main__":
    sys.exit(main())
