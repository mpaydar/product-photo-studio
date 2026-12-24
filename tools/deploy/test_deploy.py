"""Run with: python -m pytest tools/deploy. Real processes, SQLite, rsync and git; a small stand-in for the app."""
import json
import os
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import deploy  # noqa: E402

# Behaves like the app where it matters: WAL, upgrades the database on start, refuses a newer one
SERVE = '''
import http.server, json, os, signal, sqlite3, sys
from pathlib import Path
HERE = Path(__file__).parent
PORT = int(os.environ["PORT"])
APP = json.loads((HERE / "app/backend/app.json").read_text())
db = sqlite3.connect(HERE / "data/library/library.db", check_same_thread=False, isolation_level=None)
db.execute("PRAGMA journal_mode = WAL")
if db.execute("PRAGMA user_version").fetchone()[0] > APP["schema"]:
    sys.exit("made by another version of this app")
db.execute(f"PRAGMA user_version = {APP['schema']}")
(HERE / f"server-{PORT}.pid").write_text(str(os.getpid()))
class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a): super().__init__(*a, directory=str(HERE / "app/frontend/dist"))
    def log_message(self, *a): pass
    def do_GET(self):
        n = db.execute("SELECT COUNT(*) FROM photos").fetchone()[0]
        answers = {"/api/health": {"status": "ok"}, "/api/rules": {"retention_hours": APP.get("hours", 168.0)},
                   "/api/images": {"images": [{}] * (0 if APP.get("loses") else n)}}
        if self.path not in answers:
            return super().do_GET()
        body = json.dumps(answers[self.path]).encode()
        self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers()
        self.wfile.write(body)
def leave(*a):
    if not (HERE / "crash").exists(): db.close()
    os._exit(0)
signal.signal(signal.SIGTERM, leave)
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
'''


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def make_app(app: Path, commit, **settings) -> None:
    dist = app / "frontend/dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "scan-test").mkdir()
    (dist / "scan-test/index.html").write_text("scan")
    (dist / "index.html").write_text('<script src="/assets/index-1.js"></script>')
    (dist / "assets/index-1.js").write_text("1")
    (dist / "favicon.svg").write_text("<svg/>")
    if commit:
        (dist / ".build-commit").write_text(commit + "\n")
    (app / "backend").mkdir()
    (app / "backend/app.json").write_text(json.dumps({"schema": 9, **settings}))


def make_release(folder: Path, commit: str, **settings) -> Path:
    make_app(folder / "app", commit, **settings)
    (folder / "release.json").write_text(json.dumps({"commit": commit}))
    return folder


def add_photo(root: Path, name: str) -> None:
    folder = root / "data/library" / name
    folder.mkdir(parents=True)
    (folder / "photo.jpg").write_bytes(name.encode() * 100)
    db = sqlite3.connect(root / "data/library/library.db")
    with db:
        db.execute("INSERT INTO photos VALUES (?, 'done')", (name,))
    db.close()


@pytest.fixture
def site(tmp_path, monkeypatch):
    monkeypatch.setattr(deploy, "SPARE_BYTES", 0)
    root = tmp_path / "root"
    (root / "data/library").mkdir(parents=True)
    (root / "venv/bin").mkdir(parents=True)
    (root / "venv/bin/python").symlink_to(sys.executable)
    (root / "serve.py").write_text(SERVE)
    make_app(root / "app", "a" * 40)
    db = sqlite3.connect(root / "data/library/library.db")
    db.executescript("CREATE TABLE photos (id TEXT, state TEXT); CREATE TABLE exports (status TEXT);"
                     "PRAGMA user_version = 9;")
    db.close()
    add_photo(root, "one")
    add_photo(root, "two")
    port = free_port()
    deploy.start(root, port)
    yield root, port, f"http://127.0.0.1:{port}"
    deploy.stop(root, port)


def names(root: Path) -> list[str]:
    return sorted(p.name for p in root.iterdir())


