"""Add StudyBuddy to Claude Desktop's MCP servers (macOS), so Claude can be your tutor.

Run this from the Terminal app, not from inside Claude:

    make mcp-install                 add it (your existing config is backed up first)
    make mcp-install ARGS=--print    only print the snippet, to add by hand

Claude Desktop keeps its settings in memory and writes the whole config file back when it
quits, which erases changes made while it's open. So if it's running, this waits until you
quit it, then writes the config and reopens Claude Desktop.
"""

import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
PYTHON = REPO / "backend" / ".venv" / "bin" / "python"
CONFIG = Path.home() / "Library" / "Application Support" / "Claude" / "claude_desktop_config.json"
ENTRY = {"command": str(PYTHON), "args": ["-m", "studybuddy.mcp_server"]}


def claude_running() -> bool:
    out = subprocess.run(["ps", "-axo", "comm"], capture_output=True, text=True).stdout
    return any(line.strip().endswith("Claude.app/Contents/MacOS/Claude") for line in out.splitlines())


def installed() -> bool:
    if not CONFIG.exists():
        return False
    return json.loads(CONFIG.read_text()).get("mcpServers", {}).get("studybuddy") == ENTRY


def write_config() -> None:
    config = json.loads(CONFIG.read_text()) if CONFIG.exists() else {}
    if CONFIG.exists():
        backup = CONFIG.with_name(CONFIG.name + ".before-studybuddy")
        shutil.copy2(CONFIG, backup)
        print(f"Backed up your current config to {backup}")
    config.setdefault("mcpServers", {})["studybuddy"] = ENTRY  # everything else is left as it was
    CONFIG.parent.mkdir(parents=True, exist_ok=True)
    tmp = CONFIG.with_name(CONFIG.name + ".tmp")
    tmp.write_text(json.dumps(config, indent=2) + "\n")
    tmp.replace(CONFIG)


def main() -> int:
    if "--print" in sys.argv:
        print(json.dumps({"mcpServers": {"studybuddy": ENTRY}}, indent=2))
        return 0
    if not PYTHON.exists():
        print("Run `make setup` first (the backend's Python environment is missing).")
        return 1

    was_running = claude_running()
    if was_running:
        if installed():
            print("StudyBuddy is in the config. If Claude Desktop doesn't show it, quit and reopen Claude Desktop.")
            return 0
        print("Claude Desktop is open. It would erase this change when it quits, so:")
        print("→ Quit Claude Desktop now (⌘Q in Claude). I'll wait, then add StudyBuddy and reopen it.")
        while claude_running():
            time.sleep(1)
        time.sleep(2)  # give it a moment to finish saving its settings

    if installed():
        print("StudyBuddy is already set up in Claude Desktop.")
    else:
        write_config()
        print("Added StudyBuddy to Claude Desktop.")
    if was_running:
        subprocess.run(["open", "-a", "Claude"])
        print("Reopened Claude Desktop. StudyBuddy should now be listed under Settings → Developer.")
    else:
        print("Open Claude Desktop; StudyBuddy will be listed under Settings → Developer.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
