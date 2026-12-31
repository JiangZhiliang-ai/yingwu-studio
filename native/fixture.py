"""Run a native shell test in a disposable, self-owned directory."""
from pathlib import Path
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parent
test = Path(sys.argv[1]).resolve()
if test.parent != root or test.name not in {"check.sh", "testClose.sh"}:
    raise SystemExit("Expected a native test script.")
with tempfile.TemporaryDirectory(prefix="窗口验证-", dir=root) as work:
    subprocess.run(["/bin/bash", test, work], cwd=root, check=True)
