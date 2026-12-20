from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone

from sqlalchemy import select

from app.database import Base, SessionLocal, engine
from app.models import Host, Job, NotificationDelivery, Repository, Run
from app import notifications


def _reset_notification_state() -> None:
    notifications.NOTIFICATION_SETTINGS_PATH.unlink(missing_ok=True)
    notifications.HEALTH_NOTIFICATION_STATE_PATH.unlink(missing_ok=True)
    from app.security_store import delete_secret, initialize_security_store
    initialize_security_store()
    for name in (
        notifications.SMTP_PASSWORD_SECRET,
        notifications.WEBHOOK_URL_SECRET,
        notifications.TELEGRAM_TOKEN_SECRET,
    ):
        delete_secret("system", name)
    with SessionLocal() as db:
        db.query(NotificationDelivery).delete()
        db.commit()


def test_failed_backup_is_dispatched_to_generic_webhook(monkeypatch):
    Base.metadata.create_all(engine)
    _reset_notification_state()
    notifications.save_notification_settings(notifications.NotificationSettingsInput(
        enabled=True,
        events=["backup_failed"],
        webhook_enabled=True,
        webhook_kind="generic",
        webhook_url="https://hooks.example.test/secret",
    ))
    captured = {}
    monkeypatch.setattr(notifications, "_post_json", lambda url, payload, timeout: captured.update(
        url=url, payload=payload, timeout=timeout,
    ))
    with SessionLocal() as db:
        suffix = uuid.uuid4().hex[:10]
        host = Host(name=f"notify-host-{suffix}", address="127.0.0.1", username="root")
        repository = Repository(name=f"notify-repo-{suffix}", location=f"/tmp/notify-{suffix}", initialized=True)
        db.add_all([host, repository]); db.flush()
        job = Job(name=f"notify-job-{suffix}", host_id=host.id, repository_id=repository.id)
        db.add(job); db.flush()
        run = Run(
            job_id=job.id, repository_id=repository.id, job_name_snapshot=job.name,
            action="backup", status="failed", error="Connection refused",
            started_at=datetime.now(timezone.utc), finished_at=datetime.now(timezone.utc),
        )
        db.add(run); db.commit(); run_id = run.id

    results = notifications.notify_run_completion(run_id)
    assert results == [{"channel": "webhook", "status": "success", "detail": "Benachrichtigung erfolgreich versendet"}]
    assert captured["url"] == "https://hooks.example.test/secret"
    assert captured["payload"]["event"] == "backup_failed"
    assert captured["payload"]["run_id"] == run_id
    assert "Connection refused" in captured["payload"]["message"]
    with SessionLocal() as db:
        delivery = db.scalar(select(NotificationDelivery).where(NotificationDelivery.run_id == run_id))
        assert delivery is not None
        assert delivery.status == "success"


def test_delivery_failure_is_recorded_and_does_not_raise(monkeypatch):
    Base.metadata.create_all(engine)
    _reset_notification_state()
    notifications.save_notification_settings(notifications.NotificationSettingsInput(
        enabled=True,
        events=["backup_warning"],
        webhook_enabled=True,
        webhook_url="https://hooks.example.test/secret-token",
    ))
    monkeypatch.setattr(notifications, "_post_json", lambda *_args, **_kwargs: (_ for _ in ()).throw(RuntimeError("secret-token failed")))
    with SessionLocal() as db:
        run = Run(
            job_name_snapshot="warning job", action="backup", status="warning",
            warning_summary_json=json.dumps({"total_count": 1, "items": [{"kind": "changed", "path": "/srv/file", "reason": "changed during backup"}]}),
            finished_at=datetime.now(timezone.utc),
        )
        db.add(run); db.commit(); run_id = run.id
    results = notifications.notify_run_completion(run_id)
    assert results[0]["status"] == "failed"
    assert "secret-token" not in results[0]["detail"]
    with SessionLocal() as db:
        delivery = db.scalar(select(NotificationDelivery).where(NotificationDelivery.run_id == run_id))
        assert delivery is not None and delivery.status == "failed"
        assert "secret-token" not in delivery.detail


