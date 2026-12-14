from __future__ import annotations

import asyncio
import subprocess
import sys
from types import SimpleNamespace

import pytest

from app import backup_watch as bw
from app import runner
from app.borg_progress import BorgCreateProgress
from app.schemas import JobIn, validate_create_options


DEFAULT = bw.BackupPolicy(True, 30, 60, 0)


@pytest.fixture
def clock(monkeypatch):
    sim = SimpleNamespace(now=0)
    monkeypatch.setattr(bw, "time", SimpleNamespace(monotonic=lambda: sim.now))
    return sim


def sample(state="S", read=10, written=20, cpu=30):
    return f"\036BBMIO\t{state}\t{read}\t{written}\t{cpu}\n".encode()


def test_defaults_and_job_round_trip():
    original = JobIn(name="job", host_id=1, repository_id=1, source_paths=["/srv"],
                     create_options={"list_files": False})
    options = original.create_options
    assert options == validate_create_options({"list_files": False})
    assert options["stall_monitor"] is True
    assert options["stall_warn_minutes"] == 30
    assert options["stall_abort_minutes"] == 60
    assert options["max_runtime_minutes"] == 0
    options.update(stall_monitor=False, stall_warn_minutes=7, stall_abort_minutes=90,
                   max_runtime_minutes=14400)
    assert JobIn.model_validate_json(original.model_dump_json()).create_options == options


@pytest.mark.parametrize("options", [
    {"stall_monitor": 1}, {"stall_warn_minutes": False}, {"stall_abort_minutes": 60.5},
    {"stall_warn_minutes": 0}, {"stall_abort_minutes": 30}, {"stall_warn_minutes": 61},
    {"max_runtime_minutes": -1}, {"max_runtime_minutes": 525601}, {"max_runtime_minutes": "10"},
])
def test_bad_limits(options):
    with pytest.raises(ValueError):
        validate_create_options(options)


@pytest.mark.parametrize("state", ["S", "D", "T"])
def test_warning_then_controlled_abort_only_after_confirmation(clock, state):
    watch = bw.BackupWatch(DEFAULT)
    for clock.now in range(0, 3601, 5):
        assert watch.feed(sample(state)) == b""
        view, reason = watch.evaluate(clock.now)
        assert view["warning"] == (clock.now >= 1800)
        assert bool(reason) == (clock.now >= 3600)
    assert "Stillstand bestätigt" in reason


def test_four_days_large_single_file_and_low_transfer(clock):
    watch = bw.BackupWatch(DEFAULT)
    # The displayed sizes can be rounded, the path and file count identical.
    for clock.now in range(0, 4 * 86400, 10):
        watch.observe(BorgCreateProgress(100, 50, 0, 1, "/huge"))
        watch.feed(sample(read=clock.now))
        view, reason = watch.evaluate(clock.now)
        assert reason is None and not view["warning"]
    assert view["elapsed_seconds"] > 3 * 86400


def test_repeated_progress_does_not_count_but_file_and_byte_increases_do(clock):
    watch = bw.BackupWatch(DEFAULT)
    watch.observe(BorgCreateProgress(10, 10, 0, 1, "/same"))
    clock.now = 1801
    watch.observe(BorgCreateProgress(10, 10, 0, 1, "/same"))
    assert watch.evaluate(clock.now)[0]["warning"]
    watch.observe(BorgCreateProgress(10, 10, 0, 2, "/other"))
    assert watch.evaluate(clock.now)[0]["last_activity_seconds"] == 0
    clock.now += 1810
    watch.observe(BorgCreateProgress(11, 10, 0, 2, "/other"))
    assert not watch.evaluate(clock.now)[0]["warning"]
    clock.now += 100
    watch.observe(BorgCreateProgress(1, 1, 0, 0, "/other"))
    assert watch.evaluate(clock.now)[0]["last_activity_seconds"] == 100


@pytest.mark.parametrize("mode", ["missing", "ambiguous", "cpu", "running", "gap", "disabled", "write"])
def test_uncertain_or_active_never_aborts(clock, mode):
    watch = bw.BackupWatch(bw.BackupPolicy(mode != "disabled", 1, 2, 0))
    for clock.now in range(0, 600, 5):
        if mode == "gap" and clock.now % 40 == 0:
            watch.feed(sample())
        elif mode != "missing" and mode != "gap":
            watch.feed(sample("?" if mode == "ambiguous" else "R" if mode == "running" else "S",
                              cpu=clock.now if mode == "cpu" else 30,
                              written=clock.now if mode == "write" else 20))
        view, reason = watch.evaluate(clock.now)
        assert reason is None
    assert view["warning"] == (mode not in ("disabled", "write"))


