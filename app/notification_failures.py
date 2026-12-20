"""Short, localized failure explanations. Never copy free-form log text into mail."""
from __future__ import annotations

import json
import re
from dataclasses import dataclass

from app.log_filter import strip_borg_item_lines
from app.models import Run
from app.run_logs import read_run_log
from app.time_utils import APP_TIMEZONE, ensure_utc


@dataclass(frozen=True)
class Cause:
    markers: tuple[str, ...]
    de: tuple[str, str]
    en: tuple[str, str]


# Prefer explicit monitor decisions and specific errors over follow-on symptoms
# such as "connection closed" or the final nonzero exit status.
_CAUSES = (
    Cause(("stillstand bestätigt",),
          ("Backup wegen Stillstand beendet", "E/A und Erreichbarkeit von Gerät und Repository prüfen."),
          ("Backup stalled", "Check I/O and connectivity on the device and repository.")),
    Cause(("maximale backup-laufzeit von",),
          ("Laufzeitlimit des Backups erreicht", "Laufzeitlimit im Job mit der üblichen Dauer vergleichen."),
          ("Backup time limit reached", "Compare the job time limit with its usual duration.")),
    Cause(("nfs-repository nicht verfügbar", "nfs-repository vor backup nicht verfügbar", "stale file handle"),
          ("Netzwerk-Mount nicht verfügbar", "NFS-Server und Mount prüfen. Vor einem Neustart prüfen, ob Borg noch läuft."),
          ("Network mount unavailable", "Check the NFS server and mount. Check for active Borg processes before retrying.")),
    Cause(("dateisystembelegung konnte nicht geprüft", "externe speicherplatz-sperre: dateisystembelegung"),
          ("Speicherbelegung nicht ermittelbar", "Zugriff auf die Speicherabfrage am Repository prüfen."),
          ("Cannot determine disk usage", "Check access to disk usage information on the repository host.")),
    Cause(("speicherplatz-sperre",),
          ("Speicherplatzschutz hat den Lauf gestoppt", "Belegung und eingestellten Grenzwert am Repository prüfen."),
          ("Storage guard stopped the run", "Check repository disk usage and the configured threshold.")),
    Cause(("segment entry checksum mismatch", "data integrity error", "integrityerror"),
          ("Borg meldet einen Integritätsfehler", "Datenträger und Repository prüfen. Vor Reparaturen eine unabhängige Kopie sichern."),
          ("Borg reported an integrity error", "Check the storage and repository. Make an independent copy before repairs.")),
    Cause(("no space left on device", "disk full", "[errno 28]"),
          ("Kein freier Speicherplatz", "Freien Platz und Inodes auf den beteiligten Dateisystemen prüfen."),
          ("No space left on device", "Check free space and inodes on the affected filesystems.")),
    Cause(("disk quota exceeded",),
          ("Speicherquote überschritten", "Kontingent des Benutzers und des Datasets prüfen."),
          ("Disk quota exceeded", "Check the user and dataset quotas.")),
    Cause(("input/output error", "i/o error", "[errno 5]"),
          ("Ein-/Ausgabefehler", "Systemprotokolle, Datenträger und Mounts auf beiden Seiten prüfen."),
          ("I/O error", "Check system logs, storage and mounts on both ends.")),
    Cause(("read-only file system",),
          ("Dateisystem ist schreibgeschützt", "Mount-Status und Dateisystemfehler prüfen."),
          ("Read-only filesystem", "Check mount status and filesystem errors.")),
    Cause(("was previously located at", "unter einer früheren url gespeichert"),
          ("Repository-Standort geändert", "Repository-Identität prüfen und den Standort nur bei beabsichtigtem Wechsel bestätigen."),
          ("Repository location changed", "Verify the repository identity and confirm the move only if intended.")),
    Cause(("host key verification failed", "remote host identification has changed", "ssh-fingerprint", "ssh-hostkey-prüfung fehlgeschlagen"),
          ("SSH-Hostschlüssel nicht bestätigt", "Fingerprint über einen unabhängigen, vertrauenswürdigen Zugang vergleichen."),
          ("SSH host key not verified", "Compare the fingerprint using an independent, trusted channel.")),
    Cause(("permission denied (publickey", "no more authentication methods", "ssh-anmeldung abgelehnt", "authentication failed"),
          ("Anmeldung abgelehnt", "Benutzer, SSH-Schlüssel und Berechtigungen der Gegenstelle prüfen."),
          ("Authentication failed", "Check the remote account, SSH key and permissions.")),
    Cause(("permission denied", "[errno 13]", "zugriff auf repository-datei verweigert"),
          ("Zugriff verweigert", "Lese- und Schreibrechte des ausführenden Benutzers am betroffenen Pfad prüfen."),
          ("Permission denied", "Check the executing user's read and write permissions on the affected path.")),
    Cause(("failed to create/acquire the lock", "lock timeout", "locktimeout", "lock.exclusive", "cache des managers ist gesperrt"),
          ("Borg konnte keine Sperre erhalten", "Parallele Borg-Läufe und Cache-Sperren prüfen. Aktive Sperren nicht entfernen."),
          ("Borg could not acquire a lock", "Check concurrent Borg runs and cache locks. Do not remove active locks.")),
    Cause(("incorrect passphrase", "wrong passphrase", "passphrase supplied is incorrect", "passphrase wurde abgelehnt"),
          ("Repository-Passphrase abgelehnt", "Passphrase und Verschlüsselungsmodus des Repositorys prüfen."),
          ("Repository passphrase rejected", "Check the repository passphrase and encryption mode.")),
    Cause(("not a valid repository", "not a borg repository", "repository does not exist", "kein vorhandenes borg-repository", "repository ist nicht initialisiert"),
          ("Borg-Repository nicht gefunden", "Repository-Pfad, Mount und Initialisierung prüfen."),
          ("Borg repository not found", "Check the repository path, mount and initialization.")),
    Cause(("borg: command not found", "borg: not found", "borg ist auf der externen gegenstelle nicht verfügbar"),
          ("Borg nicht verfügbar", "Borg-Installation und eingestellten Programmpfad auf der Gegenstelle prüfen."),
          ("Borg unavailable", "Check the Borg installation and configured executable path on the remote host.")),
    Cause(("could not resolve hostname", "name or service not known", "temporary failure in name resolution", "nicht aufgelöst werden"),
          ("Namensauflösung fehlgeschlagen", "Hostnamen und DNS auf dem ausführenden Gerät prüfen."),
          ("Host name lookup failed", "Check the host name and DNS on the executing device.")),
    Cause(("no route to host", "network is unreachable", "host is unreachable"),
          ("Netzwerkziel nicht erreichbar", "Netzwerkverbindung, Route und Firewall prüfen."),
          ("Network destination unreachable", "Check connectivity, routing and firewall rules.")),
    Cause(("connection refused", "ssh-verbindung wurde abgelehnt"),
          ("Verbindung abgelehnt", "Zieladresse, Port und Dienst auf der Gegenstelle prüfen."),
          ("Connection refused", "Check the destination address, port and remote service.")),
    Cause(("connection timed out", "operation timed out", "connect timeout", "verbindung zum externen repository ist in ein zeitlimit"),
          ("Zeitüberschreitung der Verbindung", "Erreichbarkeit, Port und Firewall prüfen."),
          ("Connection timed out", "Check connectivity, port and firewall rules.")),
    Cause(("command timed out",),
          ("Zeitlimit des Befehls erreicht", "Laufzeit, Fortschritt und eingestelltes Zeitlimit prüfen."),
          ("Command timed out", "Check the running time, progress and configured time limit.")),
    Cause(("alternatives restore-ziel ist nicht leer",),
          ("Restore-Ziel enthält bereits Daten", "Leeres Verzeichnis wählen oder den Umgang mit vorhandenen Dateien im Restore prüfen."),
          ("Restore destination is not empty", "Choose an empty directory or review how the restore handles existing files.")),
    Cause(("restore-ziel ist kein verzeichnis", "restore-ziel darf kein symbolischer link sein"),
          ("Ungültiges Restore-Ziel", "Als Ziel ein Verzeichnis ohne symbolische Verknüpfung wählen."),
          ("Invalid restore destination", "Select a directory that is not a symbolic link.")),
    Cause(("no such file or directory", "datei fehlt:", "[errno 2]"),
          ("Datei oder Verzeichnis fehlt", "Pfade und eingebundene Dateisysteme in der Ausführung prüfen."),
          ("File or directory missing", "Check the paths and mounted filesystems for this run.")),
    Cause(("verwaltetes repository ist nicht verfügbar", "repository-speicherplatz konnte nicht geprüft werden"),
          ("Repository-Speicher nicht erreichbar", "Mount und Zugriff auf das Repository am Manager prüfen."),
          ("Repository storage unavailable", "Check the mount and repository access on the manager.")),
    Cause(("repository ist deaktiviert", "gerät ist deaktiviert", "job ist deaktiviert", "job is disabled"),
          ("Job, Gerät oder Repository deaktiviert", "Zuweisungen und Aktivierung im Zeitplan und Job prüfen."),
          ("Job, device or repository disabled", "Check assignments and enabled states in the schedule and job.")),
    Cause(("connection closed", "connection reset", "broken pipe", "verbindung vor dem öffnen des repositorys beendet"),
          ("Verbindung abgebrochen", "Netzwerk und Protokolle der Gegenstelle zum Abbruchzeitpunkt prüfen."),
          ("Connection interrupted", "Check the network and remote logs at the time of failure.")),
)


