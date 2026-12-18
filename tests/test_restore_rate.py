"""Dialog-only restore sampling, including SSH control and cancellation."""
import asyncio
import sys
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from app import restore_rate
from app.borg_progress import BorgRestoreProgressStreamFilter
from app.restore_rate import RestoreMeter, publish_meter, sample_restore_rate
from app.runner import Command, CommandCancelled, _RESTORE_WRAPPER, execute


def snapshot(**kw):
    return dict({
        "phase": "restoring", "processed_files": 1, "total_bytes": 100000,
        "processed_bytes": 10000, "average_bytes_per_second": 350,
        "eta_seconds": 257, "current_bytes_per_second": None,
    }, **kw)


@pytest.fixture
def clock(monkeypatch):
    state = SimpleNamespace(now=0.0)
    monkeypatch.setattr(restore_rate, "time", SimpleNamespace(monotonic=lambda: state.now))
    return state


def fake_writer():
    writer = Mock()
    writer.is_closing.return_value = False
    writer.transport.get_write_buffer_size.return_value = 0
    return writer


async def point(meter, writer, clock, t, counter):
    clock.now = t
    meter.poll(snapshot())
    await asyncio.sleep(0)
    seq = writer.write.call_args.args[0].strip().split()[1]
    frame = b"\x1eBBMRATE\t" + seq + b"\t" + str(counter).encode() + b"\n"
    assert meter.feed(b"untouched\n" + frame[:4]) == b"untouched\n"
    assert meter.feed(frame[4:] + b"log\n") == b"log\n"
    p = snapshot()
    meter.poll(p)
    assert p["average_bytes_per_second"] == 350
    assert p["processed_bytes"] == 10000
    return p


@pytest.mark.asyncio
async def test_window_rate_and_smoothing_inside_one_file(clock):
    meter, writer = RestoreMeter(), fake_writer()
    meter.bind(writer)
    assert (await point(meter, writer, clock, 0, 1000))["current_bytes_per_second"] is None
    p = await point(meter, writer, clock, 3, 4000)
    assert p["current_bytes_per_second"] == 1000
    assert p["eta_seconds"] == 90
    for t in (6, 9, 12):
        p = await point(meter, writer, clock, t, 4000 + (t - 3) * 100)
    # Interpolate t=2 between the first two samples.
    assert p["current_bytes_per_second"] == pytest.approx(190)
    assert 90 < p["eta_seconds"] < round(90000 / 190)
    for t in (14, 16, 18, 20, 22):
        p = await point(meter, writer, clock, t, 4900)
    assert p["current_bytes_per_second"] == 0
    assert p["eta_seconds"] is None
    assert (await point(meter, writer, clock, 24, 200))["current_bytes_per_second"] is None
    assert (await point(meter, writer, clock, 26, 220))["current_bytes_per_second"] == 10
    assert (await point(meter, writer, clock, 55, 12000))["current_bytes_per_second"] is None


@pytest.mark.asyncio
async def test_no_idle_work_shared_viewers_and_session_cleanup(clock):
    writer, meter = fake_writer(), RestoreMeter()
    meter.bind(writer)
    with publish_meter(42, meter):
        sample_restore_rate(41, snapshot())
        sample_restore_rate(42, snapshot(processed_files=0))
        for phase in ("preparing", "permissions", "finished", "failed", "cancelled"):
            sample_restore_rate(42, snapshot(phase=phase))
        await asyncio.sleep(0)
        writer.write.assert_not_called()
        for _ in range(50):
            sample_restore_rate(42, snapshot())
        await asyncio.sleep(0)
        writer.write.assert_called_once_with(b"RATE 1\n")
        clock.now = 2
        sample_restore_rate(42, snapshot())
        await asyncio.sleep(0)
        assert writer.write.call_count == 1
        clock.now = 50
        assert meter.feed(b"\x1eBBMRATE\t1\t8000\n") == b""
        assert not meter._samples
        await asyncio.to_thread(sample_restore_rate, 42, snapshot())
        await asyncio.sleep(0)
        assert writer.write.call_count == 2
        assert meter.feed(b"\x1eBBMRATE\t1\t7000\n\x1eBBMRATE\t2\t9000\n") == b""
        assert list(meter._samples) == [(50, 9000)]
        clock.now = 52
        sample_restore_rate(42, snapshot())
    await asyncio.sleep(0)
    sample_restore_rate(42, snapshot())
    assert writer.write.call_count == 2
    assert 42 not in restore_rate._meters


