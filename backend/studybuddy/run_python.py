"""Running a short Python snippet for the tutor, so every code example in programming notes is
checked by actually running it rather than by reading it.

The snippet runs in a fresh Python process (isolated mode, in an empty temporary folder), with a
time limit; whatever it prints and any traceback come back as text. `stdin` is fed to input().
"""

import subprocess
import sys
import tempfile
from dataclasses import dataclass

TIME_LIMIT = 10  # seconds
MAX_OUTPUT = 20_000  # characters


@dataclass
class Result:
    output: str  # stdout and stderr, interleaved as Python wrote them
    exit_code: int | None  # None: stopped at the time limit


def run(code: str, stdin: str = "") -> Result:
    with tempfile.TemporaryDirectory(prefix="studybuddy-run-") as folder:
        try:
            done = subprocess.run(
                [sys.executable, "-I", "-c", code],
                input=stdin, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, cwd=folder, timeout=TIME_LIMIT,
            )
        except subprocess.TimeoutExpired as e:
            partial = e.stdout.decode(errors="replace") if isinstance(e.stdout, bytes) else (e.stdout or "")
            return Result(output=_cut(partial), exit_code=None)
    return Result(output=_cut(done.stdout), exit_code=done.returncode)


def _cut(text: str) -> str:
    return text if len(text) <= MAX_OUTPUT else text[:MAX_OUTPUT] + "\n… (cut)"


def version() -> str:
    return f"Python {sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"
