from __future__ import annotations

import asyncio
import json
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from time import monotonic
from uuid import uuid4

from fastapi import HTTPException


class ArchiveDirectory:
    """Collect just one directory from the streamed Borg JSON-lines listing."""

    def __init__(self, path: str):
        self.prefix = path.rstrip("/") + "/" if path else ""
        self.entries: dict[str, dict] = {}
        self.pending = b""
        self.invalid = False

    def add_line(self, line: bytes) -> None:
        if not line.strip() or self.invalid:
            return
        try:
            item = json.loads(line)
            if not isinstance(item, dict):
                raise ValueError("JSON object expected")
        except (ValueError, UnicodeError):
            # Drain the child process even when its output is invalid.
            self.invalid = True
            return
        path = str(item.get("path") or "").strip("/")
        if not path.startswith(self.prefix):
            return
        name, separator, _ = path[len(self.prefix):].partition("/")
        if not name or name in {".", ".."}:
            return
        if separator:
            # Borg stores the supplied backup roots with their full archive
            # paths. Ancestors above those roots may only exist implicitly.
            self.entries.setdefault(name, {
                "name": name, "path": self.prefix + name, "type": "directory",
                "size": 0, "mtime": None, "target": None, "mode": None,
                "user": None, "group": None, "uid": None, "gid": None,
            })
            return
        raw_type = str(item.get("type") or "").strip().lower()
        mode = str(item.get("mode") or "").strip() or None
        types = {
            "d": "directory", "dir": "directory", "directory": "directory",
            "f": "file", "-": "file", "file": "file", "regular": "file",
            "l": "symlink", "link": "symlink", "symlink": "symlink",
        }
        try:
            size = max(0, int(item.get("size") or 0))
        except (ValueError, TypeError, OverflowError):
            size = 0
        self.entries[name] = {
            "name": name, "path": path,
            "type": types.get(raw_type or (mode or "")[:1], "other"),
            "size": size, "mtime": item.get("mtime") or item.get("isomtime"),
            "target": item.get("source") or item.get("linktarget") or None,
            "mode": mode,
            "user": str(item["user"]) if item.get("user") is not None else None,
            "group": str(item["group"]) if item.get("group") is not None else None,
            "uid": item.get("uid"), "gid": item.get("gid"),
        }

    def feed(self, stream: str, chunk: bytes) -> bytes:
        if stream != "stdout":
            return chunk
        *lines, self.pending = (self.pending + chunk).split(b"\n")
        for line in lines:
            self.add_line(line)
        return b""

    def finish(self) -> list[dict]:
        self.add_line(self.pending)
        if self.invalid:
            raise ValueError("Borg returned an invalid archive content list")
        return sorted(self.entries.values(), key=lambda entry: (entry["type"] != "directory", entry["name"].casefold()))


@dataclass
class ArchiveBrowseTask:
    key: tuple[int, str, str]
    task: asyncio.Task
    finished_at: float | None = None

    def __post_init__(self):
        self.task.add_done_callback(self._finished)

    def _finished(self, task: asyncio.Task) -> None:
        self.finished_at = monotonic()
        if not task.cancelled():
            task.exception()


_browse_tasks: dict[str, ArchiveBrowseTask] = {}


def _expire_archive_browses() -> None:
    cutoff = monotonic() - 300
    for task_id, entry in list(_browse_tasks.items()):
        if entry.finished_at is not None and entry.finished_at < cutoff:
            del _browse_tasks[task_id]


def start_archive_browse(
    key: tuple[int, str, str], load: Callable[[], Awaitable[dict]],
) -> str:
    _expire_archive_browses()
    active = 0
    for task_id, entry in _browse_tasks.items():
        if entry.task.done():
            continue
        if entry.key == key:
            return task_id
        active += 1
    if active >= 4:
        raise HTTPException(429, "Zu viele laufende Archivabfragen. Bitte versuche es erneut, sobald eine fertig ist.")
    if len(_browse_tasks) >= 16:
        oldest = next(task_id for task_id, entry in _browse_tasks.items() if entry.task.done())
        del _browse_tasks[oldest]
    task_id = uuid4().hex
    _browse_tasks[task_id] = ArchiveBrowseTask(key, asyncio.create_task(load()))
    return task_id


def archive_browse_status(repository_id: int, task_id: str) -> dict:
    _expire_archive_browses()
    entry = _browse_tasks.get(task_id)
    if entry is None or entry.key[0] != repository_id:
        raise HTTPException(404, "Die Archivabfrage ist abgelaufen. Bitte öffne den Ordner erneut.")
    if not entry.task.done():
        return {"status": "pending"}
    return {"status": "complete", "result": entry.task.result()}


async def stop_archive_browses() -> None:
    tasks = [entry.task for entry in _browse_tasks.values()]
    _browse_tasks.clear()
    for task in tasks:
        if not task.done():
            task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)
