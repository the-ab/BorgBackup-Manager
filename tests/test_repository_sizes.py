import json

import pytest

from app.borg_stats import merge_archive_statistics, parse_borg_info
from app.repository_sizes import repository_statistics_from_borg_info


def test_repository_size_uses_unique_compressed_chunks_from_borg_12_json():
    output = json.dumps({"cache": {"stats": {"unique_csize": 4223, "unique_size": 8812}}})
    assert repository_statistics_from_borg_info(output)["deduplicated_size"] == 4223


def test_repository_size_accepts_repository_stats_variant():
    output = json.dumps({"repository": {"stats": {"unique_csize": 987654}}})
    assert repository_statistics_from_borg_info(output)["deduplicated_size"] == 987654


def test_repository_size_rejects_missing_statistics():
    with pytest.raises(ValueError, match="keine repositoryweite"):
        repository_statistics_from_borg_info(json.dumps({"repository": {"id": "abc"}}))


def test_repository_statistics_expose_original_compressed_and_deduplicated_sizes():
    output = json.dumps({
        "cache": {"stats": {
            "total_size": 50_000,
            "total_csize": 30_000,
            "unique_size": 12_000,
            "unique_csize": 7_000,
        }}
    })
    assert repository_statistics_from_borg_info(output) == {
        "original_size": 50_000,
        "compressed_size": 30_000,
        "deduplicated_size": 7_000,
    }


def test_borg_info_normalizes_archive_duration_and_sizes():
    output = json.dumps({
        "archives": [{
            "name": "client-2026-07-17",
            "id": "abc",
            "start": "2026-07-17T01:00:00+00:00",
            "end": "2026-07-17T01:02:30+00:00",
            "stats": {
                "nfiles": 123,
                "original_size": 10_000,
                "compressed_size": 8_000,
                "deduplicated_size": 500,
            },
        }],
        "cache": {"stats": {"total_size": 100_000, "total_csize": 80_000, "unique_csize": 20_000}},
    })
    parsed = parse_borg_info(output)
    archive = parsed["archives"][0]
    assert archive["duration"] == 150.0
    assert archive["nfiles"] == 123
    assert archive["original_size"] == 10_000
    assert archive["compressed_size"] == 8_000
    assert archive["deduplicated_size"] == 500
    assert parsed["repository"]["original_size"] == 100_000
    assert parsed["repository"]["compressed_size"] == 80_000
    assert parsed["repository"]["deduplicated_size"] == 20_000


def test_borg_naive_archive_time_is_interpreted_as_berlin_local_time():
    summer = parse_borg_info(json.dumps({
        "archive": {"name": "summer", "start": "2026-07-17T18:15:00"}
    }))["archives"][0]
    winter = parse_borg_info(json.dumps({
        "archive": {"name": "winter", "start": "2026-01-17T18:15:00"}
    }))["archives"][0]

    assert summer["start"] == "2026-07-17T18:15:00+02:00"
    assert winter["start"] == "2026-01-17T18:15:00+01:00"


def test_borg_archive_time_with_explicit_offset_is_preserved():
    archive = parse_borg_info(json.dumps({
        "archive": {"name": "utc", "start": "2026-07-17T16:15:00Z"}
    }))["archives"][0]
    assert archive["start"] == "2026-07-17T16:15:00+00:00"


def test_archive_statistics_merge_into_repository_listing():
    listing = [{"name": "one", "start": "2026-07-17T01:00:00", "checkpoint": False}]
    details = [{"name": "one", "duration": 12.5, "nfiles": 8, "original_size": 100, "compressed_size": 80, "deduplicated_size": 5}]
    merged = merge_archive_statistics(listing, details)
    assert merged[0]["duration"] == 12.5
    assert merged[0]["nfiles"] == 8
    assert merged[0]["deduplicated_size"] == 5


def test_borg_json_parser_accepts_informational_text_around_document():
    output = "runuser: informational prefix\n" + json.dumps({
        "repository": {"stats": {"total_size": 12, "total_csize": 8, "unique_csize": 4}},
        "archives": [{"name": "host-2026-07-19T08:00:00", "stats": {"nfiles": 1}}],
    }) + "\nwrapper completed\n"
    parsed = parse_borg_info(output)
    assert parsed["repository"]["deduplicated_size"] == 4
    assert parsed["archives"][0]["name"] == "host-2026-07-19T08:00:00"


def test_borg_json_parser_still_rejects_output_without_borg_document():
    with pytest.raises(ValueError, match="kein gültiges JSON"):
        parse_borg_info("wrapper text only")