def test_disabled_notification_center_does_not_contact_channels(monkeypatch):
    Base.metadata.create_all(engine)
    _reset_notification_state()
    called = []
    monkeypatch.setattr(notifications, "_send_webhook", lambda *_args: called.append(True))
    with SessionLocal() as db:
        run = Run(action="backup", status="failed", finished_at=datetime.now(timezone.utc))
        db.add(run); db.commit(); run_id = run.id
    assert notifications.notify_run_completion(run_id) == []
    assert called == []


def test_warning_notification_includes_affected_paths_in_german_message():
    Base.metadata.create_all(engine)
    _reset_notification_state()
    notifications.save_notification_settings(notifications.NotificationSettingsInput(
        enabled=True,
        language="de",
        events=["backup_warning"],
    ))
    with SessionLocal() as db:
        run = Run(
            job_name_snapshot="Warnungsjob",
            action="backup",
            status="warning",
            warning_summary_json=json.dumps({
                "total_count": 2,
                "items": [
                    {"kind": "changed", "path": "/srv/data/live.db", "reason": "file changed while we backed it up"},
                    {"kind": "changed", "path": "/srv/data/cache.db", "reason": "file changed while we backed it up"},
                ],
            }),
            finished_at=datetime.now(timezone.utc),
        )
        db.add(run); db.commit(); run_id = run.id

    message = notifications.build_run_message(run_id)
    assert message is not None
    assert "Warnungsursachen:" in message.body
    assert "changed – file changed while we backed it up" in message.body
    assert "Betroffene Datei/Pfad: /srv/data/live.db" in message.body
    assert "Betroffene Datei/Pfad: /srv/data/cache.db" in message.body


def test_warning_notification_includes_affected_path_in_english_message():
    Base.metadata.create_all(engine)
    _reset_notification_state()
    notifications.save_notification_settings(notifications.NotificationSettingsInput(
        enabled=True,
        language="en",
        events=["backup_warning"],
    ))
    with SessionLocal() as db:
        run = Run(
            job_name_snapshot="Warning job",
            action="backup",
            status="warning",
            warning_summary_json=json.dumps({
                "total_count": 1,
                "items": [{"kind": "changed", "path": "/srv/data/live.db", "reason": "file changed while we backed it up"}],
            }),
            finished_at=datetime.now(timezone.utc),
        )
        db.add(run); db.commit(); run_id = run.id

    message = notifications.build_run_message(run_id)
    assert message is not None
    assert "Warnings:" in message.body
    assert "Affected file/path: /srv/data/live.db" in message.body


def test_system_health_notifications_are_transition_based(monkeypatch, tmp_path):
    Base.metadata.create_all(engine)
    _reset_notification_state()
    state_path = tmp_path / "health-state.json"
    monkeypatch.setattr(notifications, "HEALTH_NOTIFICATION_STATE_PATH", state_path)
    notifications.save_notification_settings(notifications.NotificationSettingsInput(
        enabled=True,
        system_health_notifications=True,
        webhook_enabled=True,
        webhook_url="https://hooks.example.test/health-secret",
    ))
    sent = []
    monkeypatch.setattr(notifications, "_post_json", lambda url, payload, timeout: sent.append(payload))
    degraded = {
        "status": "degraded", "database": True, "authentication": True,
        "scheduler": True, "repository_sshd": False,
    }
    healthy = {
        "status": "ok", "database": True, "authentication": True,
        "scheduler": True, "repository_sshd": True,
    }

    assert notifications.notify_system_health_observation(degraded, confirmations=2) == []
    second = notifications.notify_system_health_observation(degraded, confirmations=2)
    assert second and second[0]["status"] == "success"
    assert sent[-1]["event"] == "system_health_degraded"
    assert notifications.notify_system_health_observation(degraded, confirmations=2) == []

    assert notifications.notify_system_health_observation(healthy, confirmations=2) == []
    recovered = notifications.notify_system_health_observation(healthy, confirmations=2)
    assert recovered and recovered[0]["status"] == "success"
    assert sent[-1]["event"] == "system_health_restored"
    assert notifications.notify_system_health_observation(healthy, confirmations=2) == []


