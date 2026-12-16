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
