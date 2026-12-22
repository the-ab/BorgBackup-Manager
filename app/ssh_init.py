"""Explicit, two-step initialization of existing, empty SSH directories."""

from __future__ import annotations

import hashlib
import json
import re
import shlex
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, StrictBool

from app.external_repository import ExternalStorageProbeTarget, storage_probe_target_from_location
from app.models import Repository
from app.runner import Command, repository_access_command
from app.vault import get_repository_secret


class SSHInitApproval(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmed: StrictBool
    directory: str = Field(pattern=r"^[0-9]+:[0-9]+$", max_length=64)
    snapshot: str = Field(pattern=r"^[a-f0-9]{64}$")


# Both checks run as the SSH user. Never create missing parents, follow a
# symlink, or treat a failed listing (including restricted SSH) as empty.
_DIRECTORY_CHECK = r"""
import json, os, signal, sys
signal.alarm(15)
path, expected = sys.argv[1:]
def stop(reason):
    print("BBM-INIT", reason)
    sys.exit(2)
try:
    if os.path.realpath(path) != path or not os.path.isdir(path):
        stop('path')
    os.chdir(path)
    if os.getcwd() != path or not os.access('.', os.R_OK | os.W_OK | os.X_OK):
        stop('access')
    stat = os.stat('.')
    identity = '%d:%d' % (stat.st_dev, stat.st_ino)
    if expected and identity != expected:
        stop('changed')
    with os.scandir('.') as entries:
        if next(entries, None) is not None:
            stop('occupied')
    fs = os.statvfs('.')
    if fs.f_flag & os.ST_RDONLY or not fs.f_bavail:
        stop('access')
    mount = path
    while mount != '/' and not os.path.ismount(mount):
        mount = os.path.dirname(mount)
    print('BBM-EMPTY' if expected else json.dumps(
        dict(directory=identity, mount=mount, free=fs.f_bavail * fs.f_frsize)))
except OSError:
    stop('access')
""".strip()


def _target(repository: Repository) -> ExternalStorageProbeTarget:
    if repository.storage_path or not repository.enabled or repository.initialized:
        raise ValueError("Nur aktive, noch nicht initialisierte externe SSH-Ziele können angelegt werden.")
    if repository.validated_at is not None:
        raise ValueError("Bereits geprüftes Ziel. Speicher und Verbindung prüfen, statt es neu anzulegen.")
    location = repository.location
    url = urlsplit(location)
    target = storage_probe_target_from_location(location)
    # Borg expands placeholders, /./, /~/ and other path forms differently
    # from a shell. Only accept paths that resolve identically in both.
    if not (
        target and location.startswith("ssh://") and url.password is None
        and not url.query and not url.fragment and url.port != 0
        and re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.-]*", target.username)
        and re.fullmatch(r"[a-zA-Z0-9:][a-zA-Z0-9_.:-]*", target.host)
        and url.netloc.count("@") == 1 and not any(c.isspace() for c in url.netloc)
        and url.path == target.repository_path and url.path.startswith("/")
        and all(part not in {"", ".", "..", "~"} for part in url.path.rstrip("/").split("/")[1:])
        and url.path.strip("/") and not re.search(r"[%{}?#\x00-\x1f\x7f]", location)
    ):
        raise ValueError("Zum Initialisieren eine SSH-URL mit Benutzer und absolutem Zielpfad angeben.")
    if not repository.external_host_fingerprint:
        raise ValueError("Zuerst den SSH-Fingerprint prüfen und speichern.")
    if repository.encryption_mode not in {
        "none", "repokey", "repokey-blake2", "authenticated", "authenticated-blake2",
    }:
        raise ValueError("Keyfile-Ziele bitte separat anlegen und als bestehendes Repository einbinden.")
    secret = get_repository_secret(repository, "passphrase")
    if repository.encryption_mode == "none" and secret is not None:
        raise ValueError("Unencrypted repositories cannot use a passphrase")
    if repository.encryption_mode != "none" and not secret:
        raise ValueError("Zuerst eine Passphrase für dieses Repository speichern.")
    return target


