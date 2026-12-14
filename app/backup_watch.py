"""Per-run evidence for long-running Borg creates. All deadlines use monotonic time."""
from __future__ import annotations

import asyncio
import re
import shlex
import time
from dataclasses import dataclass
from threading import Lock

# Run beside the actual Borg executable on the source device. exec preserves
# the PID and the existing process group / cancellation channel. The sampler
# writes only counters to stdout, separate from Borg's --progress on stderr.
# Unsupported clients still run Borg, with warning-only stall detection.
_SAMPLER = r"""
import os, sys, time
pid = int(sys.argv[1])
root = "/proc/%d/" % pid
while os.getppid() == pid:
    with open(root + "stat") as f:
        fields = f.read().rsplit(") ", 1)[1].split()
    with open(root + "io") as f:
        io = dict(line.split() for line in f)
    state = fields[0]
    if state == "S":
        # A sleeping client can be waiting on an active repository, e.g.
        # during commit. Do not infer a hang from that client alone.
        with open(root + "task/%d/children" % pid) as f:
            if set(f.read().split()) - {str(os.getpid())}:
                state = "?"
    if os.getppid() != pid:
        break
    frame = "\036BBMIO\t%s\t%s\t%s\t%d\n" % (
        state, io["rchar:"], io["wchar:"], int(fields[11]) + int(fields[12]))
    os.write(1, frame.encode("ascii"))
    for _ in range(5):
        time.sleep(1)
        if os.getppid() != pid:
            sys.exit(0)
"""


def monitored_create(argv: list[str]) -> list[str]:
    script = (
        'if [ -r /proc/self/io ] && command -v python3 >/dev/null 2>&1; then\n'
        f'  python3 -S -c {shlex.quote(_SAMPLER)} "$$" </dev/null 2>/dev/null &\n'
        'fi\nexec "$@"'
    )
    return ["sh", "-c", script, "--", *argv]


@dataclass(frozen=True)
class BackupPolicy:
    enabled: bool
    warn_minutes: int
    abort_minutes: int
    max_minutes: int


_FRAME = re.compile(rb"\x1eBBMIO\t([A-Za-z?])\t(\d{1,20})\t(\d{1,20})\t(\d{1,20})\n")
_MAX_GAP = 15
_live: dict[int, dict] = {}
_lock = Lock()


def get_run_watch(run_id: int) -> dict | None:
    with _lock:
        item = _live.get(run_id)
        return dict(item) if item else None


def clear_run_watch(run_id: int) -> None:
    with _lock:
        _live.pop(run_id, None)


class BackupWatch:
    def __init__(self, policy: BackupPolicy):
        self.policy = policy
        self.started = self.last_activity = time.monotonic()
        self.progress = (0, 0, 0, 0)
        self.counters: tuple[int, ...] | None = None
        self.sample_time: float | None = None
        self.idle_since: float | None = None
        self.was_waiting = False
        self.carry = b""
        self.warned = False
        self.seen_activity = False

    def activity(self):
        self.last_activity = time.monotonic()
        self.seen_activity = True
        self.idle_since = None

    def observe(self, progress):
        values = (progress.original_bytes, progress.compressed_bytes,
                  progress.deduplicated_bytes, progress.files)
        peaks = tuple(map(max, self.progress, values))
        if peaks != self.progress:
            self.progress = peaks
            self.activity()

    def _sample(self, match):
        now = time.monotonic()
        state, *values = match.groups()
        counters = tuple(map(int, values))
        # Never bridge a telemetry outage, counter reset, or busy CPU.
        if self.counters and any(a > b for a, b in zip(counters[:2], self.counters[:2])):
            self.activity()
        waiting = state in (b"D", b"T", b"S")
        if (not waiting or not self.was_waiting or self.sample_time is None
                or now - self.sample_time > _MAX_GAP or counters != self.counters):
            self.idle_since = None
        elif self.idle_since is None:
            self.idle_since = self.sample_time
        self.was_waiting = waiting
        self.counters, self.sample_time = counters, now
        return b""

    def feed(self, chunk: bytes) -> bytes:
        data, self.carry = self.carry + chunk, b""
        if b"\x1e" not in data:
            return data
        start = data.rfind(b"\x1e", -96)
        if start >= 0 and b"\n" not in data[start:]:
            self.carry, data = data[start:], data[:start]
        return _FRAME.sub(self._sample, data)

    def evaluate(self, now: float) -> tuple[dict, str | None]:
        policy = self.policy
        idle = int(now - self.last_activity)
        fresh = self.sample_time is not None and now - self.sample_time <= _MAX_GAP
        warning = policy.enabled and idle >= policy.warn_minutes * 60
        confirmed = (
            warning and idle >= policy.abort_minutes * 60 and fresh
            and self.idle_since is not None
            and now - self.idle_since >= (policy.abort_minutes - policy.warn_minutes) * 60
        )
        reason = None
        if confirmed:
            reason = (f"Stillstand bestätigt. Seit {idle // 60} Minuten kein Backup-Fortschritt. "
                      "Wiederholte Prozessmessungen ohne E/A- oder CPU-Aktivität.")
        return dict(enabled=policy.enabled, warning=warning, process_visible=fresh,
                    last_activity_seconds=idle if self.seen_activity else None,
                    elapsed_seconds=int(now - self.started), max_minutes=policy.max_minutes), reason

    async def monitor(self, run_id, abort_event, abort_state, log_writer):
        while not abort_event.is_set():
            snapshot, reason = self.evaluate(time.monotonic())
            with _lock:
                _live[run_id] = snapshot
            if snapshot["warning"] and not self.warned:
                log_writer.append(
                    f"\nSTILLSTANDSPRÜFUNG: Seit {self.policy.warn_minutes} Minuten kein "
                    "messbarer Fortschritt. Prozessaktivität wird geprüft.\n"
                )
            elif self.warned and not snapshot["warning"]:
                log_writer.append("\nSTILLSTANDSPRÜFUNG: Backup macht wieder Fortschritt.\n")
            self.warned = snapshot["warning"]
            if reason:
                abort_state["reason"] = reason
                log_writer.append(f"\nABBRUCH: {reason}\n")
                abort_event.set()
                return
            await asyncio.sleep(2)
