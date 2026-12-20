from __future__ import annotations

import hashlib
import json
import tempfile
from contextlib import suppress
from datetime import datetime, timezone
from pathlib import Path

from app.borg_stats import parse_borg_info
from app.config import DATA_DIR, REPOSITORY_ROOT
from app.time_utils import iso_utc
from app.database import SessionLocal
from app.models import Repository
from app.repository_io import bounded_size_scan
import app.size_scan as size_scan

directory_size = size_scan.directory_size

# Only a hint for the UI. A failed scan never overwrites stored values or time.
_stale_sizes: set[int] = set()


def size_is_stale(repository_id: int) -> bool:
    return repository_id in _stale_sizes


# A disposable cache preserves the last good remote measurement across
# restarts without changing the manager schema or the old dashboard metric.
_SIZE_CACHE = DATA_DIR / "repository-sizes"


def _cache_path(repository_id: int) -> Path:
    return _SIZE_CACHE / f"{int(repository_id)}.json"


def _identity(repository: Repository) -> str:
    fields = [iso_utc(repository.created_at), repository.location, repository.external_host_fingerprint]
    return hashlib.sha256(json.dumps(fields).encode()).hexdigest()


def discard_directory_size(repository_id: int) -> None:
    with suppress(OSError):
        _cache_path(repository_id).unlink(missing_ok=True)


def directory_measurement(repository: Repository) -> tuple[int | None, str | None, bool]:
    if repository.storage_path:
        return repository.size_bytes, iso_utc(repository.size_checked_at), False
    if repository.size_checked_at:
        try:
            path = _cache_path(repository.id)
            with path.open(encoding="utf-8") as handle:
                value = json.loads(handle.read(1024))
            if value["identity"] == _identity(repository) and type(value["bytes"]) is int and value["bytes"] >= 0:
                stamp = iso_utc(datetime.fromisoformat(value["at"]))
                stale = stamp != iso_utc(repository.size_checked_at) or not repository.initialized
                return value["bytes"], stamp, stale
        except (OSError, ValueError, TypeError, KeyError, OverflowError):
            pass
    return None, None, False


def _cache_directory_size(repository: Repository, total: int) -> None:
    payload = {"identity": _identity(repository), "bytes": total, "at": repository.size_checked_at.isoformat()}
    with suppress(OSError):
        _SIZE_CACHE.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=_SIZE_CACHE, mode="w", delete=False) as handle:
            tmp = Path(handle.name)
            try:
                json.dump(payload, handle)
                handle.flush()
                tmp.replace(_cache_path(repository.id))
            finally:
                tmp.unlink(missing_ok=True)


def repository_statistics_from_borg_info(output: str) -> dict[str, int | None]:
    stats = parse_borg_info(output).get("repository", {})
    result = {
        "original_size": stats.get("original_size"),
        "compressed_size": stats.get("compressed_size"),
        "deduplicated_size": stats.get("deduplicated_size"),
    }
    if result["deduplicated_size"] is None:
        raise ValueError(
            "Borg hat keine repositoryweite deduplizierte Größe geliefert. "
            "Repository zuerst erfolgreich prüfen und Borg-Version kontrollieren."
        )
    return result


def store_repository_statistics(
    repository_id: int,
    *,
    expected_repository: Repository | None = None,
    filesystem_size: int | None = None,
    original_size: int | None = None,
    compressed_size: int | None = None,
    deduplicated_size: int | None = None,
) -> dict[str, int | None]:
    with SessionLocal() as db:
        repository = db.get(Repository, repository_id)
        if not repository:
            raise LookupError("Repository not found")
        # An SSH probe can outlive a change of endpoint in another tab.
        if expected_repository is not None and _identity(expected_repository) != _identity(repository):
            raise ValueError("Repository wurde während der Größenmessung geändert. Bitte erneut messen.")
        repository.original_size_bytes = None if original_size is None else max(0, int(original_size))
        repository.compressed_size_bytes = None if compressed_size is None else max(0, int(compressed_size))
        repository.deduplicated_size_bytes = None if deduplicated_size is None else max(0, int(deduplicated_size))
        # Existing dashboards use size_bytes as the closest physical/storage value:
        # local filesystem usage for managed repositories, Borg's repository-wide
        # deduplicated compressed data for remote repositories.
        if repository.storage_path and filesystem_size is not None:
            repository.size_bytes = max(0, int(filesystem_size))
        elif deduplicated_size is not None:
            repository.size_bytes = max(0, int(deduplicated_size))
        repository.size_checked_at = datetime.now(timezone.utc)
        db.commit()
        if not repository.storage_path and filesystem_size is not None:
            _cache_directory_size(repository, filesystem_size)
        _stale_sizes.discard(repository_id)
        return {
            "filesystem_size": None if filesystem_size is None else max(0, int(filesystem_size)),
            "original_size": repository.original_size_bytes,
            "compressed_size": repository.compressed_size_bytes,
            "deduplicated_size": repository.deduplicated_size_bytes,
            "size_bytes": repository.size_bytes,
        }


def managed_repository_filesystem_size(repository_id: int) -> int:
    with SessionLocal() as db:
        repository = db.get(Repository, repository_id)
        if not repository:
            raise LookupError("Repository not found")
        if not repository.storage_path:
            raise ValueError("Lokale Größenberechnung ist nur für verwaltete Repositories verfügbar")
        path = Path(repository.storage_path)
    try:
        return bounded_size_scan(size_scan.__file__, REPOSITORY_ROOT, path)
    except (OSError, ValueError):
        _stale_sizes.add(repository_id)
        raise
