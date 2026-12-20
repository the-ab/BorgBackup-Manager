from __future__ import annotations

import asyncio
import time

import pytest
from fastapi.testclient import TestClient

from app import main, runner, service
from app.database import SessionLocal
from app.models import Host, Repository, Run
from app.repository_diagnostics import probe_diagnosis
from app.restore_endpoint import DEVICE_ENDPOINTS_KEY, SSH_ADDRESSES_KEY
from app.vault import load_repository_environment
from tests.auth_helpers import admin_headers


@pytest.fixture
def api():
    with TestClient(main.app, headers=admin_headers()) as client:
        yield client


def repository_fields():
    return dict(name=f"routes-{time.time_ns()}", managed=False, location="ssh://backup@nas:23/./archive",
                scan_external_host_key=False, encryption_mode="none", borg_server_version="1.4")


def create_repo(api):
    fields = repository_fields()
    response = api.post("/api/repositories", json={
        **fields, "external_ssh_addresses": ["nas.lan", "[2001:db8::1]:2200"],
        "external_known_hosts": "[nas]:23 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEUdWrG3dnKa9pj3X6CSpTSHZ2jwzp1UgSyGgtyY+XJf",
    })
    assert response.status_code == 201, response.text
    return fields, response.json()["id"]


def device_fields():
    return dict(name=f"device-{time.time_ns()}", address="192.0.2.2", port=22, username="backup",
                host_key="host.example ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEtesthostkeymaterial")


def test_repository_key_comment_survives_legacy_read_and_edit(api):
    from app.vault import get_repository_secret

    fields, rid = create_repo(api)
    with SessionLocal() as db:
        repo = db.get(Repository, rid)
        saved = repo.external_ssh_public_key
        assert saved.endswith(f" bbm-repository-{rid}")
        private = get_repository_secret(rid, "external_ssh_private_key")
        assert private
        legacy = saved.rsplit(" ", 1)[0] + " bbm-repository-new"
        repo.external_ssh_public_key = legacy
        repo.initialized = True
        repo.external_storage_total_bytes = 123456
        db.commit()

    listed = next(r for r in api.get("/api/repositories").json() if r["id"] == rid)
    assert listed["external_ssh_public_key"] == saved
    with SessionLocal() as db:
        assert db.get(Repository, rid).external_ssh_public_key == legacy
    result = api.put(f"/api/repositories/{rid}", json=fields)
    assert result.status_code == 200 and result.json()["initialized"]
    assert result.json()["external_ssh_public_key"] == saved
    with SessionLocal() as db:
        repo = db.get(Repository, rid)
        assert repo.external_ssh_public_key == saved
        assert repo.external_storage_total_bytes == 123456
    assert get_repository_secret(rid, "external_ssh_private_key") == private


def test_imported_key_uses_each_repository_id_and_retains_key_material(api):
    from app.external_repository import generate_ed25519_keypair, repository_public_key

    private, public = generate_ed25519_keypair("custom-comment")
    assert repository_public_key(public, 123) == public
    assert repository_public_key(None, 123) is None
    ids = set()
    for _ in range(2):
        fields = repository_fields()
        result = api.post("/api/repositories", json={
            **fields, "generate_external_ssh_key": False,
            "external_ssh_private_key": private, "external_known_hosts": "[nas]:23 " + public,
        })
        assert result.status_code == 201
        row = result.json()
        rid = row["id"]
        ids.add(rid)
        assert row["external_ssh_public_key"] == public.rsplit(" ", 1)[0] + f" bbm-repository-{rid}"
        rotated = api.put(f"/api/repositories/{rid}", json={**fields, "generate_external_ssh_key": True})
        assert rotated.status_code == 200
        replacement = rotated.json()["external_ssh_public_key"]
        assert replacement.endswith(f" bbm-repository-{rid}")
        assert replacement != row["external_ssh_public_key"]
    assert len(ids) == 2


