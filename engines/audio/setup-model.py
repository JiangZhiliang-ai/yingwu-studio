"""Stage pinned faster-whisper-small data, never writing to external caches."""

import argparse
import hashlib
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

REVISION = "536b0662742c02347bc0e980a01041f333bce120"
MODEL_DIR = Path(__file__).resolve().parent / "model"
BASE_URL = f"https://huggingface.co/Systran/faster-whisper-small/resolve/{REVISION}/"
# Byte lengths and SHA-256 of the installed snapshot, including data files.
FILES = {
    "config.json": (2370, "b55496ac7940a7ae47d2c01eab40edfd8701feec1229d9cce3b40014383fb828"),
    "model.bin": (483546902, "3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671"),
    "tokenizer.json": (2203239, "fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab"),
    "vocabulary.txt": (459861, "34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913"),
}


def valid(path, name):
    size, expected = FILES[name]
    try:
        if not path.is_file() or path.stat().st_size != size:
            return False
        digest = hashlib.sha256()
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
        return digest.hexdigest() == expected
    except OSError:
        return False


def cached_snapshots():
    default = Path.home() / ".cache" / "huggingface"
    roots = [
        os.environ.get("HF_HUB_CACHE"),
        os.environ.get("HUGGINGFACE_HUB_CACHE"),
        Path(os.environ.get("HF_HOME") or default).expanduser() / "hub",
        default / "hub",
    ]
    for root in dict.fromkeys(Path(r).expanduser() for r in roots if r):
        yield root / "models--Systran--faster-whisper-small" / "snapshots" / REVISION


def acquire(name, stage):
    for snapshot in cached_snapshots():
        candidate = snapshot / name
        if valid(candidate, name):
            shutil.copyfile(candidate, stage)
            break
    else:
        if os.environ.get("HF_HUB_OFFLINE", "").lower() in {"1", "true", "yes", "on"}:
            raise SystemExit(f"离线模式缺少可验证的模型文件  {name}")
        subprocess.run([
            "curl", "-q", "-fsSL", "--proto", "=https", "--proto-redir", "=https",
            "--connect-timeout", "20", "--max-time", "900", "--retry", "3",
            "--max-filesize", str(FILES[name][0]), "-o", str(stage), BASE_URL + name,
        ], check=True)
    if not valid(stage, name):
        raise SystemExit(f"模型文件校验未通过  {name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify-only", action="store_true", help="只校验已有模型，不下载、不写入")
    args = parser.parse_args()
    missing = [name for name in FILES if not valid(MODEL_DIR / name, name)]
    if missing:
        if args.verify_only:
            raise SystemExit("缺失或校验错误  " + ", ".join(missing))
        if MODEL_DIR.is_symlink():
            raise SystemExit("请将语音模型目录设为项目内的普通目录")
        MODEL_DIR.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=MODEL_DIR, prefix=".setup-") as work:
            for name in missing:
                acquire(name, Path(work) / name)
            # Publish only once all staged downloads pass verification.
            for name in missing:
                os.replace(Path(work) / name, MODEL_DIR / name)
    print(f"faster-whisper-small  {REVISION}  4 个文件校验通过")


if __name__ == "__main__":
    main()
