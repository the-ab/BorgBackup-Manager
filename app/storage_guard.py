from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any, Iterable

from app.repository_io import kernel_mounts, lexical_path, nfs_mount, probe_nfs


def effective_storage_guard(repository: Any, settings: Any) -> tuple[bool, int, str]:
    """Return enabled, threshold and source for a repository storage guard.

    Managed repositories inherit the global guard by default. External
    repositories deliberately default to disabled so an upgrade can never
    start blocking existing remote targets without an explicit per-repository
    opt-in. An explicitly configured external threshold may still inherit the
    global percentage value while activation remains repository-scoped.
    """
    repository_enabled = getattr(repository, "storage_guard_enabled", None)
    repository_threshold = getattr(repository, "storage_guard_threshold_percent", None)
    managed = bool(getattr(repository, "storage_path", None))
    if repository_enabled is None:
        enabled = bool(settings.storage_guard_enabled) if managed else False
        source = "global" if managed else "external-default"
    else:
        enabled = bool(repository_enabled)
        source = "repository"
    threshold = int(repository_threshold or settings.storage_guard_threshold_percent)
    if repository_threshold is not None:
        source = "repository"
    return enabled, max(1, min(100, threshold)), source


def storage_usage(path: str | Path) -> dict[str, int | float]:
    target = Path(path)
    mount = nfs_mount(target)
    if mount:
        total, used, free, _present = probe_nfs(target, mount)
    else:
        usage = shutil.disk_usage(target)
        total, used, free = usage.total, usage.used, usage.free
    return _usage(total, used, free)


def _usage(total: int, used: int, free: int) -> dict[str, int | float]:
    percent = used * 100 / total if total else 100.0
    return {
        "total": int(total),
        "used": int(used),
        "free": int(free),
        "percent": round(percent, 1),
    }


def repository_storage_status(
    repository: Any, settings: Any, *, sample: tuple[int, int, int] | None = None,
) -> dict[str, Any] | None:
    path = getattr(repository, "storage_path", None)
    if not path:
        return None
    enabled, threshold, source = effective_storage_guard(repository, settings)
    usage = storage_usage(path) if sample is None else _usage(*sample)
    return {
        **usage,
        "path": str(Path(path)),
        "guard_enabled": enabled,
        "guard_threshold_percent": threshold,
        "guard_source": source,
        "guard_blocked": enabled and float(usage["percent"]) >= threshold,
    }


def mounted_filesystems_below(root: str | Path, mountinfo_path: str | Path = "/proc/self/mountinfo") -> list[Path]:
    """Return the repository root and every mount point visible below it."""
    root_path = lexical_path(root)
    mounts = {root_path}
    mounts.update(mount.path for mount in kernel_mounts(mountinfo_path) if root_path in mount.path.parents)
    return sorted(mounts, key=lambda item: (len(item.parts), str(item)))


def _matching_mount(path: Path, mounts: Iterable[Path]) -> Path | None:
    candidates = [mount for mount in mounts if path == mount or mount in path.parents]
    return max(candidates, key=lambda item: len(item.parts), default=None)


def repository_mount_path(
    storage_path: str | Path | None, root: str | Path,
    mountinfo_path: str | Path = "/proc/self/mountinfo",
    *, mounts: Iterable[Path] | None = None,
) -> Path | None:
    """Return the most specific visible mount that contains a repository path."""
    if not storage_path:
        return None
    resolved = lexical_path(storage_path)
    available = list(mounts) if mounts is not None else mounted_filesystems_below(root, mountinfo_path)
    return _matching_mount(resolved, available)


def repository_storage_filesystems(
    repositories: Iterable[Any], root: str | Path, settings: Any,
    mountinfo_path: str | Path = "/proc/self/mountinfo",
) -> list[dict[str, Any]]:
    """Describe every repository filesystem and its effective guard rules."""
    mounts = mounted_filesystems_below(root, mountinfo_path)
    rows: dict[Path, dict[str, Any]] = {}
    for mount in mounts:
        try:
            usage = storage_usage(mount)
        except OSError:
            continue
        rows[mount] = {
            "path": str(mount),
            **usage,
            "repositories": [],
            "guard_blocked": False,
            "parallel_limit": int((getattr(settings, "mount_parallel_limits", {}) or {}).get(str(mount), 0)),
        }

    for repository in repositories:
        if not bool(getattr(repository, "enabled", True)):
            continue
        storage_path = getattr(repository, "storage_path", None)
        if not storage_path:
            continue
        resolved = lexical_path(storage_path)
        mount = _matching_mount(resolved, rows)
        if mount is None:
            try:
                usage = storage_usage(resolved)
            except OSError:
                continue
            mount = resolved
            rows[mount] = {
                "path": str(mount),
                **usage,
                "repositories": [],
                "guard_blocked": False,
                "parallel_limit": int((getattr(settings, "mount_parallel_limits", {}) or {}).get(str(mount), 0)),
            }
        enabled, threshold, source = effective_storage_guard(repository, settings)
        blocked = enabled and float(rows[mount]["percent"]) >= threshold
        rows[mount]["repositories"].append({
            "id": int(repository.id),
            "name": str(repository.name),
            "path": str(storage_path),
            "guard_enabled": enabled,
            "guard_threshold_percent": threshold,
            "guard_source": source,
            "guard_blocked": blocked,
        })
        rows[mount]["guard_blocked"] = bool(rows[mount]["guard_blocked"] or blocked)

    # An unassigned mount still uses the global setting for diagnostics.
    for row in rows.values():
        if not row["repositories"]:
            row["guard_enabled"] = bool(settings.storage_guard_enabled)
            row["guard_threshold_percent"] = int(settings.storage_guard_threshold_percent)
            row["guard_source"] = "global"
            row["guard_blocked"] = bool(
                row["guard_enabled"] and float(row["percent"]) >= row["guard_threshold_percent"]
            )
    return sorted(rows.values(), key=lambda item: item["path"])
