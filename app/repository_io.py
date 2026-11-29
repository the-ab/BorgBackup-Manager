"""Keep repository metadata I/O on hard NFS mounts out of the manager process."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path


_MOUNT_ESCAPE = re.compile(r"\\([0-7]{3})")
_MOUNTINFO = Path("/proc/self/mountinfo")
PROBE_TIMEOUT_SECONDS = 2.0
_MAX_NFS_PROBES = 8


@dataclass(frozen=True)
class Mount:
    mount_id: str
    path: Path
    filesystem: str
    source: str


def lexical_path(value: str | Path) -> Path:
    """Normalize a configured path without following symlinks or touching disk."""
    return Path(os.path.abspath(value))


def kernel_mounts(mountinfo_path: str | Path = _MOUNTINFO) -> list[Mount]:
    """Read mount metadata from procfs without probing any mounted path."""
    lines = Path(mountinfo_path).read_text(encoding="utf-8", errors="surrogateescape").splitlines()
    mounts = []
    for line in lines:
        head, separator, tail = line.partition(" - ")
        before, after = head.split(), tail.split()
        if not separator or len(before) < 6 or len(after) < 2:
            continue
        path = _MOUNT_ESCAPE.sub(lambda m: chr(int(m.group(1), 8)), before[4])
        mounts.append(Mount(before[0], Path(path), after[0], after[1]))
    return mounts


def nfs_mount(path: str | Path) -> Mount | None:
    target = lexical_path(path)
    matches = [mount for mount in kernel_mounts() if mount.path == target or mount.path in target.parents]
    # Later records take precedence for stacked mounts with the same path.
    mount = max(reversed(matches), key=lambda m: len(m.path.parts), default=None)
    return mount if mount and mount.filesystem in {"nfs", "nfs4"} else None


@dataclass
class _Probe:
    process: subprocess.Popen
    timed_out: bool = False


_probe_changed = threading.Condition()
_probes: dict[Path, _Probe] = {}

# The helper only reports metadata. Usage is sampled before presence so that a
# cached NFS path lookup alone cannot report a disconnected mount as healthy.
_PROBE_PROGRAM = """
import json, shutil, sys
from pathlib import Path

path = Path(sys.argv[1])
usage = shutil.disk_usage(path)
present = path.is_dir() and not path.is_symlink() and (path / "config").is_file()
print(json.dumps([usage.total, usage.used, usage.free, present]))
"""


def probe_nfs(path: str | Path, mount: Mount) -> tuple[int, int, int, bool]:
    """Probe in a child with a deadline. Keep a stuck child counted until it exits.

    A process blocked in a kernel NFS call may ignore even SIGKILL until the
    filesystem recovers. Never wait for that child in the request/scheduler
    thread or keep spawning replacements for the same mount.
    """
    deadline = time.monotonic() + PROBE_TIMEOUT_SECONDS
    error = f"NFS-Dateisystem antwortet nicht rechtzeitig ({mount.path})"
    with _probe_changed:
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError(error)
            for key, probe in list(_probes.items()):
                if probe.timed_out and probe.process.poll() is not None:
                    del _probes[key]
            active = _probes.get(mount.path)
            if active is None:
                if len(_probes) >= _MAX_NFS_PROBES:
                    raise OSError("Zu viele laufende NFS-Prüfungen")
                process = subprocess.Popen(
                    [sys.executable, "-I", "-c", _PROBE_PROGRAM, os.fspath(path)],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL,
                )
                active = _Probe(process)
                _probes[mount.path] = active
                break
            if active.timed_out:
                raise TimeoutError(error)
            _probe_changed.wait(remaining)

    try:
        remaining = max(0.0, deadline - time.monotonic())
        output, _ = process.communicate(timeout=remaining)
        if process.returncode:
            raise OSError(f"NFS-Repository konnte nicht gelesen werden ({path})")
        total, used, free, present = json.loads(output)
        return total, used, free, present
    except subprocess.TimeoutExpired as exc:
        try:
            process.kill()
        except ProcessLookupError:
            pass
        raise TimeoutError(error) from exc
    finally:
        if process.stdout is not None:
            process.stdout.close()
        with _probe_changed:
            if process.poll() is None:
                active.timed_out = True
            else:
                del _probes[mount.path]
            _probe_changed.notify_all()


def check_nfs_repository(path: str, expected: Mount) -> None:
    """Verify that a queued or running backup still targets its original mount."""
    if nfs_mount(path) != expected:
        raise OSError("Der NFS-Mount des Repositorys fehlt oder wurde ausgetauscht")
    if not probe_nfs(path, expected)[3]:
        raise OSError("Das Repository ist auf dem NFS-Mount nicht verfügbar")
    if nfs_mount(path) != expected:
        raise OSError("Der NFS-Mount des Repositorys wurde während der Prüfung ausgetauscht")
