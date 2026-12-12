from __future__ import annotations

import asyncio
import io
import subprocess
import sys
from pathlib import Path

import pytest

from app import repository_io, service, storage_guard
from app.runner import Command, execute


def test_startup_does_not_stat_exact_nfs_mounts(tmp_path, monkeypatch):
    root = tmp_path.resolve()
    target = root / "NAS"
    calls = []
    original = Path.resolve

    def track(path):
        assert path != target
        calls.append(path)
        return original(path)

    monkeypatch.setattr(Path, "resolve", track)
    assert service._access_repository_path(target, root, {target}) == target
    assert not calls
    for other in (root / "local", target / "child", root / "nested" / "repo"):
        service._access_repository_path(other, root, {target, root / "nested" / "repo"})
    assert calls == [root / "local", target / "child", root / "nested" / "repo"]


def test_mount_discovery_never_opens_repository_paths(tmp_path, monkeypatch):
    root = tmp_path / "repositories"
    child = root / "NAS share"
    mountinfo = tmp_path / "mountinfo"
    escaped = str(child).replace(" ", r"\040")
    mountinfo.write_text(
        f"10 1 0:1 / {root} rw - ext4 /dev/test rw\n"
        f"11 10 0:2 / {escaped} rw - nfs4 test:/backups rw\n"
    )

    def unexpected_io(*_args, **_kwargs):
        pytest.fail("Mount discovery touched a repository path")

    with monkeypatch.context() as patch:
        patch.setattr(Path, "resolve", unexpected_io)
        patch.setattr(Path, "iterdir", unexpected_io)
        mounts = storage_guard.mounted_filesystems_below(root, mountinfo)
        match = storage_guard.repository_mount_path(child / "repo", root, mounts=mounts)
    assert mounts == [root, child]
    assert match == child


def test_timed_out_probe_does_not_spawn_replacements_or_block_other_mount(monkeypatch):
    class Child:
        def __init__(self, stalled):
            self.stalled = stalled
            self.returncode = None
            self.stdout = io.BytesIO()
            self.killed = False

        def communicate(self, timeout):
            if self.stalled:
                raise subprocess.TimeoutExpired("metadata-probe", timeout)
            self.returncode = 0
            return b"[100, 25, 75, true]", None

        def kill(self):
            self.killed = True

        def poll(self):
            return self.returncode

    started = []

    def spawn(_arguments, **_kwargs):
        child = Child(not started)
        started.append(child)
        return child

    monkeypatch.setattr(repository_io, "_probes", {})
    monkeypatch.setattr(repository_io.subprocess, "Popen", spawn)
    a = repository_io.Mount("11", Path("/repositories/a"), "nfs4", "test:/a")
    b = repository_io.Mount("12", Path("/repositories/b"), "nfs4", "test:/b")
    with pytest.raises(TimeoutError):
        repository_io.probe_nfs(a.path, a)
    with pytest.raises(TimeoutError):
        repository_io.probe_nfs(a.path / "different-repo", a)
    assert len(started) == 1 and started[0].killed
    assert repository_io.probe_nfs(b.path, b) == (100, 25, 75, True)
    started[0].returncode = -9
    assert repository_io.probe_nfs(a.path, a) == (100, 25, 75, True)


def test_nfs_repository_check_does_not_probe_replacement_mount(monkeypatch):
    mount = repository_io.Mount("11", Path("/repositories/a"), "nfs4", "test:/a")
    monkeypatch.setattr(repository_io, "nfs_mount", lambda _path: None)
    monkeypatch.setattr(repository_io, "probe_nfs", lambda *_args: pytest.fail("probed replacement"))
    with pytest.raises(OSError, match="fehlt oder wurde ausgetauscht"):
        repository_io.check_nfs_repository(str(mount.path / "repo"), mount)