def _events(text: str) -> str:
    """Ignore file-list activity, BBM notices and Borg progress JSON."""
    lines = []
    for line in strip_borg_item_lines(text).splitlines():
        line = line.strip()
        if line.startswith(("HINWEIS:", "BACKUP-JOB:", "QUELLPFADE:", "REPOSITORY:", "GERÄT:", "sys.argv:", "SSH_ORIGINAL_COMMAND:", "File \"")):
            continue
        if line.startswith("{"):
            try:
                entry = json.loads(line)
            except (ValueError, RecursionError):
                continue
            if entry.get("type") != "log_message" or entry.get("levelname") in {"DEBUG", "INFO", "WARNING"}:
                continue
            line = str(entry.get("message", ""))
        lines.append(line)
    return "\n".join(lines).lower()


def _match(text: str) -> Cause | None:
    return next((cause for cause in _CAUSES if any(key in text for key in cause.markers)), None)


def failure_summary(run: Run, language: str, *, exit_code: int | None = None) -> tuple[str, list[str]]:
    """Extract only known causes, numeric details and BBM incident references."""
    en = language == "en"
    text = ""
    cause = None
    if exit_code is None and (run.error or "").splitlines()[-1:] == ["Exit code: 137"]:
        exit_code = 137
    if exit_code == 137:
        cause = Cause(
            (), ("Möglicher RAM-Mangel", "RAM, Swap und das Kernelprotokoll des ausführenden Geräts auf OOM-Meldungen prüfen."),
            ("Possible memory shortage", "Check RAM, swap and the kernel log for OOM messages on the executing device."),
        )
    elif run.action != "ssh-command":
        # A debug-log ID or a wrapper exit code may be all that survived
        # filtering. Consult the bounded run log only when needed.
        text = _events(run.error or "")
        cause = _match(text)
        if not cause:
            text += "\n" + _events(run.log_output or "")
            cause = _match(text)
        if not cause:
            text += "\n" + _events(read_run_log(run.id, max_bytes=64 * 1024) or "")
            cause = _match(text)
    if cause:
        reason, hint = cause.en if en else cause.de
    elif en:
        reason, hint = "Cause undetermined", f"Open run #{run.id} in Runs and review the last error."
    else:
        reason, hint = "Ursache nicht eindeutig", f"Unter Ausführungen den Lauf #{run.id} öffnen und die letzte Fehlermeldung prüfen."

    lines = [("Cause: " if en else "Ursache: ") + reason]
    segment = re.search(r"segment entry checksum mismatch\s*\[segment (\d{1,20}), offset (\d{1,20})\]", text)
    if segment:
        lines.append(f"Segment {segment[1]}, Offset {segment[2]}")
    minutes = re.search(r"(?:maximale backup-laufzeit von |stillstand bestätigt\. seit )(\d{1,8}) min", text)
    if minutes:
        if "stillstand bestätigt" in text:
            lines.append(("No progress for " if en else "Kein Fortschritt seit ") + minutes[1] + " min")
        else:
            lines.append(("Time limit: " if en else "Laufzeitlimit: ") + minutes[1] + " min")
    if exit_code is None:
        code = re.search(r"\b(?:exit code: |fehlgeschlagen \(rc |rückgabecode )(-?[0-9]{1,3})\b", text)
        if code:
            exit_code = int(code[1])
    if exit_code is not None:
        lines.append(("Exit code: " if en else "Rückgabecode: ") + str(exit_code))
    incident = re.search(r"\bfehler-id:?\s+(bbm-[0-9a-f]{8})\b", text)
    if incident:
        lines.append(("Debug log ID: " if en else "Fehler-ID im Debug-Log: ") + incident[1].upper())
    lines.append(("Next check: " if en else "Nächste Prüfung: ") + hint)
    return reason, lines


def failure_times(run: Run, language: str) -> list[str]:
    started, finished = ensure_utc(run.started_at), ensure_utc(run.finished_at)
    lines = []
    for value, de, en in ((started, "Beginn", "Started"), (finished, "Ende", "Finished")):
        if value:
            lines.append(f"{en if language == 'en' else de}: {value.astimezone(APP_TIMEZONE):%Y-%m-%d %H:%M:%S %Z}")
    if started and finished and finished >= started:
        hours, remainder = divmod(int((finished - started).total_seconds()), 3600)
        minutes, seconds = divmod(remainder, 60)
        lines.append(("Duration: " if language == "en" else "Dauer: ") + f"{hours:02}:{minutes:02}:{seconds:02}")
    return lines