def tried(site, tmp_path, commit="b" * 40, **settings) -> Path:
    root, port, _ = site
    release = make_release(tmp_path / f"release-{commit[:4]}", commit, **settings)
    deploy.trial(root, release, port, free_port())
    return release


def test_trial_leaves_the_live_app_alone_and_no_photos_behind(site, tmp_path):
    root, port, base = site
    before, pid = names(root), deploy.running_pid(root, port)
    tried(site, tmp_path, schema=10)
    assert names(root) == before
    assert deploy.running_pid(root, port) == pid
    assert deploy.schema_of(root / "data") == 9
    deploy.check(base, 2, "a" * 40)


def test_failed_trial_cleans_up_and_blocks_go_live(site, tmp_path):
    root, port, _ = site
    before = names(root)
    with pytest.raises(deploy.DeployError, match="retention_hours"):
        tried(site, tmp_path, hours=24)
    assert names(root) == before
    with pytest.raises(deploy.DeployError, match="not passed a trial"):
        deploy.go_live(root, tmp_path / "release-bbbb", port, quiet=0)


def test_go_live_then_rollback_keeps_new_photos(site, tmp_path):
    root, port, base = site
    deploy.go_live(root, tried(site, tmp_path), port, quiet=0.2)
    deploy.check(base, 2, "b" * 40)
    backup = next((root / "backups").iterdir())
    assert deploy.files_in(backup / "data") == deploy.files_in(root / "data")
    add_photo(root, "three")
    deploy.roll_back(root, port)
    deploy.check(base, 3, "a" * 40)
    with pytest.raises(deploy.DeployError, match="missing"):  # nothing further to go back to
        deploy.roll_back(root, port)


def test_photo_added_during_the_quiet_wait_is_in_the_backup(site, tmp_path, monkeypatch):
    root, port, base = site
    release = tried(site, tmp_path)
    monkeypatch.setattr(deploy, "wait_quiet", lambda *a: add_photo(root, "late"))
    deploy.go_live(root, release, port)
    backup = next((root / "backups").iterdir())
    assert "library/late/photo.jpg" in deploy.files_in(backup / "data")
    deploy.check(base, 3, "b" * 40)


def test_server_that_leaves_its_wal_behind_loses_nothing(site, tmp_path):
    root, port, base = site
    (root / "crash").touch()  # exits without closing the database
    release = tried(site, tmp_path)
    add_photo(root, "three")
    deploy.go_live(root, release, port, quiet=0)
    deploy.check(base, 3, "b" * 40)
    backup = next((root / "backups").iterdir())
    with deploy.open_read_only(deploy.database(backup / "data")) as db:
        assert db.execute("SELECT COUNT(*) FROM photos").fetchone()[0] == 3


def test_release_changed_after_its_trial_is_refused(site, tmp_path):
    root, port, _ = site
    release = tried(site, tmp_path)
    (release / "serve.py").write_text(SERVE + "# changed")
    with pytest.raises(deploy.DeployError, match="changed after the trial"):
        deploy.go_live(root, release, port, quiet=0)


def break_after_trial(release: Path, **settings) -> None:
    (release / "app/backend/app.json").write_text(json.dumps({"schema": 9, **settings}))


def test_unhealthy_release_goes_back_by_itself(site, tmp_path):
    root, port, base = site
    release = tried(site, tmp_path)
    break_after_trial(release, loses=True)
    with pytest.raises(deploy.DeployError, match="previous one is running again"):
        deploy.go_live(root, release, port, quiet=0)
    deploy.check(base, 2, "a" * 40)