def test_system_health_notification_can_send_when_delivery_log_database_fails(monkeypatch, tmp_path):
    Base.metadata.create_all(engine)
    _reset_notification_state()
    monkeypatch.setattr(notifications, "HEALTH_NOTIFICATION_STATE_PATH", tmp_path / "health-state.json")
    notifications.save_notification_settings(notifications.NotificationSettingsInput(
        enabled=True,
        system_health_notifications=True,
        webhook_enabled=True,
        webhook_url="https://hooks.example.test/health-secret",
    ))
    sent = []
    monkeypatch.setattr(notifications, "_post_json", lambda url, payload, timeout: sent.append(payload))
    monkeypatch.setattr(notifications, "_record_delivery", lambda *_args, **_kwargs: (_ for _ in ()).throw(RuntimeError("database unavailable")))
    degraded = {
        "status": "degraded", "database": False, "authentication": True,
        "scheduler": True, "repository_sshd": True,
    }
    results = notifications.notify_system_health_observation(degraded, confirmations=1)
    assert results == [{"channel": "webhook", "status": "success", "detail": "Benachrichtigung erfolgreich versendet"}]
    assert sent and sent[-1]["event"] == "system_health_degraded"


def test_system_health_notifications_can_be_disabled_independently(monkeypatch, tmp_path):
    Base.metadata.create_all(engine)
    _reset_notification_state()
    monkeypatch.setattr(notifications, "HEALTH_NOTIFICATION_STATE_PATH", tmp_path / "health-state.json")
    notifications.save_notification_settings(notifications.NotificationSettingsInput(
        enabled=True,
        system_health_notifications=False,
        webhook_enabled=True,
        webhook_url="https://hooks.example.test/health-secret",
    ))
    called = []
    monkeypatch.setattr(notifications, "_post_json", lambda *_args, **_kwargs: called.append(True))
    degraded = {
        "status": "degraded", "database": True, "authentication": True,
        "scheduler": False, "repository_sshd": True,
    }
    assert notifications.notify_system_health_observation(degraded, confirmations=1) == []
    assert called == []


def _failed_email(monkeypatch, *, language="de", excerpts=True, action="backup",
                  error="", preview="", file_log="", webhook=False, exit_code=None):
    """Exercise routing and MIME composition without an external mail server."""
    from app import notification_failures, run_logs

    Base.metadata.create_all(engine)
    settings = notifications.default_notification_settings()
    settings.update(
        enabled=True, language=language, include_error_excerpt=excerpts,
        smtp_enabled=True, smtp_security="none", smtp_host="smtp.example.test",
        email_from="bbm@example.test", email_recipients=["admin@example.test"],
        webhook_enabled=webhook,
    )
    monkeypatch.setattr(notifications, "load_notification_settings", lambda: settings)
    sent, hooks = [], []

    class Mailbox:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            pass

        def ehlo(self):
            pass

        def send_message(self, message):
            sent.append(message)

    monkeypatch.setattr(notifications.smtplib, "SMTP", lambda *_args, **_kwargs: Mailbox())
    monkeypatch.setattr(notifications, "get_system_secret", lambda _key: None)
    monkeypatch.setattr(notifications, "_send_webhook", lambda _settings, message: hooks.append(message))
    with SessionLocal() as db:
        run = Run(
            job_name_snapshot="Nightly", action=action, status="failed", error=error,
            trigger_type="schedule", schedule_name_snapshot="Night", log_output=preview,
            started_at=datetime(2026, 1, 1, 1, tzinfo=timezone.utc),
            finished_at=datetime(2026, 1, 2, 2, 3, 5, tzinfo=timezone.utc),
            command_preview="private command", output="private stdout",
        )
        db.add(run)
        db.commit()
        run_id = run.id
    if file_log:
        run_logs.append_run_log(run_id, file_log, max_bytes=0)
    else:
        def unexpected_read(*_args, **_kwargs):
            raise AssertionError("Unexpected file log read")
        monkeypatch.setattr(notification_failures, "read_run_log", unexpected_read)
    try:
        results = notifications.notify_run_completion(run_id, exit_code=exit_code)
        assert results[0]["channel"] == "email" and results[0]["status"] == "success"
        assert len(sent) == 1
        with SessionLocal() as db:
            delivery = db.scalar(select(NotificationDelivery).where(
                NotificationDelivery.run_id == run_id, NotificationDelivery.channel == "email",
            ))
            assert delivery.title == str(sent[0]["Subject"])
            assert db.get(Run, run_id).status == "failed"
        return str(sent[0]["Subject"]), sent[0].get_content(), hooks
    finally:
        if file_log:
            run_logs.delete_run_log(run_id)