@pytest.mark.asyncio
async def test_managed_nfs_job_aborts_on_sustained_unavailability(monkeypatch):
    mount = repository_io.Mount("11", Path("/repositories/a"), "nfs4", "test:/a")
    target = (str(mount.path / "repo"), mount)
    samples = iter([False, True, False, False])
    seen = []
    messages = []

    class Log:
        def append(self, value):
            messages.append(value)

    def check(path, expected, *, wait_for_slot):
        assert wait_for_slot is False
        assert (path, expected) == target
        healthy = next(samples)
        seen.append(healthy)
        if not healthy:
            raise TimeoutError("NFS-Testziel antwortet nicht")

    monkeypatch.setattr(service, "NFS_BACKUP_POLL_SECONDS", 0.01)
    monkeypatch.setattr(service, "NFS_BACKUP_UNRESPONSIVE_SECONDS", 0.005)
    monkeypatch.setattr(service, "nfs_server_io_bytes", lambda _mount: None)
    monkeypatch.setattr(service, "check_nfs_repository", check)
    abort = asyncio.Event()
    state = {}
    borg_started = asyncio.Event()

    async def on_output(stream, _value):
        if stream == "stdout":
            borg_started.set()

    command = Command(
        [sys.executable, "-c", "import time; print('ready', flush=True); time.sleep(30)"],
        "isolated backup test process",
    )
    job = asyncio.create_task(execute(command, on_output=on_output, abort_event=abort, abort_reason=lambda: state["reason"]))
    try:
        await asyncio.wait_for(borg_started.wait(), timeout=3)
        await asyncio.wait_for(service._monitor_nfs_backup(target, abort, state, Log()), timeout=3)
        code, _, error = await asyncio.wait_for(job, timeout=3)
    finally:
        if not job.done():
            job.cancel()
            await asyncio.gather(job, return_exceptions=True)

    assert seen == [False, True, False, False]
    assert code == 75 and "NFS-Repository nicht verfügbar" in error
    assert len(messages) == 1 and "Borg-Abbruch angefordert" in messages[0]
    assert "Containerstopp" in messages[0] and "Kernel" in messages[0]


def test_mountstats_counts_only_payload_for_the_selected_nfs_mount(tmp_path):
    stats = tmp_path / "mountstats"
    stats.write_text(
        "device nas:/a mounted on /repositories/other with fstype nfs4 statvers=1.1\n"
        "    bytes: 99 99 99 99 1000 2000 99 99\n"
        r"device nas:/a mounted on /repositories/NAS\040share with fstype nfs4 statvers=1.1" "\n"
        "    bytes: 999999 999999 999999 999999 20 30 99 99\n"
        "device nas:/b mounted on /repositories/b with fstype nfs4 statvers=1.1\n"
        "    bytes: 99 99 99 99 9000 9999 99 99\n"
    )
    mount = repository_io.Mount("11", Path("/repositories/NAS share"), "nfs4", "nas:/a")
    assert repository_io.nfs_server_io_bytes(mount, stats) == 50
    assert repository_io.nfs_server_io_bytes(mount, tmp_path / "missing") is None


def test_monitor_probe_distinguishes_active_helper_from_a_timed_out_probe(monkeypatch):
    mount = repository_io.Mount("11", Path("/repositories/a"), "nfs4", "test:/a")
    monkeypatch.setattr(repository_io, "_probes", {mount.path: repository_io._Probe(object())})
    with pytest.raises(repository_io.NfsProbeBusy):
        repository_io.probe_nfs(mount.path / "repo", mount, wait_for_slot=False)


