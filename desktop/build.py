"""Bundle the production dashboard in a Windows x64 GUI executable."""

import hashlib
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
DIST = HERE.parent / "dist"
HTML = DIST / "index.html"
EXE = DIST / "Optisense.exe"


def verify(executable: Path) -> None:
    data = executable.read_bytes()
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    if data[pe : pe + 6] != b"PE\0\0\x64\x86" or struct.unpack_from("<H", data, pe + 24 + 68)[0] != 2:
        raise SystemExit("Expected a Windows x64 GUI executable")
    if HTML.stat().st_size == 0 or HTML.read_bytes() not in data:
        raise SystemExit("Missing or corrupt embedded dashboard")


def main() -> None:
    if not HTML.is_file():
        raise SystemExit("Run npm run build from the project root first")
    with TemporaryDirectory(dir=DIST) as stage:
        for path in (HTML, HERE / "app.rc", HERE / "app.manifest", HERE / "optisense.ico", HERE / "launcher.c"):
            shutil.copyfile(path, Path(stage) / path.name)
        subprocess.run(
            [
                sys.executable, "-m", "ziglang", "cc", "-target", "x86_64-windows-gnu",
                "-Os", "-s", "-Wall", "-Wextra", "-Wl,--subsystem,windows", "launcher.c", "app.rc",
                "-lshlwapi", "-lshell32", "-luser32", "-o", EXE.name,
            ],
            cwd=stage,
            check=True,
        )
        artifact = Path(stage) / EXE.name
        verify(artifact)
        os.replace(artifact, EXE)
    print(f"{hashlib.sha256(EXE.read_bytes()).hexdigest()}  {EXE.name}")


if __name__ == "__main__":
    main()
