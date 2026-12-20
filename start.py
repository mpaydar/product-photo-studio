import subprocess
import sys
import time
import webbrowser


def main():
    print("Starting Product Photo Studio...")
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "backend.app:app", "--host", "127.0.0.1", "--port", "8000"],
        cwd=str(__import__("pathlib").Path(__file__).parent),
    )
    time.sleep(2)
    webbrowser.open("http://localhost:8000")
    print("Server running at http://localhost:8000 — press Ctrl+C to stop")
    try:
        proc.wait()
    except KeyboardInterrupt:
        proc.terminate()


if __name__ == "__main__":
    main()