def test_schema_change_stops_and_asks_then_restores_database_and_files(site, tmp_path):
    root, port, base = site
    deploy.go_live(root, tried(site, tmp_path, schema=10), port, quiet=0)
    add_photo(root, "three")
    shutil.rmtree(root / "data/library/one")  # the new version deleted a file
    pid, before = deploy.running_pid(root, port), names(root)
    with pytest.raises(deploy.AskFirst, match="(?s)would come back.*Ask the user first"):
        deploy.roll_back(root, port)
    assert deploy.running_pid(root, port) == pid and names(root) == before
    deploy.roll_back(root, port, restore_data=True)
    deploy.check(base, 2, "a" * 40)
    assert (root / "data/library/one/photo.jpg").exists()
    kept = next(root.glob("data-after-*"))
    assert (kept / "library/three/photo.jpg").exists()  # set aside, not deleted


def test_unhealthy_release_with_a_new_schema_asks_instead_of_restoring(site, tmp_path):
    root, port, _ = site
    release = tried(site, tmp_path, schema=10)
    break_after_trial(release, schema=10, loses=True)
    with pytest.raises(deploy.AskFirst):
        deploy.go_live(root, release, port, quiet=0)
    assert deploy.schema_of(root / "data") == 10 and not list(root.glob("data-after-*"))


def test_swap_that_fails_halfway_restarts_the_previous_version(site, tmp_path, monkeypatch):
    root, port, base = site
    release = tried(site, tmp_path)
    monkeypatch.setattr(deploy, "check_copy", lambda *a: (_ for _ in ()).throw(deploy.DeployError("differs")))
    with pytest.raises(deploy.DeployError, match="differs"):
        deploy.go_live(root, release, port, quiet=0)
    deploy.check(base, 2, "a" * 40)


def test_busy_photo_blocks_the_swap(site):
    root, _, _ = site
    db = sqlite3.connect(root / "data/library/library.db")
    with db:
        db.execute("INSERT INTO photos VALUES ('busy', 'working')")
    db.close()
    with pytest.raises(deploy.DeployError, match="stayed busy"):
        deploy.wait_quiet(root / "data", 0.1, 0.6)


def test_pid_file_of_another_program_is_not_stopped(tmp_path):
    other = subprocess.Popen(["sleep", "30"])
    try:
        (tmp_path / "server-1.pid").write_text(str(other.pid))
        assert deploy.running_pid(tmp_path, 1) is None
    finally:
        other.kill()
        other.wait()


def old_copy(root: Path, name: str, days: float, photos: int = 1) -> Path:
    stamp = deploy.time.strftime("%Y%m%d-%H%M%S", deploy.time.localtime(deploy.time.time() - days * 86400))
    folder = root / f"{name}-{stamp}"
    (folder / "data/library").mkdir(parents=True)
    db = sqlite3.connect(folder / "data/library/library.db")
    with db:
        db.execute("CREATE TABLE photos (id TEXT)")
        db.executemany("INSERT INTO photos VALUES (?)", [("x",)] * photos)
    db.close()
    return folder


def test_prune_lists_by_default_and_deletes_only_what_is_named(tmp_path, capsys):
    old = old_copy(tmp_path, "backups/before-aaa", 8, photos=3)
    other = old_copy(tmp_path, "data-after-bbb", 30, photos=2)
    new = old_copy(tmp_path, "backups/before-ccc", 6)
    current = old_copy(tmp_path, "backups/before-ddd", 9)
    live = tmp_path / "data"
    live.mkdir()
    (tmp_path / deploy.POINTER).write_text(json.dumps({"backup": current.name}))
    assert deploy.main(["prune", "--root", str(tmp_path)]) == 0
    listed = capsys.readouterr().out
    assert "3 old copies" in listed and "6 photos" in listed and "nothing was deleted" in listed
    assert "CURRENT ROLLBACK" in listed and new.name not in listed
    assert all(folder.exists() for folder in (old, other, new, current))
    # One name that is not listed stops everything
    for wrong in (f"backups/{new.name}", "data", "../elsewhere", str(old)):
        with pytest.raises(deploy.DeployError, match="nothing was deleted"):
            deploy.prune(tmp_path, [f"backups/{old.name}", wrong])
    assert old.exists() and live.exists()
    deploy.prune(tmp_path, [f"backups/{old.name}"])
    assert not old.exists() and other.exists() and new.exists() and current.exists()
    assert (tmp_path / deploy.POINTER).exists()
    deploy.prune(tmp_path, [f"backups/{current.name}"])  # named on purpose
    assert not current.exists() and not (tmp_path / deploy.POINTER).exists()


