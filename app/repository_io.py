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
_MOUNTSTATS = Path("/proc/self/mountstats")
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


def _unescape_mount_field(value: str) -> str:
    return _MOUNT_ESCAPE.sub(lambda m: chr(int(m.group(1), 8)), value)


def kernel_mounts(mountinfo_path: str | Path = _MOUNTINFO) -> list[Mount]:
    """Read mount metadata from procfs without probing any mounted path."""
    lines = Path(mountinfo_path).read_text(encoding="utf-8", errors="surrogateescape").splitlines()
    mounts = []
    for line in lines:
        head, separator, tail = line.partition(" - ")
        before, after = head.split(), tail.split()
        if not separator or len(before) < 6 or len(after) < 2:
            continue
        path = _unescape_mount_field(before[4])
        mounts.append(Mount(before[0], Path(path), after[0], after[1]))
    return mounts


def nfs_mount(path: str | Path) -> Mount | None:
    target = lexical_path(path)
    matches = [mount for mount in kernel_mounts() if mount.path == target or mount.path in target.parents]
    # Later records take precedence for stacked mounts with the same path.
    mount = max(reversed(matches), key=lambda m: len(m.path.parts), default=None)
    return mount if mount and mount.filesystem in {"nfs", "nfs4"} else None


def nfs_server_io_bytes(mount: Mount, mountstats_path: str | Path = _MOUNTSTATS) -> int | None:
    """Return cumulative NFS READ/WRITE payload bytes exchanged with the server."""
    try:
        lines = Path(mountstats_path).read_text(encoding="utf-8", errors="surrogateescape").splitlines()
    except OSError:
        return None

    selected = False
    server_bytes = None
    for line in lines:
        if line.startswith("device "):
            fields = line.split()
            selected = (
                len(fields) >= 8
                and fields[1] == mount.source
                and Path(_unescape_mount_field(fields[4])) == mount.path
                and fields[7] == mount.filesystem
            )
            if selected:
                server_bytes = None
        elif selected and line.lstrip().startswith("bytes:"):
            fields = line.split()
            if len(fields) >= 7 and fields[5].isdigit() and fields[6].isdigit():
                # First four counters are application I/O, which may be cached.
                server_bytes = int(fields[5]) + int(fields[6])
    return server_bytes


class NfsProbeBusy(TimeoutError):
    """The local metadata-worker budget is occupied."""


class NfsTargetChanged(OSError):
    """The mount or repository no longer matches the target admitted for backup."""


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


def probe_nfs(path: str | Path, mount: Mount, *, wait_for_slot: bool = True) -> tuple[int, int, int, bool]:
    """Probe in a child with a deadline. Keep a stuck child counted until it exits.

    A process blocked in a kernel NFS call may ignore even SIGKILL until the
    filesystem recovers. Never wait for that child in the request/scheduler
    thread or keep spawning replacements for the same mount.
    """
    raw = _bounded_child(
        [sys.executable, "-I", "-c", _PROBE_PROGRAM, os.fspath(path)],
        mount.path, _probes, _MAX_NFS_PROBES, PROBE_TIMEOUT_SECONDS, wait_for_slot,
        f"NFS-Dateisystem antwortet nicht rechtzeitig ({mount.path})",
    )
    total, used, free, present = json.loads(raw)
    return total, used, free, present


# Long scans must never consume the probe slots used to supervise running backups.
_scans: dict[Path, _Probe] = {}
SCAN_TIMEOUT_SECONDS = 120.0


def bounded_size_scan(script: str, root: Path, path: Path) -> int:
    mount = nfs_mount(path)
    raw = _bounded_child(
        [sys.executable, "-I", script, str(root), str(path)],
        mount.path if mount else path, _scans, 4, SCAN_TIMEOUT_SECONDS, False,
        "Zeitlimit für die Größenberechnung überschritten",
    )
    if nfs_mount(path) != mount:
        raise NfsTargetChanged("Mount während der Größenberechnung geändert")
    return int(raw)


def _bounded_child(
    argv: list[str], key: Path, slots: dict[Path, _Probe], limit: int,
    timeout: float, wait_for_slot: bool, error: str,
) -> bytes:
    deadline = time.monotonic() + timeout
    with _probe_changed:
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise NfsProbeBusy(f"Repository-Prüfung belegt ({key})")
            for previous_key, probe in list(slots.items()):
                if probe.timed_out and probe.process.poll() is not None:
                    del slots[previous_key]
            active = slots.get(key)
            if active is None:
                if len(slots) >= limit:
                    raise NfsProbeBusy("Zu viele laufende Repository-Prüfungen")
                process = subprocess.Popen(
                    argv,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL,
                )
                active = _Probe(process)
                slots[key] = active
                break
            if active.timed_out:
                raise TimeoutError(error)
            if not wait_for_slot:
                raise NfsProbeBusy(f"Repository-Prüfung belegt ({key})")
            _probe_changed.wait(remaining)

    try:
        remaining = max(0.0, deadline - time.monotonic())
        output, _ = process.communicate(timeout=remaining)
        if process.returncode:
            raise OSError(f"Repository konnte nicht gelesen werden ({key})")
        return output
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
                del slots[key]
            _probe_changed.notify_all()


def sample_nfs_repository(path: str, expected: Mount, *, wait_for_slot: bool = True) -> tuple[int, int, int, bool]:
    """Take one fresh measurement, rejecting a mount change even during I/O."""
    if nfs_mount(path) != expected:
        raise NfsTargetChanged("Der NFS-Mount des Repositorys fehlt oder wurde ausgetauscht")
    sample = probe_nfs(path, expected, wait_for_slot=wait_for_slot)
    if nfs_mount(path) != expected:
        raise NfsTargetChanged("Der NFS-Mount des Repositorys wurde während der Prüfung ausgetauscht")
    return sample


def check_nfs_repository(path: str, expected: Mount, *, wait_for_slot: bool = True) -> tuple[int, int, int]:
    """Verify that a queued or running backup still targets its original mount."""
    total, used, free, present = sample_nfs_repository(path, expected, wait_for_slot=wait_for_slot)
    if not present:
        raise NfsTargetChanged("Das Repository ist auf dem NFS-Mount nicht verfügbar")
    return total, used, free
