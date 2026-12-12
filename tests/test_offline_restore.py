import os
from pathlib import Path
import subprocess
import sys

import pytest
from fastapi import HTTPException

from app import backups, main


def _stage(data):
    data.mkdir(exist_ok=True)
    (data / "security").mkdir()
    (data / "security/master.key").write_text("original")
    (data / "manager.db").write_text("original")
    (data / "manager.db-wal").write_text("wal")
    staging = data / "stage"
    (staging / "data/security").mkdir(parents=True)
    (staging / "data/manager.db").write_text("new")
    (staging / "data/security/master.key").write_text("new")
    (staging / "data/settings.json").write_text("new")
    backups.stage_offline_restore(staging)


@pytest.mark.parametrize("cut", range(1, 7))
def test_offline_restore_recovers_after_process_exit(tmp_path, monkeypatch, cut):
    monkeypatch.setattr(backups, "DATA_DIR", tmp_path)
    _stage(tmp_path)
    result = subprocess.run([sys.executable, "-c", """
from pathlib import Path
from app import backups
import os, sys
original = Path.replace
counter = 0
def stop_after(self, other):
    global counter
    result = original(self, other)
    counter += 1
    if counter == int(sys.argv[1]):
        os._exit(73)
    return result
Path.replace = stop_after
backups.recover_pending_restore()
""", str(cut)], env={**os.environ, "BBM_DATA_DIR": str(tmp_path)}, timeout=10)
    assert result.returncode == 73
    for _ in range(2):
        backups.recover_pending_restore()
        assert (tmp_path / "manager.db").read_text() == "original"
        assert (tmp_path / "security/master.key").read_text() == "original"
        assert (tmp_path / "manager.db-wal").read_text() == "wal"
        assert not (tmp_path / "settings.json").exists()
        assert not list(tmp_path.glob(".restore-*"))


def test_handoff_applies_once_and_drops_sidecars(tmp_path, monkeypatch):
    monkeypatch.setattr(backups, "DATA_DIR", tmp_path)
    _stage(tmp_path)
    assert (tmp_path / "manager.db").read_text() == "original"
    for _ in range(2):
        backups.recover_pending_restore()
        assert (tmp_path / "manager.db").read_text() == "new"
        assert not (tmp_path / "manager.db-wal").exists()
        assert (tmp_path / "security/master.key").read_text() == "new"


@pytest.mark.parametrize("interrupt", [False, True])
def test_unsaved_defaults_replace_later_settings_unless_rolled_back(tmp_path, monkeypatch, interrupt):
    monkeypatch.setattr(backups, "DATA_DIR", tmp_path)
    _stage(tmp_path)
    (tmp_path / ".restore-pending/data/settings.json").unlink()
    settings = tmp_path / "settings.json"
    settings.write_text('{"auto_refresh_seconds": 19}')
    if interrupt:
        original = Path.replace

        def fail(source, target):
            if source.name == "security" and source.parent.name == "new":
                raise OSError("test")
            return original(source, target)

        monkeypatch.setattr(Path, "replace", fail)
    backups.recover_pending_restore()
    backups.recover_pending_restore()
    if interrupt:
        assert settings.read_text() == '{"auto_refresh_seconds": 19}'
    else:
        assert not settings.exists()
    assert not list(tmp_path.glob(".restore-*"))


def test_restore_gate_declines_writers_and_reopens_on_failure(monkeypatch):
    gate = main._RestoreGate()
    monkeypatch.setattr(main, "_restore_gate", gate)
    with gate.activity():
        with gate.activity(), pytest.raises(HTTPException) as exc:
            gate.claim()
        assert exc.value.status_code == 409

        def fail(*args):
            with gate.activity() as admitted:
                assert not admitted
            raise ValueError("test")
        monkeypatch.setattr(main, "_prepare_offline_restore", fail)
        with pytest.raises(ValueError):
            main.restore_manager_backup("test", None)
        with gate.activity() as admitted:
            assert admitted


def test_offline_exchange_error_allows_clean_start(tmp_path, monkeypatch):
    monkeypatch.setattr(backups, "DATA_DIR", tmp_path)
    _stage(tmp_path)
    original = Path.replace
    def fail(source, target):
        if source.parent.name == "new" and source.name == "security":
            raise OSError("test")
        return original(source, target)
    monkeypatch.setattr(Path, "replace", fail)
    backups.recover_pending_restore()
    assert (tmp_path / "manager.db").read_text() == "original"
    assert (tmp_path / "security/master.key").read_text() == "original"
    assert not list(tmp_path.glob(".restore-*"))