def test_prune_dates_a_backup_made_by_hand_from_its_files(tmp_path):
    folder = tmp_path / "backups/before-abc1234"
    (folder / "library").mkdir(parents=True)
    (folder / "library/library.db").write_text("not a database")
    assert deploy.old_copies(tmp_path) == {}
    past = deploy.time.time() - 10 * 86400
    os.utime(folder / "library/library.db", (past, past))
    os.utime(folder, (past, past))
    assert deploy.old_copies(tmp_path)["backups/before-abc1234"]["photos"] is None  # unreadable: said, not hidden


def test_server_is_recognised_when_ps_would_cut_its_command_short(site, monkeypatch):
    root, port, _ = site
    monkeypatch.setenv("COLUMNS", "20")
    assert deploy.running_pid(root, port) is not None


# --- the app as a systemd service on a Unix socket

# As SERVE, but where the settings say, and on <root>/run/app.sock
SERVE_SOCKET = SERVE.replace("HERE = Path(__file__).parent", "HERE = Path.cwd()").replace(
    'PORT = int(os.environ["PORT"])\n', "").replace(
    'HERE / "data/library/library.db"', 'Path(os.environ["STUDIO_UPLOAD_DIR"]) / "library/library.db"').replace(
    '(HERE / f"server-{PORT}.pid").write_text(str(os.getpid()))\n', 'if APP.get("crash"): sys.exit(1)\n').replace(
    'http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()', '''
import socketserver
class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True
    def get_request(self): return self.socket.accept()[0], ("", 0)
Path("run/app.sock").unlink(missing_ok=True)
Server("run/app.sock", Handler).serve_forever()
''')

# As systemd for start, stop and show: reads app.env at every start, and restarts what crashes
SYSTEMCTL = '''#!PYTHON
import os, pathlib, signal, subprocess, sys, time
top = pathlib.Path(__file__).parent.parent
verb, name = sys.argv[2], sys.argv[-1]
root, note = top / name.split("@")[1], top / "bin" / name
pid = int(note.read_text()) if note.exists() else 0
def alive():
    try: os.kill(pid, 0); return True
    except ProcessLookupError: return False
assert sys.argv[1] == "--no-ask-password"
if verb == "start":
    settings = dict(line.split("=", 1) for line in (root / "app.env").read_text().split())
    with open(root / "log", "ab") as log:
        note.write_text(str(subprocess.Popen([sys.executable, top / "bin/serve"], cwd=root, stdout=log, stderr=log,
                                             env={**os.environ, **settings}, start_new_session=True).pid))
elif verb == "stop" and pid:
    if alive(): os.kill(pid, signal.SIGTERM)
    while alive(): time.sleep(0.02)
    note.unlink()
elif verb == "show":
    state = "inactive" if not pid else "active" if alive() else "activating"
    print(f"MainPID={pid if state == 'active' else 0}\\nNRestarts={int(state == 'activating')}\\nActiveState={state}")
'''


