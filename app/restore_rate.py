"""On-demand restore throughput. No timer or background sampler on either host."""

from __future__ import annotations

import asyncio
import math
import re
import time
from collections import deque
from contextlib import contextmanager
from threading import Lock


# The existing SSH cancellation watchdog receives one short request per visible
# dialog poll. The extract process is the direct child of the target shell or
# restore planner. Never accept a PID or path from a request, or touch the
# destination filesystem. Shell builtins only, even when /proc is unavailable.
RESTORE_PROBE = r'''
sample_restore() {
  pid=
  other=
  read -r pid other <"/proc/$child_pid/task/$child_pid/children" || :
  case "$pid$other" in ""|*[!0-9]*) return 0 ;; esac
  [ -n "$pid" ] && [ -z "$other" ] || return 0
  while read -r field value; do
    if [ "$field" = "wchar:" ]; then
      printf '\036BBMRATE\t%s\t%s\n' "$1" "$value"
      break
    fi
  done <"/proc/$pid/io"
}

exec 4<&0
parent_pid=$$
(
  # Use the shell builtin read instead of spawning cat. A separate cat process
  # would survive when only the watchdog subshell is stopped after a successful
  # command and keep the SSH/stdout pipes open indefinitely.
  while read -r request seq <&4; do
    case "$request:$seq" in
      RATE:*[!0-9]*|RATE:) ;;
      RATE:*) sample_restore "$seq" 2>/dev/null || : ;;
    esac
  done
  kill -HUP "$parent_pid" 2>/dev/null || true
) &
watchdog_pid=$!
exec 4<&-
'''

_PREFIX = b"\x1eBBMRATE\t"
_FRAME = re.compile(rb"\x1eBBMRATE\t([0-9]{1,20})\t([0-9]{1,20})\n")
_WINDOW = 10.0
_MAX_GAP = 5.0
_MIN_INTERVAL = 1.0


class RestoreMeter:
    """One bounded sample window per extraction, shared by all viewers.

    The API runs in worker threads. Only the runner's event loop may touch
    its SSH stream. No request waits on remote I/O or queues a second probe.
    """

    def __init__(self) -> None:
        self._lock = Lock()
        self._samples: deque[tuple[float, int]] = deque(maxlen=16)
        self._current: float | None = None
        self._smooth: float | None = None
        self._sequence = 0
        self._sent = -math.inf
        self._pending = False
        self._writer: asyncio.StreamWriter | None = None
        self._carry = b""

    def bind(self, writer: asyncio.StreamWriter) -> None:
        with self._lock:
            self._loop = asyncio.get_running_loop()
            self._writer = writer

    def close(self) -> None:
        with self._lock:
            self._writer = None
            self._pending = False

    def _send(self, sequence: int) -> None:
        with self._lock:
            writer = self._writer
            if writer is None or not self._pending or sequence != self._sequence:
                return
            try:
                if not writer.is_closing() and not writer.transport.get_write_buffer_size():
                    writer.write(b"RATE " + str(sequence).encode("ascii") + b"\n")
            except (OSError, RuntimeError):
                # The job can be cancelled or finish between poll and write.
                pass

    def poll(self, progress: dict) -> None:
        """Return the last fresh result and request the next one without waiting."""
        with self._lock:
            now = time.monotonic()
            if self._writer is None:
                return
            if self._samples and now - self._samples[-1][0] > _MAX_GAP:
                self._reset()
            if now - self._sent >= (_MAX_GAP if self._pending else _MIN_INTERVAL):
                self._sent = now
                self._pending = True
                self._sequence += 1
                try:
                    self._loop.call_soon_threadsafe(self._send, self._sequence)
                except RuntimeError:
                    return
            if self._current is not None:
                progress["current_bytes_per_second"] = self._current
                total = progress["total_bytes"]
                if total:
                    left = max(0, total - progress["processed_bytes"])
                    progress["eta_seconds"] = (
                        round(left / self._smooth) if self._current and self._smooth else None
                    )

    def _reset(self) -> None:
        self._samples.clear()
        self._current = self._smooth = None

    def _receive(self, sequence: int, counter: int) -> None:
        with self._lock:
            if not self._pending or sequence != self._sequence:
                return
            self._pending = False
            now = time.monotonic()
            if now - self._sent > _MAX_GAP:
                self._reset()
                return
            if self._samples:
                previous, value = self._samples[-1]
                if not 0 < now - previous <= _MAX_GAP or counter < value:
                    self._reset()
            self._samples.append((now, counter))
            if len(self._samples) < 2:
                return

            # Interpolate the window boundary for irregular browser polling.
            cutoff = now - _WINDOW
            while self._samples[1][0] <= cutoff:
                self._samples.popleft()
            start, first = self._samples[0]
            delta = counter - first
            if start < cutoff:
                second, value = self._samples[1]
                delta -= (value - first) * (cutoff - start) / (second - start)
                start = cutoff
            self._current = delta / (now - start)
            if not self._smooth or not self._current:
                self._smooth = self._current
            else:
                weight = 1 - math.exp(-(now - previous) / 30)
                self._smooth += weight * (self._current - self._smooth)

    def feed(self, chunk: bytes) -> bytes:
        """Strip probe replies on stdout, independent of Borg JSON on stderr."""
        data = self._carry + chunk
        self._carry = b""
        marker = data.rfind(b"\x1e")
        if marker >= 0 and len(data) - marker <= 52 and b"\n" not in data[marker:]:
            self._carry = data[marker:]
            data = data[:marker]
        if _PREFIX not in data:
            return data
        for match in _FRAME.finditer(data):
            self._receive(int(match[1]), int(match[2]))
        return _FRAME.sub(b"", data)


_meters: dict[int, RestoreMeter] = {}
_lock = Lock()


@contextmanager
def publish_meter(run_id: int, meter: RestoreMeter | None):
    if meter is None:
        yield
        return
    with _lock:
        _meters[run_id] = meter
    try:
        yield
    finally:
        with _lock:
            _meters.pop(run_id, None)
        meter.close()


def sample_restore_rate(run_id: int, progress: dict) -> None:
    if progress["phase"] != "restoring" or not progress["processed_files"]:
        return
    with _lock:
        meter = _meters.get(run_id)
    if meter is not None:
        meter.poll(progress)
