import subprocess
import sys
import time
import webbrowser
from pathlib import Path

ROOT = Path(__file__).parent
FRONTEND = ROOT / "frontend"
DIST = FRONTEND / "dist"


def build_frontend():
    if not (FRONTEND / "node_modules").exists():
        print("Installing frontend dependencies...")
        subprocess.run(["npm", "install"], cwd=FRONTEND, check=True)
    print("Building frontend...")
    subprocess.run(["npm", "run", "build"], cwd=FRONTEND, check=True)


def main():
    if not DIST.exists() or "--build" in sys.argv:
        build_frontend()
    else:
        print("Using existing frontend build. Run with --build to rebuild.")

    print("\nStarting Product Photo Studio...")
    print("Server: http://localhost:8000")

    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "backend.app:app",
         "--host", "127.0.0.1", "--port", "8000"],
        cwd=str(ROOT),
    )

    time.sleep(2)
    webbrowser.open("http://localhost:8000")
    print("Press Ctrl+C to stop.\n")

    try:
        proc.wait()
    except KeyboardInterrupt:
        proc.terminate()
        print("\nStopped.")


if __name__ == "__main__":
    main()