def test_failed_mail_identifies_integrity_error_hidden_behind_incident_id(monkeypatch):
    subject, body, hooks = _failed_email(
        monkeypatch, action="restore", webhook=True,
        error="Unerwarteter interner Fehler. Fehler-ID: BBM-1234ABCD",
        file_log="A /path/no space left on device\n" + "A /tmp/file\n" * 8000
        + "Traceback (most recent call last):\n"
        + '  File "private.py", line 9\n'
        + "borg.helpers.errors.IntegrityError: Data integrity error: "
          "Segment entry checksum mismatch [segment 52, offset 9987]\n"
        + "sys.argv: ['token=secret']\nSSH_ORIGINAL_COMMAND: private command\n",
    )
    assert "Wiederherstellung fehlgeschlagen" in subject and "Integritätsfehler" in subject
    assert "Nightly" in subject
    assert body.startswith("Ursache: Borg meldet einen Integritätsfehler")
    assert "Segment 52, Offset 9987" in body and "BBM-1234ABCD" in body
    assert "Nächste Prüfung" in body and "Dauer: 25:03:05" in body and "Zeitplan: Night" in body
    assert all(value not in body + subject for value in ("private", "secret", "Traceback", "sys.argv", "SSH_ORIGINAL"))
    assert len(hooks) == 1 and "Segment 52" not in hooks[0].body
    assert "Integritätsfehler" not in hooks[0].title


def test_failed_mail_uses_preview_when_exit_code_is_all_that_remains(monkeypatch):
    subject, body, _ = _failed_email(
        monkeypatch, language="en", error="Exit code: 255",
        preview='{"type":"log_message","levelname":"ERROR","message":"ssh: Connection refused token=secret"}',
    )
    assert "Connection refused" in subject and "Exit code: 255" in body
    assert "Next check:" in body and "Duration: 25:03:05" in body
    assert "secret" not in body and "private" not in body


def test_failed_mail_prefers_command_status_over_log_text(monkeypatch):
    subject, body, _ = _failed_email(monkeypatch, error="Connection refused\nExit code: 2", exit_code=255)
    assert "Verbindung abgelehnt" in subject
    assert "Rückgabecode: 255" in body and body.count("Rückgabecode:") == 1


def test_disabled_diagnostics_omit_reason_and_do_not_read_file_log(monkeypatch):
    subject, body, _ = _failed_email(monkeypatch, excerpts=False, error="No space left on device, token=secret", exit_code=2)
    assert "Nightly" in subject and "Ausführung: #" in body
    assert all(value not in subject + body for value in ("Speicherplatz", "secret", "No space", "Ursache", "Rückgabecode"))


def test_failed_saved_ssh_action_never_includes_command_or_output(monkeypatch):
    subject, body, _ = _failed_email(monkeypatch, action="ssh-command", error="permission denied secret-token",
                                      preview="connection refused and private data")
    assert "Ursache nicht eindeutig" in body
    assert all(value not in subject + body for value in ("private", "secret", "verweigert", "abgelehnt"))


