from __future__ import annotations

import asyncio
import json
import threading
import time

from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import main as main_module
from app.archive_browser import ArchiveDirectory
from tests.auth_helpers import admin_headers


def test_archive_directory_reconstructs_nested_roots_and_keeps_real_metadata():
    directory = ArchiveDirectory("")
    output = "\n".join(json.dumps(item, ensure_ascii=False) for item in [
        {"path": "mnt/daten/überblick.txt", "type": "-", "size": 37},
        {"path": "mnt/second/data.txt", "type": "-"},
        {"path": "etc/example", "type": "-"},
        {"path": "etc", "type": "d", "mode": "drwxr-xr-x", "user": "root"},
        {"path": "root.txt", "type": "-", "size": 7},
    ]).encode()
    for offset in range(0, len(output), 13):
        assert directory.feed("stdout", output[offset:offset+13]) == b""
    entries = directory.finish()
    assert [entry["path"] for entry in entries] == ["etc", "mnt", "root.txt"]
    assert entries[0]["mode"] == "drwxr-xr-x"
    assert entries[1]["type"] == "directory" and entries[1]["mode"] is None
    assert entries[2]["type"] == "file" and entries[2]["size"] == 7


def test_slow_archive_scan_returns_promptly_then_streams_selectable_paths(monkeypatch):
    started = threading.Event()
    release = threading.Event()
    calls = []

    async def delayed_list(repository_id, command, *, on_output_bytes):
        assert command == (repository_id, "archive", "mnt")
        calls.append(repository_id)
        started.set()
        try:
            while not release.is_set():
                await asyncio.sleep(.01)
            on_output_bytes("stdout", b'{"path":"mnt/media/shows/episode.mkv","type":"-"}\n')
            return 0, "", ""
        finally:
            started.clear()

    monkeypatch.setattr(main_module, "_prepare_repository_browse", lambda *key: key)
    monkeypatch.setattr(main_module, "execute_interactive", delayed_list)
    auth = admin_headers()
    post = "/api/repositories/123/archives/archive/browse?path=mnt"
    with TestClient(main_module.app) as client:
        try:
            start = client.post(post, headers=auth)
            assert start.status_code == 202
            assert started.wait(timeout=1)
            key = start.json()["task_id"]
            poll = f"/api/repositories/123/archive-browse/{key}"
            assert client.get(poll).status_code in {401, 403}
            assert client.get(poll, headers=auth).json() == {"status": "pending"}
            assert client.post(post, headers=auth).json()["task_id"] == key
            assert client.get(poll.replace("/123/", "/124/"), headers=auth).status_code == 404
        finally:
            release.set()
        for _ in range(100):
            response = client.get(poll, headers=auth)
            if response.json()["status"] == "complete":
                break
            time.sleep(.02)
        result = response.json()["result"]
        assert result["path"] == "mnt" and result["parent"] == ""
        assert [(entry["path"], entry["type"]) for entry in result["entries"]] == [("mnt/media", "directory")]
        assert calls == [123]


def test_browse_background_surfaces_repository_error(monkeypatch):
    def unavailable(*_):
        raise HTTPException(400, "Verwaltetes Repository fehlt oder ist nicht initialisiert")

    monkeypatch.setattr(main_module, "_prepare_repository_browse", unavailable)
    auth = admin_headers()
    with TestClient(main_module.app) as client:
        response = client.post("/api/repositories/123/archives/archive/browse", headers=auth)
        assert response.status_code == 202
        key = response.json()["task_id"]
        for _ in range(100):
            response = client.get(f"/api/repositories/123/archive-browse/{key}", headers=auth)
            if response.status_code != 200:
                break
            time.sleep(.02)
        assert response.status_code == 400
        assert response.json()["detail"].startswith("Verwaltetes Repository fehlt")


def _await_export(client, auth, export_id, status):
    for _ in range(150):
        exports = client.get("/api/archive-exports", headers=auth).json()
        entry = next((e for e in exports if e["id"] == export_id), None)
        if (entry and entry["status"] == status) or (entry is None and status is None):
            return entry
        time.sleep(.01)
    raise AssertionError((status, exports))


