"""StudyBuddy as an always-on background service (a macOS LaunchAgent), so the app is there
whenever you open it: on http://localhost:8765, started at login and started again if it stops.

    make app-install     build the app, then install and start the service
    make app-update      after code changes: build again and restart
    make app-restart     restart it
    make app-status      is it running? (and the last lines of its log)
    make app-uninstall   stop it and remove it

It runs scripts/serve.sh from this folder; its output goes to data/logs/server.log.
"""

import plistlib
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
LABEL = "local.studybuddy.server"
PLIST = Path.home() / "Library" / "LaunchAgents" / f"{LABEL}.plist"
LOG = REPO / "data" / "logs" / "server.log"
PORT = 8765
URL = f"http://localhost:{PORT}"
DOMAIN = f"gui/{subprocess.run(['id', '-u'], capture_output=True, text=True).stdout.strip()}"


def launchctl(*args: str, check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(["launchctl", *args], capture_output=True, text=True, check=check)


def loaded() -> bool:
    return launchctl("print", f"{DOMAIN}/{LABEL}", check=False).returncode == 0


def answering(timeout: float = 1.0) -> bool:
    try:
        with urllib.request.urlopen(f"{URL}/api/semesters", timeout=timeout) as r:
            return r.status == 200
    except OSError:
        return False


def wait_until_up(seconds: int = 30) -> bool:
    for _ in range(seconds * 2):
        if answering():
            return True
        time.sleep(0.5)
    return False


def install() -> None:
    LOG.parent.mkdir(parents=True, exist_ok=True)
    plist = {
        "Label": LABEL,
        "ProgramArguments": ["/bin/bash", str(REPO / "scripts" / "serve.sh")],
        "WorkingDirectory": str(REPO),
        "RunAtLoad": True,  # at login
        "KeepAlive": True,  # and again whenever it stops
        "ThrottleInterval": 10,  # not more often than every 10 s if it keeps failing
        "StandardOutPath": str(LOG),
        "StandardErrorPath": str(LOG),
        "EnvironmentVariables": {
            "PATH": "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin",
            "STUDYBUDDY_APP_URL": URL,  # links the tutor writes point here
        },
    }
    if loaded():
        launchctl("bootout", f"{DOMAIN}/{LABEL}", check=False)
    PLIST.parent.mkdir(parents=True, exist_ok=True)
    with PLIST.open("wb") as f:
        plistlib.dump(plist, f)
    launchctl("bootstrap", DOMAIN, str(PLIST))
    print(f"Installed {PLIST}")
    print(f"StudyBuddy is starting on {URL} …" if not wait_until_up() else f"StudyBuddy is running on {URL}")


def uninstall() -> None:
    if loaded():
        launchctl("bootout", f"{DOMAIN}/{LABEL}", check=False)
    PLIST.unlink(missing_ok=True)
    print("Stopped and removed the StudyBuddy service.")


def restart() -> None:
    if not loaded():
        sys.exit("The service isn't installed: run make app-install")
    launchctl("kickstart", "-k", f"{DOMAIN}/{LABEL}")
    print(f"Restarted: running on {URL}" if wait_until_up() else f"Restarted, but {URL} isn't answering yet: see make app-status")


def status() -> None:
    if not loaded():
        print("Not installed (make app-install).")
        return
    info = launchctl("print", f"{DOMAIN}/{LABEL}").stdout
    pid = next((line.split("=")[1].strip() for line in info.splitlines() if line.strip().startswith("pid =")), None)
    runs = next((line.split("=")[1].strip() for line in info.splitlines() if line.strip().startswith("runs =")), "?")
    print(f"Installed. Process: {pid or 'not running'} · started {runs} time(s) since login")
    print(f"{URL}: {'answering' if answering() else 'NOT answering'}")
    if LOG.exists():
        print(f"\nLast lines of {LOG.relative_to(REPO)}:")
        print("\n".join(LOG.read_text(errors="replace").splitlines()[-12:]))


if __name__ == "__main__":
    commands = {"install": install, "uninstall": uninstall, "restart": restart, "status": status}
    if len(sys.argv) != 2 or sys.argv[1] not in commands:
        sys.exit(__doc__)
    commands[sys.argv[1]]()