@pytest.mark.parametrize("local_contention", [False, True])
@pytest.mark.asyncio
async def test_running_backup_survives_slow_probes_with_server_io_or_local_contention(monkeypatch, local_contention):
    mount = repository_io.Mount("11", Path("/repositories/a"), "nfs4", "test:/a")
    samples = iter([0, 0, 1000, 2000, 3000, 4000])
    attempts = 0

    def check(_path, _mount, *, wait_for_slot):
        nonlocal attempts
        assert wait_for_slot is False
        attempts += 1
        if attempts > 5:
            raise RuntimeError("probe samples complete")
        if local_contention:
            raise repository_io.NfsProbeBusy("probe slot occupied")
        raise TimeoutError("metadata timeout")

    class Log:
        def append(self, _text):
            pytest.fail("a progressing backup was aborted")

    monkeypatch.setattr(service, "NFS_BACKUP_POLL_SECONDS", 0.01)
    monkeypatch.setattr(service, "NFS_BACKUP_UNRESPONSIVE_SECONDS", 0.005)
    monkeypatch.setattr(service, "nfs_server_io_bytes", lambda _mount: next(samples))
    monkeypatch.setattr(service, "check_nfs_repository", check)
    abort = asyncio.Event()
    state = {}
    with pytest.raises(RuntimeError, match="probe samples complete"):
        await asyncio.wait_for(service._monitor_nfs_backup((str(mount.path), mount), abort, state, Log()), timeout=3)
    assert attempts == 6 and not abort.is_set() and not state


@pytest.mark.asyncio
async def test_running_backup_aborts_without_grace_for_a_replaced_mount(monkeypatch):
    mount = repository_io.Mount("11", Path("/repositories/a"), "nfs4", "test:/a")
    messages = []

    def check(_path, _mount, *, wait_for_slot):
        assert wait_for_slot is False
        raise repository_io.NfsTargetChanged("mount was replaced")

    class Log:
        def append(self, message):
            messages.append(message)

    monkeypatch.setattr(service, "NFS_BACKUP_POLL_SECONDS", 0.01)
    monkeypatch.setattr(service, "nfs_server_io_bytes", lambda _mount: 42)
    monkeypatch.setattr(service, "check_nfs_repository", check)
    abort = asyncio.Event()
    state = {}
    await asyncio.wait_for(service._monitor_nfs_backup((str(mount.path), mount), abort, state, Log()), timeout=3)
    assert abort.is_set() and "mount was replaced" in state["reason"] and len(messages) == 1


def test_single_nfs_sample_checks_mount_and_storage_limit(monkeypatch, tmp_path):
    from types import SimpleNamespace
    mount = repository_io.Mount("42", tmp_path, "nfs4", "test:/")
    calls = []
    repo = SimpleNamespace(storage_path=str(tmp_path / "r"), initialized=True)
    monkeypatch.setattr(service, "nfs_mount", lambda path: mount)
    monkeypatch.setattr(repository_io, "nfs_mount", lambda path: mount)
    monkeypatch.setattr(repository_io, "probe_nfs", lambda *a, **k: calls.append(1) or (100, 98, 2, True))
    monkeypatch.setattr(service, "load_settings", lambda: SimpleNamespace(
        storage_guard_enabled=True, storage_guard_threshold_percent=95))
    selected, guard = service._sample_job_storage(repo, "backup")
    assert selected == mount and guard["guard_blocked"] and calls == [1]
    mounts = iter([mount, None])
    monkeypatch.setattr(repository_io, "nfs_mount", lambda path: next(mounts))
    with pytest.raises(ValueError, match="ausgetauscht"):
        service._sample_job_storage(repo, "backup")


@pytest.mark.asyncio
async def test_job_admission_yields_and_rechecks_after_wait(tmp_path, monkeypatch):
    from threading import Event
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from app.database import Base
    from app.models import Host, Job, Repository, Run

    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(service, "SessionLocal", sessions)
    with sessions.begin() as db:
        db.add(Host(id=1, name="source", username="test", address="localhost"))
        db.add(Repository(id=1, name="sample", location="test", storage_path=str(tmp_path), initialized=True))
        db.add(Job(id=1, name="job", host_id=1, repository_id=1))
    started, release = Event(), Event()

    def sample(*args):
        started.set()
        assert release.wait(3)
        return None, None

    monkeypatch.setattr(service, "_sample_job_storage", sample)
    task = asyncio.create_task(service.queue_job_action(1, "backup"))
    try:
        assert await asyncio.to_thread(started.wait, 2)
        with sessions.begin() as db:
            db.add(Run(job_id=1, action="backup", status="queued"))
    finally:
        release.set()
    with pytest.raises(ValueError, match="already queued"):
        await task
    engine.dispose()