def test_device_choices_round_trip_across_editors_and_jobs(api):
    fields, rid = create_repo(api)
    url = f"/api/repositories/{rid}"
    address = "[2001:db8::1]:2200"
    host = device_fields()
    created = api.post("/api/hosts", json={**host, "repository_ssh_endpoints": {str(rid): "nas.lan"}})
    assert created.status_code == 201
    hid = created.json()["id"]
    peer = api.post("/api/hosts", json=device_fields()).json()["id"]
    with SessionLocal() as db:
        db.get(Repository, rid).initialized = True
        db.commit()

    def routes():
        return next(r for r in api.get("/api/repositories").json() if r["id"] == rid)["external_ssh_endpoints"]

    def job(name, **options):
        return dict(name=name, host_id=hid, repository_id=rid, source_paths=["/documents"], **options)

    assert routes() == {str(hid): "nas.lan"}
    assert api.put(f"/api/hosts/{hid}", json=host).status_code == 200
    a = api.post("/api/jobs", json=job("a-" + host["name"])).json()
    assert a["external_ssh_endpoint"] == "nas.lan"
    b = api.post("/api/jobs", json=job("b-" + host["name"], external_ssh_endpoint=address)).json()
    assert b["external_ssh_endpoint"] == address
    assert routes() == {str(hid): address}
    jobs = {j["id"]: j for j in api.get("/api/jobs").json()}
    assert jobs[a["id"]]["external_ssh_endpoint"] == address

    # A pre-1.5.5 client can still edit the repository or job without losing the selection.
    response = api.put(url, json={**fields, "extra_env": {"BORG_LOCK_WAIT": "15"}})
    assert response.status_code == 200
    updated = response.json()
    assert updated["external_ssh_addresses"] == ["nas.lan", address]
    assert updated["external_ssh_endpoints"] == {str(hid): address}
    assert updated["initialized"] and updated["borg_server_version"] == "1.4"
    assert updated["location"] == fields["location"]
    assert updated["extra_env"] == {"BORG_LOCK_WAIT": "15", "BORG_REMOTE_PATH": "borg-1.4"}
    with SessionLocal() as db:
        assert load_repository_environment(db.get(Repository, rid)) == updated["extra_env"]
    assert api.put(f"/api/jobs/{a['id']}", json=job(a["name"])).status_code == 200
    assert api.put(url, json={**fields, "external_ssh_addresses": ["nas.lan"]}).status_code == 409
    assert routes() == {str(hid): address}
    assert api.put(f"/api/jobs/{a['id']}", json=job(a["name"], external_ssh_endpoint=None)).status_code == 200
    assert routes() == {}
    assert api.put(url, json={**fields, "external_ssh_addresses": ["nas.lan"]}).status_code == 200
    assert api.put(f"/api/jobs/{a['id']}", json=job(a["name"], external_ssh_endpoint=address)).status_code == 409
    assert routes() == {}
    assert api.put(f"/api/hosts/{peer}", json={
        **device_fields(), "repository_ssh_endpoints": {str(rid): "nas.lan"}
    }).status_code == 200
    assert routes() == {str(peer): "nas.lan"}
    assert api.delete(f"/api/hosts/{peer}").status_code == 204
    assert routes() == {}


def test_concurrent_device_choice_survives_repository_key_scan(api, monkeypatch):
    fields, rid = create_repo(api)
    hid = api.post("/api/hosts", json=device_fields()).json()["id"]
    prepare = main.prepare_external_repository_credentials

    async def concurrent_save(data, existing):
        credentials = await prepare(data, existing)
        with SessionLocal() as db:
            main._assign_host_endpoints(db, hid, {str(rid): "nas.lan"})
            db.commit()
        return credentials

    monkeypatch.setattr(main, "prepare_external_repository_credentials", concurrent_save)
    response = api.put(f"/api/repositories/{rid}", json={**fields, "external_ssh_addresses": []})
    assert response.status_code == 409 and "neu laden" in response.json()["detail"]
    repo = next(r for r in api.get("/api/repositories").json() if r["id"] == rid)
    assert repo["external_ssh_endpoints"] == {str(hid): "nas.lan"}
    assert "nas.lan" in repo["external_ssh_addresses"]


def test_stale_job_route_cannot_overwrite_another_device(api):
    from fastapi import HTTPException

    _, rid = create_repo(api)
    first, second = [api.post("/api/hosts", json=device_fields()).json()["id"] for _ in range(2)]
    with SessionLocal() as stale, SessionLocal() as fresh:
        repo = stale.get(Repository, rid)
        main._assign_host_endpoints(fresh, first, {str(rid): "nas.lan"})
        fresh.commit()
        with pytest.raises(HTTPException) as error:
            main._assign_device_endpoint(stale, repo, second, "[2001:db8::1]:2200")
        assert error.value.status_code == 409
    updated = next(r for r in api.get("/api/repositories").json() if r["id"] == rid)
    assert updated["external_ssh_endpoints"] == {str(first): "nas.lan"}