def test_size_worker_is_bounded_and_does_not_follow_links(monkeypatch, tmp_path):
    from app import repository_io, size_scan

    root = tmp_path / "repositories"
    repo = root / "repo"
    repo.mkdir(parents=True)
    (repo / "data").write_bytes(b"abc")
    (repo / "loop").symlink_to(root)
    assert repository_io.bounded_size_scan(size_scan.__file__, root, repo) == 3
    with pytest.raises(OSError):
        repository_io.bounded_size_scan(size_scan.__file__, root, tmp_path)
    sleeper = tmp_path / "slow.py"
    sleeper.write_text("import time; time.sleep(20)")
    monkeypatch.setattr(repository_io, "SCAN_TIMEOUT_SECONDS", 0.1)
    with pytest.raises(TimeoutError):
        repository_io.bounded_size_scan(str(sleeper), root, repo)
    assert not repository_io._probes


def test_scan_rejects_replaced_mount(monkeypatch, tmp_path):
    from app import repository_io, size_scan

    mount = repository_io.Mount("2", tmp_path, "nfs4", "test:/")
    mounts = iter([mount, None])
    monkeypatch.setattr(repository_io, "nfs_mount", lambda path: next(mounts))
    with pytest.raises(repository_io.NfsTargetChanged):
        repository_io.bounded_size_scan(size_scan.__file__, tmp_path, tmp_path)


def test_external_probe_measures_only_regular_files_and_quotes_path(tmp_path, monkeypatch):
    import subprocess
    from app import runner
    from app.models import Repository

    path = tmp_path / "Borg's archive"
    path.mkdir()
    (path / "data").mkdir()
    (path / "data" / "segment").write_bytes(b"abc")
    (path / "config").write_bytes(b"config")
    (tmp_path / "outside").write_bytes(b"not counted")
    (path / "ignore").symlink_to(tmp_path / "outside")
    (path / "loop").symlink_to(path, target_is_directory=True)
    (path / "data" / "sparse").touch()
    with (path / "data" / "sparse").open("wb") as stream:
        stream.truncate(1048576)
    monkeypatch.setattr(runner, "get_repository_secret", lambda *_: "test-credential")
    repo = Repository(location="ssh://backup@example/./" + path.name)
    cmd = runner.external_repository_storage_command(repo, directory_size=True)
    assert cmd.argv[-1] == "0" and "test-credential" not in repr(cmd.argv)
    result = subprocess.run(["sh", "-c", cmd.argv[-2]], cwd=tmp_path, capture_output=True, text=True)
    assert result.returncode == 0 and result.stdout.strip() == "BBM-SIZE 1048585"
    (path / "config").unlink()
    assert subprocess.run(["sh", "-c", cmd.argv[-2]], cwd=tmp_path).returncode != 0


@pytest.mark.parametrize("code,out", [(1, "BBM-SIZE 42"), (124, ""), (0, "0"), (0, "BBM-SIZE -1"),
                                       (0, "BBM-SIZE 123\\npartial"), (0, "invalid"), (0, "BBM-SIZE 9999999999999999999")])
def test_unavailable_directory_probe_preserves_borg_stats(monkeypatch, code, out):
    import asyncio
    from app import service

    async def probe(command, **kwargs):
        return code, out, "not available"

    monkeypatch.setattr(service, "execute", probe)
    monkeypatch.setattr(service, "external_repository_storage_command", lambda *a, **kw: object())
    assert asyncio.run(service.external_directory_size(None)) is None


def test_directory_size_cache_distinguishes_stale_and_replaced_repository(monkeypatch, tmp_path):
    from datetime import datetime, timedelta, timezone
    from app import repository_sizes as sizes
    from app.models import Repository

    monkeypatch.setattr(sizes, "_SIZE_CACHE", tmp_path)
    now = datetime.now(timezone.utc)
    row = Repository(id=23, location="ssh://backup@nas/repo", initialized=True, created_at=now,
                     size_checked_at=now, size_bytes=123, deduplicated_size_bytes=123)
    assert sizes.directory_measurement(row)[0] is None
    sizes._cache_directory_size(row, 456)
    fresh = sizes.directory_measurement(row)
    assert fresh[0] == 456 and fresh[2] is False
    row.size_checked_at += timedelta(minutes=2)
    assert sizes.directory_measurement(row) == (456, fresh[1], True)
    row.location += "-new"
    assert sizes.directory_measurement(row)[0] is None
    sizes.discard_directory_size(row.id)
    assert not list(tmp_path.iterdir())


def test_external_measurement_discarded_after_endpoint_change(monkeypatch):
    from contextlib import nullcontext
    from unittest.mock import Mock
    from app import repository_sizes as sizes
    from app.models import Repository

    before = Repository(id=23, location="ssh://backup@nas/one")
    after = Repository(id=23, location="ssh://backup@nas/two")
    db = Mock()
    db.get.return_value = after
    monkeypatch.setattr(sizes, "SessionLocal", lambda: nullcontext(db))
    with pytest.raises(ValueError, match="geändert"):
        sizes.store_repository_statistics(23, expected_repository=before, filesystem_size=123)
    db.commit.assert_not_called()
    assert after.size_checked_at is None
