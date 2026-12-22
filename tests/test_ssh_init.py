from __future__ import annotations

import json
import shlex
import subprocess
import sys
from datetime import datetime, timezone

import pytest
from pydantic import ValidationError

from app import runner, ssh_init
from app.models import Repository


@pytest.fixture
def repo(monkeypatch):
    def secret(row, key):
        return {"external_ssh_private_key": "test-key", "external_known_hosts": "test-pin",
                "passphrase": "test-passphrase" if row.encryption_mode != "none" else None}.get(key)
    monkeypatch.setattr(ssh_init, "get_repository_secret", secret)
    monkeypatch.setattr(runner, "get_repository_secret", secret)
    monkeypatch.setattr(runner, "load_repository_environment", lambda row: {})
    return Repository(id=42, name="example", enabled=True, initialized=False, encryption_mode="none",
                      location="ssh://backup@example.org:2222/srv/data/empty/",
                      external_host_fingerprint="SHA256:test")


def test_directory_check_fails_closed(tmp_path):
    directory = tmp_path.resolve() / "empty 'with spaces'"
    directory.mkdir()

    def check(folder, expected=""):
        return subprocess.run([sys.executable, "-IS", "-c", ssh_init._DIRECTORY_CHECK, str(folder), expected],
                              capture_output=True, text=True, timeout=5)

    result = check(directory)
    identity = json.loads(result.stdout)["directory"]
    assert check(directory, identity).stdout.strip() == "BBM-EMPTY"
    assert not list(directory.iterdir())
    link = tmp_path / "link"
    link.symlink_to(directory, target_is_directory=True)
    assert check(link).returncode == 2
    assert check(tmp_path / "missing").returncode == 2
    (directory / ".hidden").touch()
    assert check(directory, identity).returncode == 2
    directory.rename(tmp_path / "old")
    directory.mkdir()
    assert check(directory, identity).returncode == 2
    assert (tmp_path / "old/.hidden").exists()


@pytest.mark.parametrize("location", [
    "file:///tmp/x", "user@example.org:repo", "ssh://example.org/a", "ssh://-u@example.org/a",
    "ssh://user:pass@example.org/a", "ssh://user@example.org/", "ssh://u@h/./repo", "ssh://u@h/~/repo",
    "ssh://u@h/a/../b", "ssh://u@h/a//b", "ssh://u@h/a%20b", "ssh://u@h/a?b", "ssh://u@h/{now}",
])
def test_ambiguous_path_never_probed(repo, location):
    repo.location = location
    with pytest.raises(ValueError):
        ssh_init.ssh_directory_command(repo)


@pytest.mark.parametrize(("field", "value"), [
    ("enabled", False), ("initialized", True), ("validated_at", datetime.now(timezone.utc)),
    ("storage_path", "/local"), ("encryption_mode", "keyfile"), ("external_host_fingerprint", None),
])
def test_ineligible_targets_are_blocked(repo, field, value):
    setattr(repo, field, value)
    with pytest.raises(ValueError):
        ssh_init.ssh_directory_command(repo)


@pytest.mark.parametrize("code,output", [
    (1, '{"directory":"1:2","mount":"/data","free":100}'), (0, "OK"), (0, "null"),
    (0, "BBM-INIT occupied"), (0, "{}"), (0, "BBM-INIT access"), (0, "BBM-INIT path"),
])
def test_bad_probes_never_authorize_creation(repo, code, output):
    with pytest.raises(ValueError):
        ssh_init.directory_preview(repo, code, output)


@pytest.mark.parametrize("mode", ["none", "repokey", "repokey-blake2", "authenticated", "authenticated-blake2"])
def test_only_confirmed_snapshot_can_initialize(repo, mode):
    repo.encryption_mode = mode
    repo.location = "ssh://backup@example.org:2222/srv/a 'quoted' folder/"
    check = ssh_init.ssh_directory_command(repo)
    assert shlex.split(check.argv[-1])[-2:] == ["/srv/a 'quoted' folder", ""]
    assert check.argv[-3:-1] == ["2222", "backup@example.org"]
    preview = ssh_init.directory_preview(repo, 0, '{"directory":"1:2","mount":"/data","free":100}')
    assert "test-key" not in str(preview)
    fields = {k: preview[k] for k in ("snapshot", "directory")}
    with pytest.raises(ValidationError):
        ssh_init.SSHInitApproval(**fields, confirmed="yes")
    with pytest.raises(ValueError):
        ssh_init.ssh_init_command(repo, ssh_init.SSHInitApproval(**fields, confirmed=False))
    approval = ssh_init.SSHInitApproval(**fields, confirmed=True)
    cmd = ssh_init.ssh_init_command(repo, approval)
    assert cmd.argv[-1] == mode and shlex.split(cmd.argv[-2])[-1] == "1:2"
    assert cmd.env["BORG_REPO"] == repo.location and cmd.stdin_data
    for secret in ("test-key", "test-pin", "test-passphrase"):
        assert secret not in str((cmd.argv, cmd.preview, cmd.env))
    repo.external_host_fingerprint = "SHA256:other"
    with pytest.raises(ValueError):
        ssh_init.ssh_init_command(repo, approval)
    repo.external_host_fingerprint = preview["fingerprint"]
    repo.location += "different"
    with pytest.raises(ValueError):
        ssh_init.ssh_init_command(repo, approval)