@pytest.fixture
def service(monkeypatch):
    monkeypatch.setattr(deploy, "SPARE_BYTES", 0)
    top = Path(tempfile.mkdtemp(prefix="studio-", dir="/tmp")).resolve()  # a socket's path must be short
    (top / "bin").mkdir()
    (top / "bin/serve").write_text(SERVE_SOCKET)
    (top / "bin/systemctl").write_text(SYSTEMCTL.replace("PYTHON", sys.executable))
    (top / "bin/systemctl").chmod(0o755)
    monkeypatch.setenv("PATH", f"{top / 'bin'}{os.pathsep}{os.environ['PATH']}")
    root = top / "live"
    for folder in (root, top / "trial"):
        (folder / "run").mkdir(parents=True)
    (top / "trial/data").mkdir()
    (root / "data/library").mkdir(parents=True)
    (root / "app.env").write_text(f"STUDIO_UPLOAD_DIR={root}/data\nSTUDIO_MODEL={top}/models\n")
    make_app(root / "app", "a" * 40)
    db = sqlite3.connect(root / "data/library/library.db")
    db.executescript("CREATE TABLE photos (id TEXT, state TEXT); CREATE TABLE exports (status TEXT);"
                     "PRAGMA user_version = 9;")
    db.close()
    add_photo(root, "one")
    add_photo(root, "two")
    live = deploy.Service(root)
    live.start(20)
    yield root, live
    live.stop()
    deploy.Service(top / "trial").stop()
    shutil.rmtree(top)


def command(name: str, root: Path, *args) -> int:
    return deploy.main([name, "--root", str(root), "--service", *map(str, args)])


def test_service_goes_live_and_back_from_the_command_line(service, tmp_path):
    root, live = service
    release = make_release(tmp_path / "release", "b" * 40)
    pid = live.pid()
    assert command("go-live", root, "--release", release, "--quiet", 0) == 1  # no trial yet
    assert command("trial", root, "--release", release) == 0
    assert live.pid() == pid and list((root.parent / "trial/data").iterdir()) == []
    settings = (root.parent / "trial/app.env").read_text()
    assert f"STUDIO_UPLOAD_DIR={root.parent}/trial/data" in settings and f"={root.parent}/models" in settings
    assert command("go-live", root, "--release", release, "--quiet", 0) == 0
    base = f"unix:{root}/run/app.sock:"
    assert deploy.main(["check", base, "2", "--commit", "b" * 40]) == 0
    add_photo(root, "three")
    assert command("rollback", root) == 0
    deploy.check(base, 3, "a" * 40)


def test_service_that_crashes_at_once_goes_back_by_itself(service, tmp_path):
    root, live = service
    release = make_release(tmp_path / "release", "b" * 40)
    deploy.trial_service(root, release)
    break_after_trial(release, crash=True)
    with pytest.raises(deploy.DeployError, match="previous one is running again"):
        deploy.go_live(root, release, live, quiet=0)
    deploy.check(deploy.base_of(live), 2, "a" * 40)


def test_service_failed_trial_leaves_no_photos_and_blocks_go_live(service, tmp_path):
    root, live = service
    release = make_release(tmp_path / "release", "b" * 40, crash=True)
    with pytest.raises(deploy.DeployError, match="stopped at once"):
        deploy.trial_service(root, release)
    assert deploy.Service(root.parent / "trial").pid() is None
    assert list((root.parent / "trial/data").iterdir()) == []
    with pytest.raises(deploy.DeployError, match="not passed a trial"):
        deploy.go_live(root, release, live, quiet=0)


def test_service_trial_never_touches_data_it_did_not_put_there(service, tmp_path):
    root, _ = service
    release = make_release(tmp_path / "release", "b" * 40)
    kept = root.parent / "trial/data/kept.jpg"
    kept.write_text("someone's")
    with pytest.raises(deploy.DeployError, match="not empty"):
        deploy.trial_service(root, release)
    assert kept.exists()
    with pytest.raises(deploy.DeployError, match="trial's own folder"):
        deploy.trial_service(root.parent / "trial", release)


@pytest.mark.parametrize("line", [
    "STUDIO_UPLOAD_DIR={top}/elsewhere", "STUDIO_UPLOAD_DIR={top}/link", "STUDIO_UPLOAD_DIR={root}/data/../../elsewhere",
    'STUDIO_UPLOAD_DIR="{root}/data"', "STUDIO_UPLOAD_DIR={root}/data\nSTUDIO_UPLOAD_DIR={top}/elsewhere", "OTHER={root}"])