def test_invalid_or_stale_route_rolls_back_host_save(api):
    _, rid = create_repo(api)
    for choices, expected in (({str(rid): "other.example"}, 409), ({"99999999": "nas.lan"}, 400),
                              ({"0": "nas.lan"}, 422), ({"-1": "nas.lan"}, 422)):
        host = device_fields()
        result = api.post("/api/hosts", json={**host, "repository_ssh_endpoints": choices})
        assert result.status_code == expected
        with SessionLocal() as db:
            assert db.query(Host).filter_by(name=host["name"]).first() is None


@pytest.mark.parametrize("invalid", [
    ["ssh://user@nas:22"], ["bad host"], ["-oProxyCommand=bad"], ["server\nid"], ["host:0"],
    ["host:65536"], ["fe80::1"], ["[::1]:123456"], ["bad;host"], ["127.0.0.256"],
    ["NAS", "nas:23"], ["[::1]", "[0:0:0:0:0:0:0:1]:23"], [""],
])
def test_bad_addresses_rejected_before_credentials(api, invalid):
    result = api.post("/api/repositories", json={**repository_fields(), "external_ssh_addresses": invalid})
    assert result.status_code == 422


def test_address_list_requires_ssh_and_cannot_be_injected_in_environment(api):
    assert api.post("/api/repositories", json={"name": "local", "external_ssh_addresses": ["host"]}).status_code == 422
    fields = repository_fields()
    assert api.post("/api/repositories", json={**fields, "location": "/tmp/local", "external_ssh_addresses": ["host"]}).status_code == 422
    for key in (DEVICE_ENDPOINTS_KEY, SSH_ADDRESSES_KEY):
        assert api.post("/api/repositories", json={**fields, "extra_env": {key: "host"}}).status_code == 422


@pytest.mark.parametrize("error,reason", [
    ("Connection timed out", "Zeitüberschreitung"), ("No route to host", "Ziel nicht erreichbar"),
    ("Network is unreachable", "Ziel nicht erreichbar"), ("Connection refused", "Verbindung abgelehnt"),
    ("Could not resolve hostname", "Name nicht auflösbar"),
    ("Host key verification failed.", "Hostschlüssel"), ("Permission denied (publickey).", "Anmeldung"),
])
def test_ssh_failure_differentiates_both_connections(error, reason):
    for prefix, leg in (("ssh: ", "Der Manager"), ("=== Repository-Verbindung ===\nRemote: ssh: ", "Das Gerät")):
        result = probe_diagnosis(prefix + error + "\nConnection closed by remote host. Is borg working on the server?")
        assert reason in result["title"] and leg in result["detail"]
    assert probe_diagnosis("Failed to create/acquire the lock (timeout)") is None
    assert probe_diagnosis("The repository at location x was previously located at y\nRepository access aborted") is None


def test_failed_device_probe_retains_safe_cause_in_run_and_error_tab(api, monkeypatch):
    async def timeout(*args, **kwargs):
        return 2, "=== Borg-Client ===\n=== Repository-Verbindung ===", (
            "Remote: ssh: connect to host private.example port 23: Connection timed out\n"
            "Connection closed by remote host. Is borg working on the server?\n"
            "Traceback (most recent call last):\n  File \"hidden-diagnostic.py\"\nValueError: raw-internal"
        )

    monkeypatch.setattr(service, "execute", timeout)
    monkeypatch.setattr(service, "log_unexpected_exception", lambda *a, **k: "BBM-12345678")
    with SessionLocal() as db:
        row = Run(action="probe", status="queued", command_preview="probe")
        db.add(row)
        db.commit()
        run_id = row.id
    asyncio.run(service.execute_run(run_id, runner.Command(["true"], "probe"), refresh_size_after=False))
    result = api.get(f"/api/runs/{run_id}").json()
    assert result["status"] == "failed"
    assert "Zeitüberschreitung" in result["diagnosis"]["title"]
    assert "Das Gerät" in result["diagnosis"]["detail"]
    assert "Firewall" in result["diagnosis"]["action"]
    assert "Zeitüberschreitung" in result["error"] and "BBM-12345678" in result["error"]
    assert not any(word in result["error"] for word in ("Traceback", "private.example", "raw-internal"))