def _snapshot(repository: Repository, directory: str) -> str:
    fields = [repository.id, repository.name, repository.location, repository.encryption_mode,
              repository.external_host_fingerprint, repository.external_ssh_public_key,
              repository.extra_env_json, directory]
    return hashlib.sha256(json.dumps(fields).encode()).hexdigest()


def _check_args(repository: Repository, expected: str) -> list[str]:
    target = _target(repository)
    remote = shlex.join(["python3", "-IS", "-c", _DIRECTORY_CHECK, target.repository_path.rstrip("/"), expected])
    return [str(target.port), f"{target.username}@{target.host}", remote]


def _command(repository: Repository, script: str, args: list[str], label: str, timeout: int) -> Command:
    # BORG_RSH is built solely by the manager's credential wrapper. Pass all
    # destination data separately, never interpolate it into a shell program.
    command = repository_access_command(repository, ["sh", "-c", script, "--", *args])
    env = command.env or {}
    if "BORG_NEW_PASSPHRASE" in env:
        raise ValueError("BORG_NEW_PASSPHRASE ist zur Initialisierung nicht zulässig.")
    if not command.stdin_data or env.get("BORG_REMOTE_PATH", "borg") not in {
        "borg", "borg-1.2", "borg-1.4",
    }:
        raise ValueError("SSH-Zugang und Borg-Serverversion prüfen.")
    command.preview = f"{label} · {repository.location} · {repository.encryption_mode}"
    command.timeout_seconds = timeout
    return command


def ssh_directory_command(repository: Repository) -> Command:
    return _command(repository, 'set -f; exec ${BORG_RSH:?} -n -p "$1" -- "$2" "$3"',
                    _check_args(repository, ""), "SSH-Zielordner prüfen", 35)


def directory_preview(repository: Repository, code: int, output: str) -> dict:
    if output.strip() == "BBM-INIT occupied":
        raise ValueError("Der Zielordner ist nicht leer. Für ein bestehendes Repository „Verbindung prüfen“ wählen.")
    if output.strip() in {"BBM-INIT path", "BBM-INIT access"}:
        raise ValueError("Der Zielordner muss existieren, beschreibbar und ohne symbolische Links erreichbar sein.")
    try:
        result = json.loads(output)
        if (code or not isinstance(result, dict)
                or not re.fullmatch(r"[0-9]+:[0-9]+", str(result.get("directory")))
                or not isinstance(result.get("mount"), str) or not result["mount"].startswith("/")
                or not isinstance(result.get("free"), int) or result["free"] <= 0):
            raise ValueError
    except ValueError:
        raise ValueError("Zielprüfung fehlgeschlagen. SSH-Zugang, Fingerprint und Python 3 auf dem Server prüfen.") from None
    directory = result["directory"]
    return dict(name=repository.name, location=repository.location, encryption_mode=repository.encryption_mode,
                fingerprint=repository.external_host_fingerprint, directory=directory,
                snapshot=_snapshot(repository, directory), mount=result["mount"], free=result["free"])


_INIT = r"""
set -efu
result=$(${BORG_RSH:?} -n -p "$1" -- "$2" "$3") || result=failed
if [ "$result" != BBM-EMPTY ]; then
    echo 'SSH-Ziel nicht mehr leer, geändert oder nicht prüfbar. Initialisierung abgebrochen.' >&2
    exit 2
fi
borg --lock-wait 30 init --encryption="$4" "$BORG_REPO" || exit 2
exec borg --lock-wait 30 info --json "$BORG_REPO"
""".strip()


def ssh_init_command(repository: Repository, approval: SSHInitApproval) -> Command:
    if not approval.confirmed or approval.snapshot != _snapshot(repository, approval.directory):
        raise ValueError("SSH-Ziel erneut prüfen und die Neuanlage bestätigen.")
    args = _check_args(repository, approval.directory)
    return _command(repository, _INIT, [*args, repository.encryption_mode], "SSH-Repository initialisieren", 150)
