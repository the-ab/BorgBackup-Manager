import shutil
import subprocess
import sys

import pytest
from pydantic import ValidationError

from app.restore_plan import RESTORE_PLAN
from app.schemas import RestoreIn


def test_existing_file_choices_are_explicit_and_mutually_exclusive():
    fields = dict(archive="sample", restore_mode="target", target_directory="/tmp/restore", dry_run=False)
    safe = RestoreIn(**fields)
    assert not safe.overwrite_existing and not safe.skip_existing
    assert RestoreIn(**fields, overwrite_existing=True).overwrite_existing
    assert RestoreIn(**fields, skip_existing=True).skip_existing
    assert RestoreIn(archive="sample", paths=["home/file"], dry_run=False, skip_existing=True).skip_existing
    for changes in ({"overwrite_existing": True, "skip_existing": True},
                    {"overwrite_existing": "true"}, {"target_directory": "/."},
                    {"restore_mode": "original", "paths": ["home/file"]},
                    {"restore_mode": "original", "skip_existing": True}):
        with pytest.raises(ValidationError):
            RestoreIn(**{**fields, **changes})


@pytest.fixture
def restore(tmp_path, monkeypatch):
    if not shutil.which("borg"):
        pytest.skip("Borg client unavailable")
    monkeypatch.setenv("BORG_BASE_DIR", str(tmp_path / "home"))
    monkeypatch.setenv("BORG_REPO", str(tmp_path / "repo"))
    monkeypatch.setenv("BORG_PASSPHRASE", "isolated-test-fixture")
    src = tmp_path / "src"
    folder = src / "parent" / "folder"
    folder.mkdir(parents=True)
    (folder / "present").write_text("archive")
    (folder / "new [1]*").write_text("new")
    (src / "parent" / "sibling").write_text("outside selection")
    subprocess.run(["borg", "init", "-e", "repokey-blake2"], check=True, cwd=src, timeout=30)
    subprocess.run(["borg", "create", "::sample", "parent"], check=True, cwd=src, timeout=30)

    def run(target, policy="skip", strip=1, dry=False, paths=("parent/folder",), expected=0):
        result = subprocess.run(
            [sys.executable, "-S", "-c", RESTORE_PLAN, str(target), str(strip),
             policy, str(int(dry)), "::sample", *paths],
            capture_output=True, timeout=30,
        )
        assert result.returncode == expected, result.stderr.decode(errors="replace")
        return result.stderr.decode()

    return run


def test_skip_then_explicitly_replace_one_file(restore, tmp_path):
    target = tmp_path / "target"
    folder = target / "folder"
    folder.mkdir(parents=True)
    existing = folder / "present"
    existing.write_text("partial data")
    neighbor = folder / "neighbor"
    neighbor.write_text("keep")
    old = existing.stat()
    report = restore(target, expected=1)
    assert "Abweichende Dateigröße" in report
    assert "BBMRESTORE\tBASELINE\t1\t3" in report
    assert existing.read_text() == "partial data" and existing.stat().st_ino == old.st_ino
    added = folder / "new [1]*"
    assert added.read_text() == "new"
    assert not (target / "sibling").exists()
    added.write_text("own")
    restore(folder, "overwrite", strip=2, paths=("parent/folder/present",))
    assert existing.read_text() == "archive"
    assert neighbor.read_text() == "keep" and added.read_text() == "own"
    assert "BBMRESTORE\tBASELINE\t0\t0" in restore(target)
    assert added.read_text() == "own"


def test_preserve_layout_dry_run_and_interrupted_file(restore, tmp_path):
    target = tmp_path / "missing"
    restore(target, strip=0, dry=True)
    assert not target.exists()
    folder = target / "parent" / "folder"
    folder.mkdir(parents=True)
    (folder / "present").write_text("a")
    restore(target, strip=0, dry=True, expected=1)
    assert not (folder / "new [1]*").exists()
    restore(target, strip=0, paths=(), expected=1)
    assert (folder / "present").read_text() == "a"
    assert (folder / "new [1]*").read_text() == "new"
    assert (target / "parent" / "sibling").read_text() == "outside selection"


def test_existing_symlinks_do_not_redirect_writes(restore, tmp_path):
    target = tmp_path / "target"
    target.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "present").write_text("keep")
    folder = target / "folder"
    folder.symlink_to(outside, target_is_directory=True)
    for policy in ("skip", "overwrite"):
        assert "Link" in restore(target, policy, expected=2)
        assert "Unsicherer Zielpfad" in restore(folder / "nested", policy, expected=2)
    assert not (outside / "nested").exists()
    folder.unlink()
    folder.mkdir()
    (folder / "present").symlink_to(outside / "present")
    restore(target, "overwrite", expected=2)
    assert not (folder / "new [1]*").exists()
    restore(target)
    assert (folder / "present").is_symlink()
    assert (outside / "present").read_text() == "keep"