def test_background_export_is_private_and_does_not_require_a_job(monkeypatch, tmp_path):
    import io
    import tarfile
    from app.security_store import AuthUser

    monkeypatch.setattr(main_module.archive_exports, "EXPORT_DIR", tmp_path)
    started, release = threading.Event(), threading.Event()

    def prepare(repo, data, path):
        assert repo == 17 and data.paths == ["mnt/Öl & Wasser"]
        return path

    async def execute(repo, path):
        assert repo == 17 and path.parent == tmp_path
        started.set()
        while not release.is_set():
            await asyncio.sleep(.01)
        with tarfile.open(path, "w:gz") as tar:
            info = tarfile.TarInfo("Öl & Wasser/test")
            info.size = 3
            tar.addfile(info, io.BytesIO(b"abc"))
        return 0, "", ""

    monkeypatch.setattr(main_module, "_prepare_export", prepare)
    monkeypatch.setattr(main_module, "execute_interactive", execute)
    url = "/api/repositories/17/archive-export"
    base = "/api/archive-exports"
    data = {"archive": "unassigned", "paths": ["mnt/Öl & Wasser"]}
    auth = admin_headers()
    headers = {"X-BBM-Request": "1"}
    with TestClient(main_module.app) as client:
        assert client.post(url, json=data, headers=headers).status_code == 401
        assert client.post(url, json=data, headers={"Cookie": auth["Cookie"]}).status_code == 403
        for path in ("..", ".", "-option", "/etc", "a/../b", "foo\nbad", ""):
            assert client.post(url, json={**data, "paths": [path]}, headers=auth).status_code == 422
        result = client.post(url, json=data, headers=auth)
        assert result.status_code == 202
        assert started.wait(1)
        key = result.json()["id"]
        target = f"{base}/{key}"
        download = target + "/download"
        assert client.get(download, headers=auth).status_code == 409
        assert client.post(url, json=data, headers=auth).status_code == 409
        assert client.get(base).status_code == 401
        assert client.get(download).status_code == 401
        release.set()
        entry = _await_export(client, auth, key, "ready")
        assert entry["size"] > 0 and str(tmp_path) not in str(entry)
        overrides = main_module.app.dependency_overrides
        try:
            overrides[main_module.require_token] = lambda: AuthUser(5001, "other", "admin", True, False)
            assert client.get(base).json() == []
            assert client.get(download).status_code == 404
            assert client.delete(target, headers=headers).status_code == 404
            overrides[main_module.require_token] = lambda: AuthUser(5002, "viewer", "user", True, False)
            assert client.get(base).status_code == 403
            assert client.get(download).status_code == 403
            assert client.post(url, json=data, headers=headers).status_code == 403
        finally:
            overrides.pop(main_module.require_token, None)
        partial = client.get(download, headers={**auth, "Range": "bytes=0-9"})
        assert partial.status_code == 206 and len(partial.content) == 10
        result = client.get(download, headers=auth)
        assert result.status_code == 200 and result.headers["content-type"] == "application/gzip"
        assert "no-store" in result.headers["cache-control"]
        assert "bbm-export-unassigned.tar.gz" in result.headers["content-disposition"]
        with tarfile.open(fileobj=io.BytesIO(result.content), mode="r:gz") as tar:
            assert tar.extractfile("Öl & Wasser/test").read() == b"abc"
        assert client.get(download, headers=auth).status_code == 404
        assert not list(tmp_path.iterdir())


def test_export_failure_expiry_cancellation_and_restart_cleanup(monkeypatch, tmp_path):
    import gzip

    exports = main_module.archive_exports
    monkeypatch.setattr(exports, "EXPORT_DIR", tmp_path)
    monkeypatch.setattr(exports, "EXPORT_LIFETIME", .4)
    monkeypatch.setattr(main_module, "_prepare_export", lambda repo, data, path: (data.archive, path))
    orphan = tmp_path / (".bbm-export-" + "0" * 32 + ".tar.gz")
    orphan.touch()
    other = tmp_path / "other.tar.gz"
    other.touch()
    started, stopping, release = threading.Event(), threading.Event(), threading.Event()

    async def execute(repo, command):
        archive, path = command
        path.write_bytes(gzip.compress(bytes(512)))
        if archive == "wait":
            started.set()
            try:
                await asyncio.sleep(10)
            finally:
                stopping.set()
                while not release.is_set():
                    await asyncio.sleep(.01)
        if archive == "partial":
            return 1, "", "Include pattern 'foo' never matched."
        if archive == "disconnect":
            return 2, "", "Connection closed by remote host."
        if archive == "exception":
            raise ValueError("private diagnostic")
        if archive == "expire":
            path.write_bytes(gzip.compress(b"x" * 512))
        return 0, "", ""

    monkeypatch.setattr(main_module, "execute_interactive", execute)
    base = "/api/archive-exports"
    auth = admin_headers()
    with TestClient(main_module.app) as client:
        def start(name):
            r = client.post("/api/repositories/4/archive-export", headers=auth,
                            json={"archive": name, "paths": ["folder"]})
            assert r.status_code == 202
            return r.json()["id"]

        assert not orphan.exists() and other.exists()
        for name in ["partial", "exception", "empty", "disconnect"]:
            key = start(name)
            item = _await_export(client, auth, key, "failed")
            assert item["error"] and "private diagnostic" not in str(item)
            if name == "disconnect":
                assert "während des Exports" in item["error"]
            assert client.get(f"{base}/{key}/download", headers=auth).status_code == 409
            assert client.delete(f"{base}/{key}", headers=auth).status_code == 204
            assert list(tmp_path.iterdir()) == [other]
        key = start("expire")
        _await_export(client, auth, key, "ready")
        _await_export(client, auth, key, None)
        assert list(tmp_path.iterdir()) == [other]
        key = start("wait")
        try:
            assert started.wait(1)
            assert client.delete(f"{base}/{key}", headers=auth).status_code == 202
            assert stopping.wait(1)
            _await_export(client, auth, key, "cancelling")
        finally:
            release.set()
        _await_export(client, auth, key, None)
        assert list(tmp_path.iterdir()) == [other]
        start("wait")
    assert list(tmp_path.iterdir()) == [other]