def test_service_trial_refuses_data_outside_its_own_folder(service, tmp_path, line):
    root, live = service
    top = root.parent
    (top / "elsewhere").mkdir()
    (top / "link").symlink_to(root / "data")  # the live library by another name: the trial would open it
    (root / "app.env").write_text(line.format(top=top, root=root) + f"\nSTUDIO_MODEL={top}/models\n")
    with pytest.raises(deploy.DeployError, match="outside|without links|exactly one line"):
        deploy.trial_service(root, make_release(tmp_path / "release", "b" * 40))
    assert list((top / "trial/data").iterdir()) == [] and not (top / "trial/app").exists()
    deploy.check(deploy.base_of(live), 2, "a" * 40)


def test_service_trial_refuses_a_trial_folder_linked_to_the_live_data(service, tmp_path):
    root, _ = service
    data = root.parent / "trial/data"
    data.rmdir()
    data.symlink_to(root / "data")
    with pytest.raises(deploy.DeployError):
        deploy.trial_service(root, make_release(tmp_path / "release", "b" * 40))
    assert (root / "data/library/one/photo.jpg").exists()


def test_service_trial_deletes_its_photos_even_when_systemctl_fails(service, tmp_path, monkeypatch):
    root, live = service
    trial, show = deploy.Service(root.parent / "trial"), deploy.Service.show
    copied = []

    def broken(self):
        if self.name == trial.name and list((trial.socket.parent.parent / "data").iterdir()):
            copied.append(True)
            raise deploy.DeployError("systemctl show failed")
        return show(self)

    monkeypatch.setattr(deploy.Service, "show", broken)
    with pytest.raises(deploy.DeployError, match="show failed"):
        deploy.trial_service(root, make_release(tmp_path / "release", "b" * 40))
    assert copied and list((root.parent / "trial/data").iterdir()) == []
    deploy.check(deploy.base_of(live), 2, "a" * 40)


def test_service_changed_settings_go_live_and_come_back(service, tmp_path):
    root, live = service
    old = (root / "app.env").read_text()
    release = make_release(tmp_path / "release", "b" * 40)
    (release / "app.env").write_text(old + "STUDIO_ITEMS=1\n")
    deploy.trial_service(root, release)
    deploy.go_live(root, release, live, quiet=0)
    assert (root / "app.env").read_text() == old + "STUDIO_ITEMS=1\n"
    deploy.roll_back(root, live)
    assert (root / "app.env").read_text() == old


def test_service_schema_change_asks_then_restores(service, tmp_path):
    root, live = service
    release = make_release(tmp_path / "release", "b" * 40, schema=10)
    deploy.trial_service(root, release)
    deploy.go_live(root, release, live, quiet=0)
    add_photo(root, "three")
    assert command("rollback", root) == deploy.EXIT_ASK
    deploy.check(deploy.base_of(live), 3, "b" * 40)
    assert command("rollback", root, "--restore-data") == 0
    deploy.check(deploy.base_of(live), 2, "a" * 40)


def test_service_and_port_do_not_mix(tmp_path):
    for wrong in (["--port", "1"], ["--service", "--trial-port", "2"], ["--port", "1", "--service"], []):
        with pytest.raises(SystemExit):
            deploy.main(["trial", "--root", str(tmp_path), "--release", str(tmp_path), *wrong])


def test_root_does_file_work_as_the_owner_of_the_folder(tmp_path, monkeypatch):
    calls = []
    for name in ("umask", "chdir", "setgroups", "setegid", "seteuid"):
        monkeypatch.setattr(os, name, lambda value, name=name: calls.append((name, value)))
    monkeypatch.setattr(os, "getuid", lambda: 0)
    owner = tmp_path.stat()
    deploy.give_up_root(tmp_path)
    assert calls[-3:] == [("setgroups", []), ("setegid", owner.st_gid), ("seteuid", owner.st_uid)]
    with pytest.raises(deploy.DeployError, match="belongs to root"):
        deploy.give_up_root(Path("/usr"))