def test_failure_mail_does_not_infer_a_cause_from_progress_or_file_names(monkeypatch):
    subject, body, _ = _failed_email(
        monkeypatch, error="Exit code: 2", file_log=(
            'A /tmp/Connection refused\nHINWEIS: Permission denied\n'
            '{"type":"file_status","path":"no space left on device"}\n'
            '{"type":"log_message","levelname":"WARNING","message":"Input/output error"}\n'
            "unknown exception password=secret\n"
        ),
    )
    assert "Ursache nicht eindeutig" in subject and "Rückgabecode: 2" in body
    assert "Ausführungen" in body and "secret" not in body


def test_failure_summary_recognizes_borg_and_manager_failures():
    from app.notification_failures import failure_summary

    for raw, de, en in [
        ("Stillstand bestätigt. Seit 240 Minuten kein Backup-Fortschritt.", "Stillstand", "stalled"),
        ("Maximale Backup-Laufzeit von 90 Min. erreicht.", "Laufzeitlimit", "time limit"),
        ("NFS-Repository vor Backup nicht verfügbar: timeout", "Mount", "mount"),
        ("SPEICHERPLATZ-SPERRE: 95%", "Speicherplatzschutz", "Storage guard"),
        ("Failed to create/acquire the lock", "Sperre", "lock"),
        ("Permission denied (publickey).", "Anmeldung", "Authentication"),
        ("PermissionError: [Errno 13] Permission denied: '/private'", "Zugriff", "Permission"),
        ("ssh: Host key verification failed.", "Hostschlüssel", "SSH host key"),
        ("Connection timed out", "Zeitüberschreitung", "timed out"),
        ("[Errno 5] Input/output error", "Ein-/Ausgabe", "I/O"),
        ("No space left on device\nConnection closed by remote host", "Speicherplatz", "No space"),
        ("Repository ist deaktiviert", "deaktiviert", "disabled"),
        ("FEHLER: Alternatives Restore-Ziel ist nicht leer: /private", "Daten", "not empty"),
    ]:
        for language, expected in (("de", de), ("en", en)):
            reason, lines = failure_summary(Run(id=3, action="backup", error=raw), language)
            assert expected in reason and "private" not in "".join(lines)
            if "240" in raw or "90" in raw:
                assert ("240 min" if "240" in raw else "90 min") in " ".join(lines)


def test_exit_137_mail_precedes_relocation_warning(monkeypatch):
    subject, body, _ = _failed_email(monkeypatch, error="Warning: was previously located at", exit_code=137)
    assert "Möglicher RAM-Mangel" in subject and "137" in body and "Swap" in body
    subject, body, _ = _failed_email(monkeypatch, language="en", error="Exit code: 137", exit_code=None)
    assert "Possible memory shortage" in subject and "137" in body and "OOM" in body


def test_exit_137_after_warning_in_service_and_api(monkeypatch):
    import asyncio
    from app import main, service
    from app.runner import Command

    Base.metadata.create_all(engine)
    monkeypatch.setattr(service, "notify_run_completion", lambda *_args, **_kw: None)
    with SessionLocal() as db:
        row = Run(action="confirm-location", status="queued")
        db.add(row)
        db.commit()
        rid = row.id
    command = Command(["sh", "-c", "echo 'Warning: was previously located at /old' >&2; echo Killed >&2; exit 137"], "test")
    asyncio.run(service.execute_run(rid, command, refresh_size_after=False))
    with SessionLocal() as db:
        row = db.get(Run, rid)
        assert row.status == "failed" and "previously" in row.error
        for details in (True, False):
            result = main.run_json(row, include_details=details)
            assert "137" in result["diagnosis"]["title"] and "RAM" in result["diagnosis"]["title"]
            if details:
                assert "Exit code: 137" in result["error"]
        row.status = "cancelled"
        assert not main.run_json(row)["diagnosis"]