def test_missing_sample_resets_confirmation(clock):
    watch = bw.BackupWatch(bw.BackupPolicy(True, 1, 2, 0))
    for clock.now in range(0, 101, 5):
        watch.feed(sample())
    clock.now = 120
    assert watch.evaluate(clock.now)[1] is None
    for clock.now in range(120, 181, 5):
        watch.feed(sample())
        assert bool(watch.evaluate(clock.now)[1]) == (clock.now == 180)


def test_control_frames_split_at_every_boundary_and_filter_bounded(clock):
    for index in range(len(sample()) + 1):
        watch = bw.BackupWatch(DEFAULT)
        output = watch.feed(b"normal\n" + sample()[:index])
        output += watch.feed(sample()[index:] + sample() + b"log\n")
        assert output == b"normal\nlog\n"
        assert watch.counters == (10, 20, 30)
        assert watch.feed(b"\x1eBBMIO\tS\tbad\n") == b"\x1eBBMIO\tS\tbad\n"
        huge = b"\x1e" + b"x" * 250000
        assert watch.feed(huge) == huge
        assert not watch.carry


@pytest.mark.skipif(sys.platform != "linux", reason="Linux procfs")
def test_real_sampler_preserves_arguments_and_exit_status():
    argv = bw.monitored_create([sys.executable, "-c",
        "import sys,time; print(sys.argv[1]); time.sleep(.5); sys.exit(7)", "x ' $literal"])
    proc = subprocess.run(argv, capture_output=True, timeout=6)
    assert proc.returncode == 7
    watch = bw.BackupWatch(DEFAULT)
    assert watch.feed(proc.stdout) == b"x ' $literal\n"
    assert watch.sample_time is not None
    assert not proc.stderr


@pytest.mark.asyncio
async def test_global_timeout_preserved_except_for_backup(monkeypatch):
    monkeypatch.setattr(runner, "COMMAND_TIMEOUT", 0.05)
    cmd = runner.Command(["sleep", "0.15"], "sleep")
    assert (await runner.execute(cmd))[0] == 124
    for enabled in (False, True):
        cmd.backup_policy = bw.BackupPolicy(enabled, 1, 2, 0)
        assert (await runner.execute(cmd, abort_event=asyncio.Event()))[0] == 0


@pytest.mark.asyncio
async def test_explicit_runtime_in_minutes_and_guard_abort(monkeypatch):
    cmd = runner.Command(["sleep", "3"], "sleep", backup_policy=bw.BackupPolicy(True, 1, 2, 3))
    wait = asyncio.wait

    async def simulate_timeout(tasks, **kwargs):
        assert kwargs["timeout"] == 180
        return set(), tasks

    monkeypatch.setattr(asyncio, "wait", simulate_timeout)
    code, _, error = await runner.execute(cmd, abort_event=asyncio.Event())
    assert code == 124 and "3 Min." in error
    monkeypatch.setattr(asyncio, "wait", wait)
    event = asyncio.Event()
    event.set()
    cmd.backup_policy = DEFAULT
    code, _, error = await runner.execute(cmd, abort_event=event, abort_reason=lambda: "NFS unavailable")
    assert code == 75 and error == "NFS unavailable"


@pytest.mark.asyncio
async def test_live_warning_recovery_and_stall(clock, monkeypatch):
    watch = bw.BackupWatch(bw.BackupPolicy(True, 1, 2, 0))
    log, event, state = [], asyncio.Event(), {}
    watch.feed(sample())

    async def advance(_):
        clock.now += 5
        assert clock.now <= 190
        if clock.now == 70:
            watch.activity()
        watch.feed(sample())

    monkeypatch.setattr(bw, "asyncio", SimpleNamespace(sleep=advance))
    try:
        await watch.monitor(777, event, state, log)
        assert event.is_set() and "Stillstand" in state["reason"]
        assert bw.get_run_watch(777)["warning"]
        assert len(log) == 4 and "wieder Fortschritt" in log[1]
        assert "Seit 1 Min. kein" in log[0]
    finally:
        bw.clear_run_watch(777)
    assert bw.get_run_watch(777) is None