def test_one_deploy_at_a_time(tmp_path):
    with deploy.locked(tmp_path), pytest.raises(deploy.DeployError, match="another deploy"):
        with deploy.locked(tmp_path):
            pass


# --- the feature preview

def git(folder: Path, *args) -> str:
    return subprocess.run(["git", "-C", str(folder), *args], check=True, capture_output=True, text=True).stdout.strip()


@pytest.fixture
def clone(tmp_path, monkeypatch):
    for key in ("AUTHOR", "COMMITTER"):
        monkeypatch.setenv(f"GIT_{key}_NAME", "Test")
        monkeypatch.setenv(f"GIT_{key}_EMAIL", "test@example.invalid")
    origin = tmp_path / "origin"
    subprocess.run(["git", "init", "-q", "-b", "main", str(origin)], check=True)

    def commit(branch, name, text):
        if branch != "main":
            git(origin, "checkout", "-q", "-B", branch, "main")
        (origin / name).write_text(text)
        git(origin, "add", "-A")
        git(origin, "commit", "-qm", f"{branch} {name}")
        git(origin, "checkout", "-q", "main")

    commit("main", "base", "base")
    commit("cloud/a", "a", "a")
    commit("cloud/flags-1", "flags", "one")
    commit("cloud/flags-2", "flags", "two")
    subprocess.run(["git", "clone", "-q", str(origin), str(tmp_path / "clone")], check=True)
    return tmp_path / "clone", origin


def test_preview_merges_in_order_stops_at_a_conflict_and_continues(clone):
    folder, origin = clone
    refs = git(origin, "for-each-ref")
    branches = ["cloud/a", "cloud/flags-1", "cloud/flags-2"]
    with pytest.raises(deploy.AskFirst, match="cloud/flags-2 conflicts in:\n  flags"):
        deploy.merge_branches(folder, branches)
    with pytest.raises(deploy.DeployError, match="unfinished"):
        deploy.merge_branches(folder, branches, resume=True)
    (folder / "flags").write_text("one two")
    git(folder, "commit", "-qam", "resolve")
    assert deploy.merge_branches(folder, branches, resume=True) == git(folder, "rev-parse", "HEAD")
    assert (folder / "a").exists() and (folder / "flags").read_text() == "one two"
    assert git(origin, "for-each-ref") == refs  # nothing pushed


def test_build_passes_only_the_flags_asked_for(tmp_path, monkeypatch, clone):
    folder, _ = clone
    (folder / "frontend").mkdir()
    (folder / "backend").mkdir()
    (folder / "frontend/.nvmrc").write_text("24\n")
    (folder / "backend/x.py").write_text("")
    git(folder, "add", "-A")
    git(folder, "commit", "-qm", "app")
    (folder / "backend/uncommitted.py").write_text("")
    tools = tmp_path / "bin"
    tools.mkdir()
    (tools / "node").write_text("#!/bin/sh\necho v24.1.0\n")
    (tools / "npm").write_text('#!/bin/sh\n[ "$1" = ci ] || { mkdir dist; env | grep ^VITE_ > dist/flags; }\n')
    for tool in tools.iterdir():
        tool.chmod(0o755)
    monkeypatch.setenv("PATH", f"{tools}{os.pathsep}{os.environ['PATH']}")
    monkeypatch.setenv("VITE_LEFTOVER", "1")
    release = deploy.build(folder, "HEAD", tmp_path / "out", ["VITE_GARAGE_PAGE=1"])
    assert (release / "app/frontend/dist/flags").read_text() == "VITE_GARAGE_PAGE=1\n"
    assert deploy.commit_of(release / "app") == git(folder, "rev-parse", "HEAD")
    assert not (release / "app/backend/uncommitted.py").exists()
    (tools / "node").write_text("#!/bin/sh\necho v26.0.0\n")
    with pytest.raises(deploy.DeployError, match="wants 24"):
        deploy.build(folder, "HEAD", tmp_path / "out2")
    assert not list(tmp_path.glob(".build-*"))
