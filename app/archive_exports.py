"""Short-lived administrator-owned archive exports on the API event loop."""
from __future__ import annotations

import asyncio
import gzip
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException
from fastapi.responses import FileResponse

from app.config import EXPORT_DIR


EXPORT_LIFETIME = 30 * 60
MAX_EXPORTS = 4


@dataclass
class Export:
    id: str
    owner: int
    repository_id: int
    archive: str
    count: int
    path: Path
    status: str = "running"
    size: int = 0
    error: str = ""
    task: asyncio.Task | None = None
    expiry: asyncio.TimerHandle | None = None

    def public(self) -> dict:
        return {
            "id": self.id, "repository_id": self.repository_id, "archive": self.archive,
            "count": self.count, "status": self.status, "size": self.size, "error": self.error,
        }


_exports: dict[str, Export] = {}


def clean_interrupted_exports() -> None:
    # Only files created by this worker, never arbitrary content of /data/exports.
    for path in EXPORT_DIR.glob(".bbm-export-*.tar.gz"):
        if re.fullmatch(r"\.bbm-export-[a-f0-9]{32}\.tar\.gz", path.name) and not path.is_dir():
            path.unlink(missing_ok=True)


def list_exports(owner: int) -> list[dict]:
    return [entry.public() for entry in _exports.values() if entry.owner == owner]


def get_export(owner: int, export_id: str) -> Export:
    entry = _exports.get(export_id)
    if entry is None or entry.owner != owner:
        raise HTTPException(404, "Export nicht gefunden oder abgelaufen.")
    return entry


def _discard(entry: Export) -> None:
    if entry.expiry:
        entry.expiry.cancel()
    _exports.pop(entry.id, None)
    entry.path.unlink(missing_ok=True)


def _check_archive(path: Path) -> int:
    # Borg can also produce a valid but empty TAR if no requested path matched.
    with gzip.open(path, "rb") as stream:
        header = stream.read(512)
    if len(header) != 512 or not any(header):
        raise HTTPException(400, "Keine der ausgewählten Dateien oder Ordner wurde gefunden.")
    return path.stat().st_size


async def _run(entry: Export, create: Callable[[Path], Awaitable[None]]) -> None:
    try:
        await create(entry.path)
        entry.size = await asyncio.to_thread(_check_archive, entry.path)
        entry.status = "ready"
    except asyncio.CancelledError:
        raise
    except HTTPException as exc:
        entry.error = str(exc.detail) or "Export fehlgeschlagen."
    except Exception:
        entry.error = "Export fehlgeschlagen. Prüfe Repository-Zugriff und freien Speicher im Manager."
    if entry.error:
        entry.status = "failed"
        entry.path.unlink(missing_ok=True)
    entry.expiry = asyncio.get_running_loop().call_later(EXPORT_LIFETIME, _discard, entry)


def start_export(owner: int, repository_id: int, archive: str, count: int,
                 create: Callable[[Path], Awaitable[None]]) -> Export:
    for item in _exports.values():
        if item.status in {"running", "cancelling"} and (item.owner == owner or item.repository_id == repository_id):
            raise HTTPException(409, "Für dieses Konto oder Repository läuft bereits ein Export.")
    if len(_exports) >= MAX_EXPORTS:
        raise HTTPException(429, "Zu viele Exporte. Entferne abgeschlossene Exporte oder warte, bis sie ablaufen.")
    export_id = uuid4().hex
    path = EXPORT_DIR / f".bbm-export-{export_id}.tar.gz"
    entry = Export(export_id, owner, repository_id, archive, count, path)
    _exports[entry.id] = entry
    entry.task = asyncio.create_task(_run(entry, create), name=f"archive-export-{export_id}")
    return entry


def remove_export(entry: Export) -> None:
    if entry.status == "downloading":
        raise HTTPException(409, "Der Download läuft bereits.")
    if entry.task and not entry.task.done():
        if entry.status != "cancelling":
            entry.status = "cancelling"
            entry.task.add_done_callback(lambda _: _discard(entry))
            entry.task.cancel()
    else:
        _discard(entry)


class ExportDownload(FileResponse):
    """Keep the file pinned while sending it, including slow downloads."""

    def __init__(self, entry: Export):
        if entry.status != "ready":
            raise HTTPException(409, "Der Export ist nicht zum Download bereit.")
        safe = re.sub(r"[^A-Za-z0-9._-]+", "-", entry.archive).strip("-.")[:80] or "archive"
        super().__init__(entry.path, filename=f"bbm-export-{safe}.tar.gz", media_type="application/gzip",
                         headers={"Cache-Control": "private, no-store", "X-Accel-Buffering": "no"})
        self.entry = entry
        entry.status = "downloading"
        if entry.expiry:
            entry.expiry.cancel()

    async def __call__(self, scope, receive, send):
        # A partial/range request must not consume the only download.
        complete = False
        try:
            await super().__call__(scope, receive, send)
            complete = not any(name.lower() == b"range" for name, _ in scope["headers"])
        finally:
            if complete:
                _discard(self.entry)
            else:
                self.entry.status = "ready"
                self.entry.expiry = asyncio.get_running_loop().call_later(EXPORT_LIFETIME, _discard, self.entry)


async def stop_exports() -> None:
    entries = [item for item in _exports.values() if item.status != "downloading"]
    for entry in entries:
        remove_export(entry)
    await asyncio.gather(*(item.task for item in entries if item.task), return_exceptions=True)