@pytest.mark.asyncio
async def test_no_burst_or_failure_on_missing_or_blocked_channel(clock):
    meter, writer = RestoreMeter(), fake_writer()
    meter.bind(writer)
    writer.transport.get_write_buffer_size.return_value = 12
    meter.poll(snapshot())
    await asyncio.sleep(0)
    writer.write.assert_not_called()
    writer.transport.get_write_buffer_size.return_value = 0
    writer.write.side_effect = BrokenPipeError()
    clock.now = 10
    meter.poll(snapshot())
    await asyncio.sleep(0)
    p = snapshot()
    meter.poll(p)
    assert p["current_bytes_per_second"] is None and p["eta_seconds"] == 257
    assert meter.feed(b"diagnostic\n") == b"diagnostic\n"
    meter.close()


def test_only_explicit_detail_requests_for_a_live_restore_sample(monkeypatch):
    import app.main as main

    row = SimpleNamespace(id=77, status="running")
    db = Mock()
    db.scalar.return_value = row
    monkeypatch.setattr(main, "SessionLocal", lambda: nullcontext(db))
    monkeypatch.setattr(main, "retained_run_ids_for_existing_jobs", lambda _: set())
    progress = snapshot()
    monkeypatch.setattr(main, "run_json", lambda *a, **k: {"restore_progress": progress})
    sample = Mock()
    monkeypatch.setattr(main, "sample_restore_rate", sample)
    main.get_run(77)
    main.get_run(77, live=True, log_offset=0)
    main.get_run(77, live=False, log_offset=0, restore_rate=True)
    main.get_run(77, include_details=False, live=True, log_offset=0, restore_rate=True)
    main.get_run(77, live=True, restore_rate=True)
    row.status = "success"
    main.get_run(77, live=True, log_offset=0, restore_rate=True)
    sample.assert_not_called()
    row.status = "running"
    main.get_run(77, live=True, log_offset=0, restore_rate=True)
    sample.assert_called_once_with(77, progress)


@pytest.mark.skipif(not Path("/proc/self/task").is_dir(), reason="Linux process counters")
@pytest.mark.asyncio
async def test_single_writer_updates_without_borg_events_and_cancels(tmp_path):
    """Run the actual remote watchdog and runner with a quiet, paced file writer."""
    writer = """
import json, sys, time
print(json.dumps(dict(type='log_message', name='borg.output.list', message='large')), file=sys.stderr, flush=True)
with open(sys.argv[1], 'wb', buffering=0) as f:
    for _ in range(500):
        f.write(b'x' * 32768)
        time.sleep(.02)
"""
    target = tmp_path / "large"
    # Retain the intermediate shell, as in the actual target restore script.
    meter = RestoreMeter()
    cmd = Command(
        argv=["sh", "-c", _RESTORE_WRAPPER, "--", "0", "-", "sh", "-c",
              '"$@"; rc=$?; exit "$rc"', "--", sys.executable, "-c", writer, str(target)],
        preview="isolated writer", stdin_data=b"-\n" * 4,
        stdin_controlled_cancel=True, restore_meter=meter,
    )
    parser = BorgRestoreProgressStreamFilter()
    output = []

    def capture(stream, data):
        output.append(parser.feed(data)[0] if stream == "stderr" else data)

    task = asyncio.create_task(execute(cmd, on_output_bytes=capture))
    try:
        async with asyncio.timeout(6):
            while not target.exists() or not parser.latest.processed_files:
                await asyncio.sleep(.025)
            assert not meter._samples and meter._sequence == 0
            meter.poll(snapshot())
            while not meter._samples:
                await asyncio.sleep(.025)
            await asyncio.sleep(1.05)
            meter.poll(snapshot())
            while len(meter._samples) < 2:
                await asyncio.sleep(.025)
            p = snapshot()
            meter.poll(p)
            assert p["current_bytes_per_second"] > 0
            assert parser.latest.processed_files == 1
            assert parser.latest.processed_bytes == 0
    finally:
        task.cancel()
        with pytest.raises(CommandCancelled) as cancelled:
            await task
    assert cancelled.value.remote_cleanup_confirmed
    assert b"BBMRATE" not in b"".join(output)
    size = target.stat().st_size
    await asyncio.sleep(.1)
    assert target.stat().st_size == size
