# BorgBackup Manager 1.5.9

**Update auf 1.5.9**

Der Archivbrowser exportiert ausgewählte Dateien und Ordner aus verwalteten und externen SSH-Repositories im Hintergrund. Bei deaktivierten Schaltflächen zeigt er den Grund an. Der Hinweis zu Gewährleistung und Haftung bleibt in der Anleitung und entfällt auf der Loginseite. Nach dem Update offene Tabs einmal neu laden. Keine neuen Compose-Variablen erforderlich.

Bei jeder Veröffentlichung stammen Update-ZIP und vorgefertigtes GHCR-Image aus demselben Commit.

BorgBackup Manager ist eine zentrale Webverwaltung für BorgBackup-1.x-Clients. Der Manager erstellt und plant Backup-Jobs, verwaltet Repositories und Archive, führt Prüfungen aus und steuert Wiederherstellungen. Auf den Quellgeräten ist kein eigenes Backup-Skript und kein lokaler Cronjob erforderlich.

> **Unabhängiges Projekt:** BorgBackup Manager ist ein unabhängiges Community-Projekt eines Dritten. Es ist nicht mit dem BorgBackup-Projekt verbunden und wird von diesem weder unterstützt noch gepflegt.

Teile dieses Projekts wurden mit Unterstützung von OpenAI ChatGPT entwickelt. Der Projektbetreuer prüft und testet Änderungen vor der Veröffentlichung.

Die englische Standarddokumentation befindet sich in `README.md`. Die deutschen Markdown-Dateien verwenden durchgehend die Endung `.de.md`: `README.de.md`, `INSTALLATION.de.md` und `RELEASE_NOTES.de.md`.

## Gewährleistung und Haftung

BorgBackup Manager ist Open-Source-Software. Für Gewährleistung und Haftung gelten die Abschnitte 7 und 8 der [Apache License 2.0](LICENSE).

Die Nutzung erfolgt auf eigene Gefahr. Es gibt keine Garantie für Fehlerfreiheit, Zuverlässigkeit, Vollständigkeit oder Eignung für einen bestimmten Zweck. Die Lizenz begrenzt die Haftung für Datenverlust, beschädigte Sicherungen, fehlgeschlagene Wiederherstellungen, Betriebsunterbrechungen und Folgeschäden. Zwingendes Recht und abweichende schriftliche Vereinbarungen bleiben unberührt.

Bewahre unabhängige Sicherungskopien auf. Prüfe regelmäßig die Integrität deiner Backups und teste die Wiederherstellung in einem separaten Verzeichnis.

## Systembasis

- Containerbasis: Debian 13 Trixie
- Borg im Manager: Borg 1.4.x
- Unterstützte Clientversionen: Borg 1.2.0 bis 1.4.x
- WebUI: ausschließlich HTTPS
- Repository-Dienst: integrierter OpenSSH-Dienst mit eingeschränktem `borg serve`
- Persistente Daten: standardmäßig `/docker_data/borgbackup-manager/data`
- Persistente Repositories: standardmäßig `/docker_data/borgbackup-manager/repositories`
- Veröffentlichtes GHCR-Image: `ghcr.io/the-ab/borgbackup-manager:latest` oder versionsfest `ghcr.io/the-ab/borgbackup-manager:v1.5.9`
- Lokaler Quellcode-Build: `borgbackup-manager:latest`
- Zeitzone für WebUI, Cron-Zeitpläne und Borg-Läufe: `Europe/Berlin`
- Containername: `borgbackup-manager`
- Container-Hostname: `bbm`
- Installationsskripte: strikter Shell-Modus mit geprüften Standardpfaden und früh initialisierter Zeitzone

## Paketstruktur

Das Release-ZIP besitzt unabhängig von der Versionsnummer immer denselben Hauptordner:

```text
BorgBackup-Manager/
├── compose.yaml                  # lokaler Build mit install.sh, einschließlich Archiv-Mounts
└── docker-compose/
    ├── compose.yaml              # eigenständige GHCR-Installation, einschließlich Archiv-Mounts
    ├── .env.example              # Vorlage für die Hostkonfiguration
    ├── README.de.md              # vollständige deutsche .env-Referenz
    └── README.md                 # vollständige englische .env-Referenz
```

Dadurch muss nach einem Update oder einer Neuinstallation kein versionsabhängiger Projektordner umbenannt werden. Der ZIP-Dateiname enthält weiterhin die Version, beispielsweise:

```text
BorgBackup-Manager-1.5.9.zip
```

## Sicherheit und Härtung

- FastAPI und die vollständig aufgelösten Laufzeitabhängigkeiten sind auf feste Versionen gesperrt; die eingesetzte Starlette-Version enthält die Korrektur für die Range-Header-DoS-Schwachstelle.
- Browseränderungen benötigen den anwendungsinternen Header `X-BBM-Request: 1`; vorhandene `Origin`-Header müssen zur tatsächlichen Manager-URL passen.
- Anmeldungen werden persistent pro Quelladresse und pro Kombination aus Quelle und Benutzer begrenzt. Ein Angreifer kann dadurch kein Konto systemweit sperren.
- Sitzungen laufen standardmäßig nach 24 Stunden absolut oder nach 60 Minuten Inaktivität ab. Das Inaktivitäts-Timeout ist unter **System → Einstellungen → Sitzung** einstellbar; die absolute Obergrenze bleibt `BBM_SESSION_TTL_SECONDS`.
- `Forwarded`- und `X-Forwarded-*`-Header werden ausschließlich von explizit vertrauenswürdigen Proxy-Netzen ausgewertet.
- Neue Manager-Backups sind immer AES-256-GCM-verschlüsselt und benötigen mindestens zwölf Zeichen. Vor jedem WebUI-Restore wird ein eigenes verschlüsseltes Sicherheitsbackup erzeugt. Alte ZIP-Backups bleiben lesbar.
- Restore-Pakete werden auf Pfadausbruch, symbolische Links, doppelte Einträge, Dateianzahl, Gesamtgröße und Kompressionsverhältnis geprüft.
- Die Web-API läuft als Benutzer `borg`, während nur der überwachte Startprozess und `sshd` Root-Rechte behalten. Der Container nutzt `no-new-privileges`, und OpenSSH prüft Dateieigentümer mit `StrictModes yes`.
- Sicherheitsereignisse besitzen eine zeit- und mengenbezogene Aufbewahrungsgrenze.
- TOTP-basierte Zwei-Faktor-Authentifizierung kann pro Benutzer aktiviert werden. Authenticator-Geheimnisse liegen verschlüsselt in `security.db`; Wiederherstellungscodes werden ausschließlich gehasht gespeichert und sind jeweils einmal verwendbar.
- Das separate JSON-Lines-Zugriffslog `/data/logs/access.log` enthält unter anderem fehlgeschlagene Anmeldungen und Rate-Limit-Sperren, aber niemals Passwörter, 2FA-Codes, Sitzungstoken oder andere Geheimnisse. Es kann von Fail2ban oder CrowdSec ausgewertet werden.
- Die konservative Wartungsfunktion für `manager.db` zeigt Änderungen vorab an, erstellt eine geprüfte Sicherheitskopie und entfernt ausschließlich nachweisbar verwaiste oder veraltete technische Einträge.

## Architektur

```text
Backup
WebUI / Scheduler
        │
        └─ SSH zum Quellclient
                 │
                 ├─ Borg liest lokale Quelldateien
                 └─ Borg verbindet sich mit dem Repository

Restore
WebUI
  │
  └─ SSH zum Zielclient
           └─ Borg extrahiert Dateien auf dem Zielclient

Verwaltung eines lokalen, verwalteten Repositorys
WebUI → Borg 1.4 im Manager → /repositories/REPOSITORY

Verwaltung eines externen Repositorys
WebUI → Borg 1.4 im Manager → SSH → externes Repository
```

Backup und Restore laufen auf dem Client, weil sich dort Quell- und Zieldateien befinden. Archivliste, Archivinfo, Check, Archivbereinigung (Borg Prune), Compact, Diff, Rename, Delete, Browser und Export werden bei einem verwalteten Repository direkt im Manager-Container ausgeführt. Dafür ist kein SSH-Umweg über den Repository-Port notwendig.

## Borg-Kompatibilität

| Clientversion | Verhalten |
|---|---|
| 1.2.0–1.2.4 | nutzbar, kritische Sicherheitswarnung |
| 1.2.6–1.2.8 | nutzbar, Aktualisierungswarnung |
| 1.2.8–1.4.x | freigegeben |
| älter als 1.2.0 | nicht unterstützt |
| 2.x | nicht kompatibel |

Die Versionsprüfung verwendet mehrere Varianten:

```bash
borg --version
borg -V
borg --show-version help
```

Damit können auch Clients abgefragt werden, deren CLI-Ausgabe von neueren Borg-Versionen abweicht.

## Anmeldung, Benutzer und Sicherheitsdaten

Neue Installationen verwenden kein Admin-Token und keinen statischen Verschlüsselungsschlüssel in `.env`. Beim ersten Start erzeugt der Manager ein temporäres Administratorkonto. Das einmalige Passwort liegt verschlüsselt in `/data/security/security.db` und wird nur über einen administrativen Containeraufruf angezeigt:

```bash
cd /opt/BorgBackup-Manager
docker compose exec -T borg-manager python -m app.initial_admin
```

Nach der ersten Anmeldung muss das Passwort geändert werden. Danach wird das verschlüsselte Bootstrap-Geheimnis gelöscht. Die Anmeldung verwendet:

- scrypt-Passworthashes mit individuellem Zufallssalt
- serverseitig gespeicherte, widerrufbare Sitzungen
- nur als SHA-256-Hash gespeicherte Sitzungstoken
- `HttpOnly`-, `SameSite=Strict`- und grundsätzlich `Secure`-Cookie
- quellenbezogene Login-Rate-Limits pro IP-Adresse und IP-/Benutzer-Kombination; fremde Fehlversuche sperren kein Konto global
- Sitzungs-Cookies erhalten ein explizites Ablaufdatum; bei mehreren gleichnamigen alten und neuen Cookies akzeptiert der Manager den gültigen Sitzungseintrag statt einen veralteten Wert vorzuziehen
- der Sitzungsstatus setzt einen gültigen Cookie mit den sicheren HTTPS-Attributen erneut; Proxy-Header werden ausschließlich von ausdrücklich vertrauten Proxy-Netzen berücksichtigt
- `BBM_SESSION_COOKIE_SECURE=always` ist der sichere Standard; Proxy-Header werden nur von Netzen in `BBM_TRUSTED_PROXY_CIDRS` akzeptiert und Uvicorn vertraut ihnen nicht eigenständig
- Das Image installiert BorgBackup auf amd64, arm64 und armhf aus dem signierten [the-ab-APT-Repository](https://the-ab.github.io/deb/). Für andere Build-Architekturen verwendet es das Debian-Paket.
- Python-Abhängigkeiten sind vollständig aufgelöst und für Linux amd64, arm64 und armhf per SHA-256 gesperrt. Der armhf-Build kompiliert einige Abhängigkeiten aus festgeschriebenen Quellarchiven in einer separaten Build-Stufe. Der Multi-Platform-Digest legt das Docker-Basisimage fest.
- der aktuelle Standard-Cookiename lautet `bbm_session_v2`; individuell konfigurierte gültige Cookie-Namen bleiben möglich
- nach der Anmeldung prüft die WebUI sofort mit einer zweiten Anfrage, ob der Browser den Cookie wirklich zurücksendet; ein Cookie-Problem wird daher direkt angezeigt und nicht erst nach einem Reload
- zusätzlich erhält nur der aktuelle Browser-Tab einen serverseitig gehashten, an Sitzung und User-Agent gebundenen Reload-Schlüssel im `sessionStorage`; er wird nur verwendet, wenn der HttpOnly-Cookie beim Reload fehlt, und verschwindet beim Schließen des Tabs
- die WebUI meldet nur bei einem echten HTTP-401 ab, nicht anhand zufälliger Wörter in einer Fehlermeldung
- erzwungenen Passwortwechsel für neue oder zurückgesetzte Konten
- optionale TOTP-Zwei-Faktor-Authentifizierung mit üblichen Authenticator-Apps
- zehn einmalig verwendbare Wiederherstellungscodes je Einrichtung; neue Codes machen die bisherigen sofort ungültig
- administratives Zurücksetzen von 2FA für andere Benutzer; bestehende Sitzungen werden beendet

Administratoren können Benutzer anlegen, bearbeiten, deaktivieren, löschen und Passwörter zurücksetzen. Das eigene Konto und der letzte Administrator können nicht gelöscht werden; der letzte aktive Administrator kann außerdem weder deaktiviert noch herabgestuft werden. Normale Benutzer besitzen eine reine Beobachterrolle: Sie dürfen Dashboard, Listen und zusammengefasste Laufstatus lesen sowie ihre persönliche Sprache und Darstellung ändern. Manuelle Ausführungen, vollständige Logs, Archive, Restore/Export/Mount, Geräte-, Repository-, Job-, Zeitplan-, Manager-Backup-, Einstellungs- und Benutzeränderungen bleiben Administratoren vorbehalten.

BorgBackup Manager v1.5.9 verwendet v1.3.5 als einmalige Mindest-Baseline. Ältere Installationen und Backupformate werden nicht automatisch migriert.

## Navigation und Funktionsbereiche

Unter **Infrastruktur** stehen in der Seitenleiste nur noch **Geräte** und **System**. **System** bündelt die administrativen Bereiche in einer gemeinsamen Reiterleiste direkt in der sticky Kopfzeile. Sie bleibt beim Scrollen sichtbar; der aktuell geöffnete Bereich wird durch einen dunkel gefüllten Reiter eindeutig hervorgehoben. Sichtbarkeit und aktive Markierung werden auch nach einem Seitenreload oder beim Öffnen eines direkten System-Links aus der URL wiederhergestellt:

1. **Benachrichtigungen**
2. **Benutzer**
3. **Manager-Backup**
4. **Einstellungen**
5. **Systemdiagnose**

Beim Wechsel zwischen diesen Reitern bleibt **System** in der Seitenleiste markiert. Die bisherigen direkten URLs wie `#notifications`, `#users`, `#backups`, `#settings` und `#diagnostics` bleiben gültig, damit vorhandene Lesezeichen weiterhin funktionieren. Die Systemdiagnose befindet sich nicht mehr auf dem Dashboard.

### Übersicht

Das Dashboard zeigt:

- Anzahl der Backup-Jobs
- laufende Ausführungen
- wartende Ausführungen in repositoryweiten Warteschlangen
- fehlgeschlagene Ausführungen
- eine gemeinsame Repository-Kachel mit Anzahl und summierter Repository-Größe
- eine vollständige Backup-Job-Tabelle mit Status, Gerät, Repository, Quellen und Zeitplan
- den letzten Backup-Lauf je Job mit Laufnummer und Datum/Uhrzeit in der ersten sowie Dauer, Status und Ausführungsart in der zweiten Zeile
- die Quellenstatistik mit Größe/Dateianzahl und Herkunft/Zeitpunkt in zwei kompakten Zeilen
- die Original-, komprimierte und deduplizierte Größe der letzten Sicherung als drei eng gesetzte Beschriftungs-/Wertzeilen
- einen direkten **Starten**-Button für jeden nutzbaren Backup-Job
- eine persistente Sortierung des Dashboard-Jobblocks nach Name, Status, Gerät, Repository, letztem Lauf oder Sicherungsgröße
- letzte Ausführungen
- Hinweise auf ungeprüfte oder veraltete Borg-Versionen

Der Backup-Job-Block steht direkt oberhalb der letzten Aktivitäten. Aktive Jobs können dort unmittelbar manuell gestartet werden. Bei verwalteten Repositories bleibt der Startknopf deaktiviert, solange der repositorybezogene SSH-Zugang noch nicht direkt beim Backup-Job eingerichtet wurde. Der Block verwendet ausschließlich bereits gespeicherte Laufmetadaten und löst beim Öffnen des Dashboards keinen zusätzlichen Borg-Zugriff aus. Bei älteren Backup-Läufen versucht der Manager vorhandene Borg-Statistiken aus der gespeicherten Protokollvorschau zu übernehmen; fehlen diese Angaben, wird ein neutraler Platzhalter angezeigt. Ist der neueste Backup-Lauf fehlgeschlagen, bleibt er als letzter Lauf sichtbar; die Größenangabe stammt dann aus der letzten erfolgreichen Sicherung und nennt deren Laufnummer.

Die Repository-Anzahl und die summierte Repository-Größe stehen gemeinsam in einer Kachel und führen beide in denselben Arbeitsbereich. Die übrigen Kennzahlen verlinken ebenfalls direkt auf den jeweiligen Arbeitsbereich. „Laufend“, „Wartend“ und „Fehlgeschlagen“ öffnen die Ausführungsansicht bereits mit dem passenden Statusfilter. Der Aufmerksamkeitshinweis für fehlgeschlagene Läufe verwendet denselben Filter und zeigt nicht mehr ungezielt alle Protokolle.

Die Betriebslisten für Jobs, Geräte, Repositories und Ausführungen verwenden kompakte Tabellen. Backup-Jobs können nach Name, Gerät, Repository oder Quellpfad durchsucht, nach Aktivstatus gefiltert und zusätzlich sortiert werden. Eigene Sortierauswahlen stehen auch für den Dashboard-Jobblock, Repositories und verbundene Geräte bereit. Die Auswahl wird pro angemeldetem Benutzer und Browser gespeichert. Dadurch bleibt die Übersicht auch bei 20 oder mehr Clients nutzbar. Die über **Mehr** eingeblendeten Jobaktionen erscheinen als kompakte, gruppierte Aktionsleiste: Prüfungen, Repository-Zugang, Speicherpflege und Verwaltung brechen innerhalb ihrer Gruppe um, statt pro Aktion eine hohe Vollbreitenzeile zu belegen.

Die WebUI verwendet ein eigenes Borg-orientiertes Favicon und dieselbe Bildmarke auf Anmeldung und Seitenleiste.

Ausführungsdialoge verwenden die verfügbare Fensterhöhe dynamisch. Auch bei zusätzlichen Borg-Sicherheitswarnungen oder Diagnosen bleibt der Logbereich sichtbar und besitzt eine eigene vollständige Scrollleiste; Warnungen verschieben das Ende der Ausgabe nicht mehr außerhalb des Dialogs.

Auf Smartphones und schmalen Tablets wird die Seitenleiste über **Menü** ein- und ausgeblendet. Formulare, Aktionsbereiche, Repository-, Geräte-, Job-, Zeitplan-, Lauf- und Benutzertabellen, Archivansicht, Restore, der Systembereich mit seinen Reitern, Anleitung, Release Notes und Dialoge passen sich ohne horizontales Seiten-Scrolling an. Breite Tabellen werden in beschriftete Karten umgewandelt; lange Pfade, Archivnamen und Protokollzeilen brechen innerhalb der verfügbaren Breite um.

### Geräte

Die Liste der verbundenen Geräte lässt sich nach Name, Aktivstatus, Adresse oder Borg-Version sortieren. Die Auswahl bleibt für den angemeldeten Benutzer in diesem Browser erhalten.

Die Geräteansicht verwendet zwei vollständige Arbeitsblöcke untereinander: **Gerät hinzufügen** oben und **Verbundene Geräte** darunter. Dadurch bleibt die Eingabe auch auf breiten Bildschirmen übersichtlich und die Geräteliste erhält die gesamte verfügbare Breite. Der Controller-Schlüssel besitzt direkt in seiner Anzeigezeile einen kompakten Kopierbutton. Die sicherheitskritische Erneuerung befindet sich ausschließlich unter **System → Einstellungen → Controller-Schlüssel**. Die SSH-Fingerprint-Prüfung zeigt den gefundenen Ed25519-Fingerprint im Formular an; Bestätigen oder Verwerfen erfolgt ohne separates Aktionsfenster. Der Zugangsstatus bleibt hier sichtbar; Einrichtung und Erneuerung repositorybezogener Schlüssel erfolgen jedoch direkt beim jeweiligen Backup-Job.

Ein Gerät besteht aus:

- Name
- IP-Adresse oder DNS-Name
- SSH-Port
- SSH-Benutzer
- bestätigtem Ed25519-Hostschlüssel
- Aktivstatus
- erkannter Borg-Version
- Prüfzeitpunkt und Warnstatus

Verfügbare Aktionen:

- SSH-Fingerprint prüfen
- Gerät speichern oder bearbeiten
- Gerät direkt in der Tabelle aktivieren oder deaktivieren
- Borg-Version prüfen
- Repository-Zugänge einrichten oder erneuern
- Gerät löschen, sofern es von keinem Job verwendet wird
- Controller-Schlüssel unter **System → Einstellungen → Controller-Schlüssel** kontrolliert erneuern

Ein deaktiviertes Gerät behält seine vollständige Konfiguration, wird aber aus aktiven Zeitplänen und den erzeugten Repository-SSH-Zugängen entfernt. Beim Deaktivieren setzt der Manager außerdem sämtliche zugehörigen aktiven Backup-Jobs automatisch auf **inaktiv**, damit Geräte- und Jobstatus nicht auseinanderlaufen. Laufende oder wartende Ausführungen müssen vorher beendet sein. Beim erneuten Aktivieren synchronisiert der Manager Zeitpläne und Repository-Zugänge; die Backup-Jobs bleiben aus Sicherheitsgründen deaktiviert und müssen anschließend gezielt wieder aktiviert werden.

Beim Erneuern des Controller-Schlüssels wird das bisherige Schlüsselpaar verschlüsselt als historischer Systemschlüssel in `/data/security/security.db` archiviert. Laufende oder wartende Ausführungen blockieren den Wechsel. Anschließend muss der neue öffentliche Schlüssel auf jedem Client in `authorized_keys` eingetragen werden; Repository-Schlüssel und Borg-Archive werden dabei nicht verändert.

Der öffentliche Controller-Schlüssel muss einmalig auf jedem Client in `authorized_keys` eingetragen werden. Für verwaltete Repositories erzeugt der Manager zusätzlich je Gerät und Repository einen eigenen eingeschränkten Schlüssel.

Controller-Schlüssel und Geräte-Hostschlüssel erfüllen unterschiedliche Aufgaben: Der Controller-Schlüssel authentifiziert den Manager am Client; der beim Fingerprint-Scan bestätigte Ed25519-Hostschlüssel authentifiziert den Client gegenüber dem Manager. Bei jeder Verbindung werden beide Prüfungen verwendet. Nach dem Scan bleibt der Fingerprint direkt im Geräteformular sichtbar und muss dort ausdrücklich bestätigt werden. Der Geräte-Hostschlüssel wird als temporäre `known_hosts`-Datei eingebunden, während `StrictHostKeyChecking=yes` aktiv bleibt.

#### Gespeicherte SSH-Aktionen

Administratoren können unter **Geräte → Gespeicherte SSH-Aktionen** wiederkehrende, nicht-interaktive Shell-Befehle je Gerät speichern und gezielt ausführen. Typische Beispiele sind das Ein- und Aushängen eines bereits auf dem Host konfigurierten NFS-Mounts, `systemctl`-Aktionen oder Diagnosebefehle. Eine freie Einmal-Konsole existiert bewusst nicht: Ausführbar sind nur vorher gespeicherte Aktions-IDs. Jeder Start verlangt eine Bestätigung und verwendet denselben Controller-Schlüssel, den bestätigten Geräte-Hostschlüssel, `BatchMode=yes` und `StrictHostKeyChecking=yes` wie die übrigen Clientzugriffe.

Jede Aktion besitzt Name, Gerät, Befehl, Aktivstatus und ein Zeitlimit von 5 bis 3600 Sekunden. Die Ausführung erscheint als regulärer Lauf mit Live-Log, Exit-Status, Stoppen-Funktion und Historie und zählt gegen die globale Parallelitätsgrenze. Der vollständige Befehl wird mit dem Master-Key authentifiziert verschlüsselt in `/data/security/security.db` gespeichert; `manager.db` enthält keine SSH-Aktionsbefehle. Laufvorschauen enthalten nur Aktionsname und Zielgerät. Befehle müssen ohne interaktive Eingabe funktionieren; für `sudo` ist eine passende sudoers-Regel zusammen mit `sudo -n` vorgesehen.

### Repositories

Beim Wechsel eines Bereichs oder beim erneuten Anklicken im Menü werden ungespeicherte Formulareingaben verworfen. Automatische Aktualisierungen lassen die Eingaben stehen. Nach einer Änderung der Geräteadresse oder des Ports im Dialog den neuen SSH-Fingerprint prüfen und bestätigen.

Die Repository-Liste lässt sich nach Name, Bereitschaftsstatus, Typ, Anzahl zugeordneter Jobs oder gespeicherter Größe sortieren. Die Auswahl wird benutzer- und browserbezogen gespeichert. Direkt neben dem Status wird die numerische Manager-ID des Repository-Eintrags angezeigt; sie entspricht der Kennung in BBM-Cachepfaden wie `repository-<ID>`.

#### Verwaltetes Repository

Ein verwaltetes Repository liegt unter dem eingebundenen Verzeichnis `/repositories`. Der Manager erzeugt:

- sicheren Verzeichnisnamen
- Borg-Repository
- Repository-URL für die Clients
- eingeschränkte `authorized_keys`-Zuordnungen
- verschlüsselte Ablage von Passphrase oder Keyfile

Unter **Repositories → Bearbeiten → SSH-Endpunkt für Backups** kann jedes verwaltete Repository eine eigene Adresse desselben Managers verwenden. Das Feld akzeptiert eine IP-Adresse oder einen DNS-Namen, optional mit Port, etwa `backup.example.org:2222` oder `[2001:db8::8]`. Ohne Port gilt der konfigurierte Repository-SSH-Port. Ein leeres Feld verwendet die Standardadresse. Der Job-Verbindungstest folgt dieser Route. Die Borg-Adresse, der erwartete Hostschlüssel, lokale Manager-Zugriffe und der Restore-Endpunkt bleiben unverändert.

Für dasselbe Repository auf einem externen SSH-Server unter **Bearbeiten → Typ → Extern** die vorhandene SSH-URL mit Benutzer und Pfad eintragen und den Wechsel bestätigen. Zuerst laufende und wartende Aktionen abschließen und Archive aushängen. BBM ändert nur die Zuordnung und beendet die bisherige lokale SSH-Freigabe. Die Daten bleiben am bisherigen Ort. Die Umstellung kopiert keine Archive. Jobs, Zeitpläne, Protokolle und gespeicherte Borg-Schlüssel bleiben erhalten. Ein direkter Wechsel zurück ist nicht vorgesehen.

Anschließend den öffentlichen SSH-Schlüssel des Managers am externen Server autorisieren und den Fingerprint mit dem des Servers vergleichen. **Verbindung prüfen** ausführen. Falls Borg einen Standortwechsel meldet, den alten und neuen Pfad prüfen und für Manager und Geräte separat bestätigen. Erst nach erfolgreicher Prüfung ist das Repository wieder für Backups bereit.

#### Externes Repository

1. Auf dem SSH-Server den leeren Zielordner anlegen. Bei einem separaten Datenträger zuerst den Mount prüfen. In BBM unter **Repositories** den Eintrag bearbeiten oder hinzufügen, **Extern** wählen und eine absolute URL wie `ssh://backup@nas.example:22/srv/backup/server01` speichern. Beim Wechsel bleiben die interne ID, Jobs, Zeitpläne und Protokolle erhalten.
2. Den öffentlichen Schlüssel hinterlegen und den SSH-Fingerprint unabhängig vergleichen. Bei vorhandenen Archiven **Verbindung prüfen** wählen. Das Speichern und Prüfen erzeugt kein Repository.
3. Nur für einen Neustart ohne alte Archive **SSH-Ziel initialisieren** wählen. Vor der Bestätigung Ziel, Mount, freien Platz und Verschlüsselung prüfen. Bei einem fehlenden Mount abbrechen. BBM prüft den Ordner beim Start erneut, führt Borg aus und prüft das neue Repository. Die neue Borg-ID enthält keine früheren Archive. Zeitpläne können jetzt auf das neue Ziel schreiben.
4. Unter **Backup-Jobs → Mehr → Verbindung** den Zugriff vom Gerät testen. Bei verschlüsselten Repositorys den neuen Borg-Schlüssel und die Passphrase separat sichern.

Die Neuanlage erfordert einen vorhandenen, leeren, beschreibbaren Ordner ohne symbolische Links, Python 3 und SSH-Befehlszugriff. Versteckte Dateien zählen mit. Bei eingeschränkten Konten, relativen Pfaden und Keyfile-Modi das Repository separat anlegen und einbinden. Bestehende SSH-Beschränkungen beibehalten.

Repository-Verwaltung und Archivanzeige erfolgen immer direkt im Manager-Container. Ein Backup-Client wird dafür nicht als Zwischenstation verwendet.

Beim Kopieren des öffentlichen Manager-Schlüssels steht die Repository-ID am Ende der Zeile. Für Repository 42 lautet der Kommentar `bbm-repository-42`. Bereits hinterlegte Schlüssel mit dem Kommentar `bbm-repository-new` bleiben gültig.

Unter **Repositories → Bearbeiten → Weitere SSH-Adressen für Geräte** eine zusätzliche Adresse desselben SSH-Servers pro Zeile eintragen, etwa **nas.lan**, **nas.lan:2222** oder **[2001:db8::8]:2222**. Ohne Port gilt der Port der Repository-URL, normalerweise 22.

Unter **Geräte → Bearbeiten → SSH-Endpunkte für externe Repositories** oder im **Backup-Job** nach Auswahl von Gerät und Repository die passende Adresse wählen. Die Auswahl gilt für alle Jobs dieses Geräte- und Repository-Paars. Bei einer Wiederherstellung zählt das Zielgerät. **Standard** verwendet die Repository-URL. Eine zugewiesene Adresse lässt sich erst nach dem Umstellen der betroffenen Geräte entfernen.

Der Manager verwendet weiterhin die ursprüngliche URL. Benutzer, Pfad, Borg-Standort und geprüfter SSH-Hostschlüssel bleiben gleich. Es gibt keinen automatischen Wechsel auf andere Adressen. Die Verbindungsprüfung im Job unterscheidet Fehler zwischen Manager und Gerät von Fehlern zwischen Gerät und Repository. Ein tatsächlicher Standortwechsel muss weiterhin separat bestätigt werden.

Für SSH-Repositories verwaltet der Manager repositorybezogen:

- einen eigenen Ed25519-Schlüssel,
- den geprüften `known_hosts`-Eintrag,
- optional die Borg-Passphrase,
- optional das Borg-Keyfile.

Der private SSH-Schlüssel und `known_hosts` werden mit dem Master-Key verschlüsselt gespeichert. Konkret liegen die verschlüsselten Werte in `/data/security/security.db`; der dafür verwendete Schutzschlüssel liegt unter `/data/security/master.key`. Es existiert keine dauerhafte Klartext-Schlüsseldatei. Nur während eines Borg-Aufrufs wird unter `/tmp/bbm-borg.XXXXXX/` ein temporärer Schlüssel mit Modus `0600` erzeugt und anschließend entfernt. Die WebUI kann den Ed25519-Schlüssel erzeugen oder einen vorhandenen unverschlüsselten OpenSSH-Privatschlüssel übernehmen. Der Hostkey kann direkt vom Manager gescannt oder manuell eingefügt werden.

Beispiel Hetzner Storage Box:

```text
Repository-URL:
ssh://u123456@u123456.your-storagebox.de:23/./borg-repository

Manager-Schlüssel:
im Repository-Formular erzeugen

known_hosts:
direkt vom Manager abrufen oder geprüften Eintrag einfügen
```

Nach dem Speichern wird der öffentliche Schlüssel angezeigt. Dieser muss bei der Storage Box beziehungsweise auf dem Zielserver autorisiert werden. Anschließend reiht **Verbindung prüfen** einen repositoryweiten `borg info`-Lauf ein und öffnet dessen Live-Log. Die HTTP-Anfrage kehrt sofort mit einer Lauf-ID zurück; auch ein längerer Cache-Neuaufbau kann daher nicht mehr durch den Timeout eines Reverse-Proxys als HTTP 504 abgebrochen werden. Erst nach erfolgreicher Prüfung wird das Repository als **bereit** markiert.

Beim Wechsel vom NFS-Mount auf SSH kann Borg dieselbe Repository-ID an einem neuen Standort erkennen. Manager und Backupgeräte speichern den Standort getrennt. Bei der Meldung `was previously located at` zuerst **Repositories → Verbindung prüfen** ausführen. Nach der fehlgeschlagenen Prüfung als Administrator **Standort für Manager bestätigen** wählen. Bisherigen Pfad, neues Ziel und SSH-Fingerprint prüfen. Nur bei einem beabsichtigten Wechsel desselben Repositorys bestätigen. Der Manager führt die Prüfung einmalig erneut aus. Ein Backupjob ist dafür nicht erforderlich.

Fehlgeschlagene Prüfungen werden in der Repository-Zeile nur als kurze, handlungsorientierte Meldung dargestellt. OpenSSH-Debugausgaben werden dort nicht mehr ausgegeben. Bei einem lokalen `PermissionError` zeigt die WebUI nur den nicht lesbaren Repository-Pfad sowie die tatsächlich verwendete Manager-UID:GID an, statt den vollständigen Python-Traceback von Borg einzublenden. Die gefilterten technischen Details bleiben über **Details** beziehungsweise den dauerhaften Statusbereich kopierbar. Bei Aktionen, die als Ausführung gestartet werden, bleibt das unveränderte vollständige Laufprotokoll zusätzlich in der zugehörigen Logdatei erhalten; eine direkte Archivlistenabfrage gibt bewusst nur die kurze Ursache an den Browser zurück.

Alle Prozesse, die direkt auf ein verwaltetes Repository zugreifen, müssen dessen Dateien lesen beziehungsweise bei Schreibaktionen verändern können. Schreiben weitere Clients mit `root` in denselben NFS- oder Bind-Mount, müssen Eigentümer, gemeinsame Gruppe, ACLs oder NFS-Zuordnung so gewählt werden, dass auch `BBM_BORG_UID:BBM_BORG_GID` Zugriff besitzt. Der Manager verändert Repository-Berechtigungen nicht automatisch.

Managerseitige Borg-Zugriffe verwenden einen eigenen lokalen Borg-Cache je Repository-Eintrag unter `/data/borg-cache/repository-<ID>`, den Archivlisten-Cache unter `/data/archive-cache` und Sicherheitsstatus unter `/data/borg-security`. Diese Daten liegen damit nicht mehr unter `/repositories/.cache` oder `/repositories/.config`. Das ist insbesondere bei per NFS eingebundenen Repository-Verzeichnissen wichtig: Der Repository-Mount enthält nur die Borg-Repositories, während der lokale Manager-Zustand im persistenten Datenverzeichnis bleibt.

Backup-, Restore- und Prüfbefehle, die auf einem Quellgerät ausgeführt werden, erhalten ebenfalls einen getrennten BBM-Cache je Repository unter `$HOME/.cache/borgbackup-manager/repository-<ID>`. Verbindet sich der Manager als Benutzer `root`, ist `$HOME` gleich `/root`. Eine Meldung zu `/root/.cache/borg/.../lock.exclusive` bezeichnet deshalb den allgemeinen **lokalen Borg-Cache auf dem Quellgerät** und nicht den Repository-Ordner. Dieser frühere Standardpfad wird von neuen BBM-Läufen nicht mehr verwendet. Nach dem bestätigten Ende eines Borg-Prozesses werden nur eventuell verbliebene Locks im privaten BBM-Cache bereinigt; Repository-Locks und manuell genutzte Borg-Caches bleiben unangetastet.

Die Repository-Aktion **Cache löschen** entfernt ausschließlich den managerseitigen Cache des ausgewählten Repositorys direkt aus dem Dateisystem. Sie muss dafür Borg nicht starten und funktioniert dadurch auch dann, wenn gerade der Cache-eigene `lock.exclusive` einen Borg-Aufruf verhindern würde. Archive, Repository-Konfiguration, Passphrase, Keyfile und Borg-Sicherheitsstatus werden nicht gelöscht. Bei verwalteten Repositories entfernt die Aktion zusätzlich bekannte Alt-Caches unter `/data/borg-cache/<Repository-ID>` und `/repositories/.cache/borg/<Repository-ID>`. Der erste anschließende Zugriff kann länger dauern, weil Borg den Cache neu aufbaut. Während einer laufenden oder wartenden Repository-Ausführung ist die Aktion gesperrt.

#### Repositorybezogene Speicherplatz-Sperre

Schreibende Backup-Läufe werden nicht mehr pauschal anhand des Dateisystems von `/repositories` beurteilt. Der Manager prüft den tatsächlichen `storage_path` des betroffenen verwalteten Repositorys. Liegen beispielsweise mehrere NFS-Mounts als `/repositories/nas-a`, `/repositories/nas-b` und `/repositories/offline` vor, wird für jeden Backup-Job genau der Mount des zugehörigen Repositorys ausgewertet. Ein voller Mount blockiert damit nur die darauf schreibenden Backups; andere Repository-Dateisysteme bleiben nutzbar.

Unter **System → Einstellungen → Speicherplatz-Sperre** werden die globale Aktivierung und die globale Schwelle von 1 bis 100 Prozent festgelegt. Jedes verwaltete Repository kann unter **Repositories → Bearbeiten**:

- die globale Einstellung vollständig übernehmen,
- die Sperre ausdrücklich aktivieren oder deaktivieren,
- eine eigene Schwelle verwenden und die globale Schwelle damit überschreiben.

Die Repository-Liste zeigt die wirksame Schwelle und direkt daneben die aktuelle Dateisystembelegung mit Prozentwert, belegt/gesamt, freiem Speicher, Dateisystempfad und Prüfzeitpunkt. Bei verwalteten Repositorys stammt dieser Wert vom lokal sichtbaren Repository-Dateisystem.

Externe SSH-Repositories können zusätzlich über eine separate, streng host-key-geprüfte `df -m`-Abfrage auf dem Zielsystem überwacht werden. Für eingeschränkte SSH-Dienste wie die Hetzner Storage Box wird dabei keine vollständige Remote-Shell vorausgesetzt: der Manager verwendet direkt `df -m <Pfad>` und kann bei relativen Repository-Pfaden auf das von Hetzner dokumentierte pfadlose `df -m` zurückfallen. Diese externe Sperre ist nach einem Update standardmäßig deaktiviert und muss pro externem Repository ausdrücklich aktiviert werden; eine leere eigene Schwelle übernimmt weiterhin den globalen Prozentwert. Vor jedem Backup wird ein frischer Wert verlangt. Während `borg create` prüft der Manager alle 15 Sekunden erneut und beendet Borg kontrolliert, sobald die Grenze erreicht wird. Schlägt die laufende Prüfung bei aktivierter Sperre zweimal hintereinander fehl, wird der Job ebenfalls beendet, weil die Grenze sonst nicht mehr zuverlässig überwacht werden könnte. Nach Jobende erfolgt eine letzte Aktualisierung. Ist der externe SSH-Zugang auf `borg serve` beziehungsweise einen anderen Forced Command ohne `df` beschränkt, bleibt die Dateisystembelegung als nicht ermittelbar gekennzeichnet und ein Backup mit aktivierter externer Sperre wird nicht unüberwacht gestartet.

Die Systemdiagnose listet den Repository-Basismount und alle im Container sichtbaren Unter-Mounts unter `/repositories` getrennt auf. Angezeigt werden Gesamtgröße, Belegung, freier Speicher, zugeordnete Repositories, wirksame Sperrwerte und Blockierstatus.

Die Aktion **Größe berechnen** arbeitet abhängig vom Repository-Typ:

- verwaltetes Repository: tatsächliche Verzeichnisgröße auf dem Manager-Dateisystem,
- externes Repository: von Borg gemeldete repositoryweite deduplizierte komprimierte Nutzdaten.

Bei externen Zielen ist dieser Borg-Wert nicht identisch mit einer serverseitigen `du`-Ausgabe, da Dateisystem- und Repository-Metadaten des entfernten Servers nicht über einen normalen Borg-Zugang abgefragt werden.

Bei Backup und Restore läuft Borg weiterhin auf dem jeweiligen Quell- beziehungsweise Ziel-Client, weil dort die Nutzdaten liegen. Dafür überträgt der Manager den repositorybezogenen SSH-Schlüssel, `known_hosts`, Passphrase und gegebenenfalls das Borg-Keyfile nur temporär über die bereits bestehende Controller-SSH-Verbindung. Die Dateien werden auf dem Client in einem geschützten temporären Verzeichnis angelegt und nach dem Borg-Aufruf entfernt. Eine dauerhafte Storage-Box-Konfiguration auf jedem Client ist nicht erforderlich.

Bei einem unterstützten Update ab der v1.3.5-Baseline bleiben externe Repository-Konfigurationen erhalten.

#### Vorhandenes Repository einbinden

Die Suchfunktion durchsucht den eingebundenen Repository-Pfad rekursiv bis zu sechs Ebenen nach Borg-Konfigurationen. Symbolische Links werden nicht verfolgt; gefundene Repository-Verzeichnisse werden nicht weiter durchlaufen. Damit werden auch Strukturen wie `/repositories/offline-nas/borg/server-a` erkannt. Beim Import werden Name, Verschlüsselungsmodus, Passphrase und bei Keyfile-Repositories der vorhandene Keyfile-Inhalt abgefragt. Der Manager öffnet das Repository testweise, bevor der Eintrag gespeichert wird.

Ein vorhandenes Repository wird durch **Repository prüfen und einbinden** nicht initialisiert, geleert oder zurückgesetzt. Die Aktion **Initialisieren** wird nur angeboten, wenn im verwalteten Zielverzeichnis noch keine Borg-Konfiguration vorhanden ist. Schlägt eine spätere Verbindungsprüfung fehl, bleibt ein bereits vorhandenes Repository als vorhanden erkannt und wird nicht wieder als neu zu initialisieren dargestellt.

Ist die Borg-`config` eines bereits registrierten verwalteten Repositorys vorübergehend nicht sichtbar, zeigt die Liste **nicht verfügbar**. Das kann insbesondere bei ausgeschalteten oder ausgehängten NFS-Zielen normal sein. Nach dem erneuten Mount genügt **Status aktualisieren**; zusätzlich erkennt die normale automatische WebUI-Aktualisierung einen Verfügbarkeitswechsel. Ein Container-Neustart ist bei funktionierender Mount-Propagation nicht mehr erforderlich. **Zurücksetzen** ist ausschließlich für tatsächlich gelöschte Repositorys vorgesehen und warnt deshalb ausdrücklich vor der Verwendung bei nur ausgehängten Mounts.

Der Docker-Bind-Mount für `/repositories` verwendet `rslave`, damit nachträglich auf dem Linux-Host eingehängte Unter-Mounts in den laufenden Container propagiert werden. Die Host-Dateisystemstruktur muss Linux-Mount-Propagation unterstützen. Nach Unmount-/Remount-Vorgängen werden propagierte Unter-Mounts ohne Container-Neustart sichtbar; anschließend den Repository-Status neu laden.

Bei `keyfile`-Verschlüsselung wird der Schlüssel des gelöschten Repositorys entfernt, da er für die neue Repository-ID nicht mehr verwendbar ist; die Neuinitialisierung erzeugt und speichert automatisch einen neuen Keyfile. Eine vorhandene Passphrase bleibt erhalten. Jobs, Zeitpläne und Gerätezuordnungen bleiben bestehen, ihre Repository-Aktionen sind jedoch bis zur erfolgreichen Neuinitialisierung gesperrt.

#### Verschlüsselungsmodi

- `repokey`
- `repokey-blake2`
- `keyfile`
- `keyfile-blake2`
- `authenticated`
- `authenticated-blake2`
- `none`

Repository-Passphrasen und Keyfiles werden mit einem zufälligen Fernet-Master-Key verschlüsselt. Der Master-Key liegt als einziger externer Vertrauensanker mit Modus `0600` unter `/data/security/master.key`; Benutzerpasswörter werden niemals entschlüsselbar gespeichert, sondern mit scrypt und einem individuellen Salt gehasht. Benutzer, Passworthashes, Sitzungshashes, Sicherheitsereignisse sowie verschlüsselte Controller-, SSH-, TLS-, Repository- und Borg-Geheimnisse befinden sich in `/data/security/security.db`. Der externe Vertrauensanker `/data/security/master.key` besitzt Modus `0600` und darf nicht getrennt von der Sicherheitsdatenbank wiederhergestellt werden.

### Backup-Jobs

Neue und bestehende Jobs haben beim Erstellen des Archivs standardmäßig keine feste Laufzeitgrenze. Unter **Laufzeit und Stillstand** warnt BBM nach 30 Minuten ohne Fortschritt. Nach insgesamt 60 Minuten kann BBM den Lauf kontrolliert beenden, wenn wiederholte Messungen einen stillstehenden Borg-Prozess bestätigen. Die Live-Ansicht zeigt die letzte Aktivität und den Überwachungsstatus. Fortschritt setzt die Frist zurück.

BBM wertet Dateizähler, Datenmengen und Dateistatus aus. Auf Linux-Geräten mit Python 3 und lesbaren Prozessdaten prüft BBM zusätzlich Lese-, Schreib- und CPU-Aktivität von Borg. Bei fehlenden Messwerten oder unklarem Warten auf einen SSH-Unterprozess bleibt es bei der Warnung. Netzwerkverkehr anderer Prozesse zählt nicht. Ein solcher Lauf kann manuelles Eingreifen erfordern.

Beide Fristen sind Minuten ab der letzten Aktivität. Die Abbruchfrist muss länger als die Warnfrist sein. Eine ausdrücklich gesetzte maximale Gesamtlaufzeit beendet auch aktive Backups. 0 bedeutet unbegrenzt. NFS-Prüfung, Speicherplatzschutz, SSH-Verbindungsgrenzen und manuelles Abbrechen bleiben unabhängig wirksam. `BBM_COMMAND_TIMEOUT` gilt weiterhin für andere Befehle, zum Beispiel die Archivpflege.

Die Jobübersicht zeigt zusätzlich eine Quellenstatistik mit Originalgröße und Dateianzahl. Nach einem erfolgreichen oder mit Warnung abgeschlossenen Backup werden die Werte direkt aus Borgs Abschlussstatistik übernommen. Über **Aktualisieren** beziehungsweise **Quellenstatistik** kann ein repositoryunabhängiger Live-Scan auf dem Quellgerät gestartet werden. Der bevorzugte Scanner berücksichtigt die im Job hinterlegten Borg-Ausschlussmuster sowie „Cache-Verzeichnisse ausschließen“, `nodump` und „Nur jeweiliges Quelldateisystem“. Pfadbasierte Ausschlüsse werden vor der Metadatenabfrage geprüft, sodass ausgeschlossene Dateien und komplette Verzeichnisbäume möglichst ohne unnötige `stat()`-Zugriffe übersprungen werden. Er schreibt kein Archiv. Normale erfolgreiche Scans zeigen nur Herkunft und Zeitpunkt. Kann ein Ausschluss auf einem ungewöhnlichen Client nicht sicher nachgebildet werden, erscheint ausschließlich eine konkrete Einschränkungsursache. Eingehängte Unterverzeichnisse werden mitgezählt, wenn **Nur jeweiliges Quelldateisystem** deaktiviert ist. Ist die Option aktiv, werden erkannte Unter-Mounts wie beim eigentlichen Borg-Backup übersprungen und im Scan-Protokoll ausdrücklich genannt. Nach dem nächsten abgeschlossenen Backup werden die Werte wieder durch Borgs exakte Statistik nach Anwendung der Ausschlüsse ersetzt.



Der Jobbereich besteht aus zwei breiten Blöcken: oben der kompakte Editor, darunter die filter- und sortierbare Jobtabelle. Sortiert werden kann nach Name, Status, Gerät oder Repository; die Auswahl bleibt pro Benutzer und Browser erhalten. Grunddaten, Quellpfade und Ausschlüsse werden nebeneinander angeordnet; Dateisystemoptionen und Aufbewahrung lassen sich bei Bedarf aufklappen. Dadurch bleibt der Editor auch bei vielen Optionen deutlich kürzer.

Nach dem Speichern eines Jobs steht unter **Mehr → Repository-Zugang** die passende Einrichtung direkt im Jobbereich bereit. Für verwaltete Repositories erzeugt der Manager dabei ausschließlich den Schlüssel für die konkrete Kombination aus Gerät und Repository. Andere Repository-Zugänge desselben Geräts werden nicht unnötig erneuert. Der Status und fehlende Zugänge sind in der Jobliste unmittelbar sichtbar. Unter **Mehr → Verwalten** kann der Job außerdem direkt aktiviert oder deaktiviert werden. Deaktivierte Jobs behalten sämtliche Optionen und Zeitplanzuordnungen, werden aber nicht gestartet; laufende oder wartende Ausführungen müssen vor dem Deaktivieren abgeschlossen oder beendet sein.

Ein Backup-Job verbindet:

- ein Gerät
- ein Repository
- einen oder mehrere Quellpfade
- Ausschlüsse
- Archivnamensvorlage
- Kompression
- Borg-Create-Optionen
- Aufbewahrungsregeln

#### Quellpfade

Quellpfade werden zeilenweise als absolute POSIX-Pfade angegeben:

```text
/home
/etc
/srv/data
```

Bei Quelle `/` sollte **Nur jeweiliges Quelldateisystem** in der Regel aktiviert bleiben. Eingehängte Unterdateisysteme werden dann bewusst nicht durchlaufen. Sollen beispielsweise mehrere NFS-Mounts unter einem gemeinsamen Quellordner gesichert werden, muss die Option deaktiviert oder jeder Mount als eigener Quellpfad angegeben werden. Die manuelle Quellenstatistik verwendet dieselbe Dateisystemgrenze wie das Backup.

#### Zentrale Ausschlussvorlagen

Unter **System → Einstellungen → Ausschlussvorlagen** können beliebig viele benannte Vorlagen gepflegt werden. Damit der Einstellungsbereich auch bei vielen Vorlagen kompakt bleibt, wird jeweils nur eine Vorlage über die Auswahlbox geladen und bearbeitet. Die mitgelieferte Standardvorlage lautet:

```text
Linux-Systempfade
/proc
/sys
/dev
/run
/tmp
/var/tmp
```

Im Jobformular wird eine Vorlage ausgewählt und mit **Vorlage zur Liste hinzufügen** in die Ausschlussliste kopiert. Bereits vorhandene Muster werden nicht doppelt eingetragen. Neue Backup-Jobs starten standardmäßig mit deaktivierter vollständiger Dateiliste; A/M/C/E-Zähler, Warnungserkennung und Borg-Fortschritt bleiben trotzdem verfügbar.

Wichtig:

- Vorlagen sind zentrale Eingabehilfen.
- Ein Job speichert weiterhin seine eigene feste Ausschlussliste.
- Eine spätere Änderung der Vorlage verändert bestehende Jobs nicht automatisch.
- Dadurch bleiben vorhandene Jobs nachvollziehbar und werden nicht unerwartet verändert.

Eigene Vorlagen können beispielsweise für Docker, Nextcloud, Home-Verzeichnisse oder temporäre Anwendungsdaten angelegt werden.

#### Ausschlussmuster

Jede Zeile wird als eigener Borg-Parameter übergeben:

```bash
--exclude MUSTER
```

Beispiele:

```text
/proc
/sys
*/.cache
*.tmp
/home/*/Downloads
```

#### Archivnamen

Jeder Job erhält ein kompaktes, dauerhaft reserviertes Präfix:

```text
bbm-12-
```

Die konfigurierbare Vorlage wird dahinter angefügt:

```text
{hostname}-{now:%Y-%m-%dT%H:%M:%S}
```

Damit entsteht beispielsweise `bbm-12-server01-2026-07-17T22:00:00`. Verwendete Job-IDs werden auch nach dem Löschen dauerhaft reserviert und nicht erneut vergeben. Ein Job kann mehrere dauerhaft gespeicherte Archivserien besitzen; vorhandene zugeordnete Archive bleiben wiederherstellbar und werden bei der Aufbewahrung berücksichtigt. Die Vorlage muss `{now...}` oder `{utcnow...}` enthalten.

#### Zeitsteuerung

Backup-Jobs enthalten keinen eigenen Cron-Zeitplan mehr. Ohne zentrale Zuordnung werden sie ausschließlich manuell ausgeführt. Die Jobliste zeigt je Job eindeutig **Manuell** oder **Nach Zeitplan** sowie die Namen der zugeordneten Zeitpläne.

#### Kompression

Unterstützt werden die gemeinsamen Borg-1.2-bis-1.4-Spezifikationen:

- `none`
- `lz4`
- `zstd`
- `zlib`
- `lzma`
- `auto,...`
- `obfuscate,...` für verschlüsselte Repositories

#### Create-Optionen

- `--one-file-system`
- `--exclude-caches`
- `--exclude-nodump`
- `--numeric-ids`
- `--list` – verarbeitete Dateien mit Borg-Status und Pfad im Live-Protokoll anzeigen
- `--files-cache`
- `--checkpoint-interval`
- `--lock-wait 600`

#### Aufbewahrung

- Letzte Archive: `--keep-last`
- Stündlich: `--keep-hourly`
- Täglich: `--keep-daily`
- Wöchentlich: `--keep-weekly`
- Monatlich: `--keep-monthly`
- Jährlich: `--keep-yearly`

Der Wert 0 deaktiviert die jeweilige Regel. Die Archivbereinigung (Borg Prune) wird auf das feste Jobpräfix begrenzt. Die Systemeinstellung für Compact gilt ausschließlich für Zeitpläne: Nach der vollständigen erfolgreichen Archivbereinigungsphase wird je betroffenem Repository höchstens einmal Compact ausgeführt. Manuell gestartete Archivbereinigungen lösen darüber kein Compact aus. Compact wird mit ausführlicher Borg-Ausgabe gestartet, sodass im Laufprotokoll auch die von Borg geschätzte freigegebene Größe erscheint, sofern tatsächlich unreferenzierte Segmente vorhanden sind.

#### Jobaktionen

Direkt verfügbar:

- Backup starten
- Archive öffnen
- Verbindung prüfen

Unter **Weitere Aktionen**:

- Job-Info
- Borg-Version
- Repository prüfen
- Daten vollständig prüfen
- geänderten Repository-Standort einmalig bestätigen
- Aufbewahrung anwenden
- Speicher freigeben
- alle Repository-Archive anzeigen
- Job bearbeiten
- Job löschen

Geöffnete Aktionsbereiche bleiben bei automatischen Hintergrundaktualisierungen geöffnet.

Meldet Borg auf dem Backupgerät eine frühere URL, gilt die folgende Bestätigung für dieses Gerät. Für die Verbindungsprüfung des Managers gibt es die separate Aktion unter **Repositories**. Borg blockiert dann absichtlich, bis der neue Standort bestätigt wurde. Administratoren verwenden beim betroffenen Job unter **Mehr → Prüfen → Geänderten Repository-Standort bestätigen** die einmalige Sicherheitsfreigabe. Die Aktion setzt `BORG_RELOCATED_REPO_ACCESS_IS_OK=yes` nur für diesen einen Prüflauf; normale Backups bestätigen Standortänderungen niemals automatisch. Vor der Bestätigung müssen SSH-Fingerprint, Repository-Ziel und beabsichtigter Umzug geprüft sein.

Die Bestätigung ist technisch eine Aktion des jeweiligen Geräts für das Repository, nicht des einzelnen Jobs. Mehrere Klicks über verschiedene Jobs desselben Geräts werden deshalb zu einem Lauf zusammengeführt. Bestätigungen unterschiedlicher Geräte werden über die repositoryweite FIFO-Warteschlange nacheinander ausgeführt. Borg wartet dabei bis zu 600 Sekunden auf eine noch aktive Repository-Sperre. Schlägt die Aktion danach weiterhin mit `lock.exclusive (timeout)` fehl, greift außerhalb der Manager-Warteschlange noch ein Borg-Prozess zu oder es liegt eine sicher zu prüfende verwaiste Sperre vor.

### Zentrale Zeitpläne

Bei „Ausgewählte Geräte“ und „Ausgewählte Backup-Jobs“ kannst du mehrere Einträge einzeln anhaken. Ein Klick auf die Zeile schaltet das Häkchen um. Die Zahl neben der Überschrift zeigt, wie viele Einträge ausgewählt sind.

Zeitpläne werden im eigenen Bereich **Zeitpläne** verwaltet. Ein Zeitplan kann auf drei Arten zugeordnet werden:

- einzelne oder mehrere Geräte: erfasst alle aktiven Jobs dieser Geräte
- ein Repository: erfasst alle aktiven Jobs des Repositorys, einschließlich später neu angelegter Jobs
- einzelne oder mehrere Backup-Jobs

Unterstützt werden täglich, Montag bis Freitag, Wochenende, ausgewählte Wochentage, monatlich und frei definierte fünfteilige Cron-Ausdrücke. Pro Zeitplan sind bis zu 24 Uhrzeiten beziehungsweise Cron-Ausdrücke möglich. Alle Ausführungen verwenden `Europe/Berlin`.

Jeder Zeitplan kann eine eigene Obergrenze für gleichzeitig laufende Ausführungen erhalten. `0` bedeutet, dass nur die globale Grenze gilt; mit `1` werden auch Jobs verschiedener Geräte und verschiedener Repositorys aus diesem Zeitplan nacheinander gestartet. Die Zeitplangrenze gilt nur für Läufe, die von genau diesem Zeitplan ausgelöst wurden.

Ein aktiver Backup-Job darf nur einem aktiven zentralen Zeitplan zugeordnet sein. Überlappende Zuordnungen werden beim Speichern abgewiesen, damit ein Job nicht doppelt gestartet wird. Beim Upgrade werden vorhandene Job-Cronwerte automatisch als eigene zentrale Zeitpläne übernommen; anschließend wird das alte Jobfeld geleert.

Läuft für einen Job bereits eine Ausführung oder wartet sie in der Warteschlange, überspringt der Zeitplan diesen Job für den aktuellen Termin. Es entsteht kein zusätzlicher Lauf und keine Fehlermail. Andere Jobs bleiben eingeplant, auch auf demselben Gerät. Beim nächsten Termin prüft der Zeitplan den Job erneut.

Ein Zeitplan arbeitet phasenweise: Zuerst werden die übrigen Backups unter Beachtung der Parallelitätsgrenzen abgearbeitet. Erst wenn alle Backup-Läufe beendet sind, folgen die konfigurierten Archivbereinigungen. Danach wird pro betroffenem Repository höchstens **ein** Compact ausgeführt – unabhängig davon, wie viele Jobs dieses Repository im Zeitplan verwendet haben. Damit entstehen bei mehreren Jobs auf demselben Repository keine redundanten Compact-Läufe.

Für manuell gestartete Backups können im Job unter **Aufbewahrung** optional **Nach manuellem Backup Archivbereinigung ausführen** und anschließend **Compact ausführen** aktiviert werden. Diese Kette reserviert das Repository vom Start des Backups bis zum Abschluss der Nachbereitung; später gestartete Jobs desselben Repositorys warten, bis Backup, Archivbereinigung und optional Compact abgeschlossen sind.

### Warteschlange und Parallelitätsgrenzen

Pro physischem Borg-Repository wird immer genau eine Ausführung zugelassen. Diese Grenze ist nicht konfigurierbar, weil Borg ein Repository für schreibende Vorgänge selbst exklusiv sperrt. Backup, Check, Archivbereinigung, Compact, Archivlöschung und Reset desselben Repositorys laufen daher zuverlässig nacheinander.

Unter **System → Einstellungen → Parallelitätsgrenzen** kann für jedes erkannte Repository-Dateisystem eine gemeinsame Obergrenze gesetzt werden. Das gilt sowohl für verwaltete Mounts unter `/repositories` als auch für externe SSH-Ziele, sobald BBM über die Dateisystemprüfung deren tatsächlichen Remote-Mount erkannt hat. Mehrere externe Repositorys derselben SSH-Identität auf demselben von `df` gemeldeten Dateisystem teilen dann eine gemeinsame Grenze. Bei einem Wert von `2` dürfen dort beispielsweise zwei verschiedene Repositorys gleichzeitig arbeiten; weitere Repositorys desselben Dateisystems warten. Mehrere Jobs desselben Repositorys bleiben unabhängig davon serialisiert. `0` bedeutet für das jeweilige Dateisystem unbegrenzt. Manuelle Quellenstatistiken zählen ebenfalls gegen die globale Ausführungsgrenze und besitzen zusätzlich eine eigene Obergrenze mit Standard `1`; sie belegen bewusst weder Repository- noch Dateisystemkapazität, weil ausschließlich das Quellgerät gelesen wird. Zusätzlich gilt weiterhin eine gegebenenfalls niedrigere Grenze des auslösenden Zeitplans.
Änderungen an einer Dateisystemgrenze wirken auch auf bereits wartende Läufe, ohne dass die Warteschlange zunächst vollständig leer werden muss. Persistierte Läufe verwenden dafür nur noch den datenbankgestützten FIFO-Ausführungsplan; eine zusätzliche prozesslokale Reservierung findet nicht statt. Externe Gruppen erscheinen nach einer erfolgreichen Repository-Speicherprüfung beziehungsweise nach dem Laden der Systemdiagnose. Solange kein Remote-Dateisystem ermittelt werden konnte, bleibt nur die sichere repositoryweise Serialisierung aktiv. Unter **System → Systemdiagnose → Repository-Dateisysteme** werden für lokale und erkannte externe Dateisysteme die tatsächlich wirksame Parallelitätsgrenze sowie die aktuelle Belegung als **aktiv / wartend** angezeigt; darüber stehen außerdem die globale Grenze und die separate Quellenstatistik-Grenze.

Die Reihenfolge wird dauerhaft über die Datenbank als FIFO bestimmt. Maßgeblich ist das tatsächliche Repository-Ziel – bei verwalteten Repositorys das Verzeichnis, bei externen Repositorys die URL – und nicht nur die interne Datenbank-ID. Freie Plätze werden mit startfähigen Läufen belegt; ein älterer Lauf, der selbst an Repository-, Mount-, Zeitplan- oder globaler Grenze wartet, blockiert unabhängige Ziele nicht unnötig. Im Laufprotokoll wird die konkret blockierende Grenze mit Lauf-ID genannt. Die Manager-Warteschlange kann Borg-Prozesse außerhalb des Managers nicht erfassen; Borg verwendet deshalb zusätzlich seine eigene Sperrlogik und `--lock-wait`.

### Ausführungen und Protokolle

Jede Aktion erzeugt einen Lauf mit:

- Lauf-ID
- Jobbezeichnung
- Aktion
- Status
- Startzeit
- Endzeit
- Dauer
- Ausführungsart `Manuell` oder `Zeitplan`
- Name des auslösenden Zeitplans
- Archivname und Borg-Größenstatistik bei Backup-Läufen
- Diagnose
- lesbarer Ausgabe
- technischen Details

Die Standardansicht zeigt eine aufbereitete Borg-Ausgabe mit Job, Gerät, Quellen, eindeutig als **Borg auf Client** bezeichneter Version, Statistik und Ergebnis. Der Detailkopf zeigt zusätzlich die Ausführungsart und – bei Backup-Läufen – die gespeicherten Original-, komprimierten und deduplizierten Größen. Bei `rc 1` sammelt der Manager Warnungsursachen bereits während des Borg-Prozesses und speichert sie strukturiert direkt am Lauf. Dadurch bleiben frühe Warnungen auch dann erhalten, wenn danach sehr große Dateilisten folgen oder die sichtbare Protokollansicht gekürzt wird. Borg-Status `C` bedeutet „Datei während der Sicherung verändert“, `E` kennzeichnet einen Datei-Zugriffs- oder Lesefehler; zusätzlich werden verschwundene Dateien, Berechtigungsfehler, E/A-Fehler und nie passende Include-/Exclude-Muster unterschieden. Ist die Joboption **Verarbeitete Dateien im Live-Protokoll anzeigen** aktiv, werden alle Borg-Status und Pfade fortlaufend in die dateibasierte Protokolldatei geschrieben. Normale Dateiblöcke bleiben dabei im Rohdatenpfad: Sie werden nicht vollständig nach UTF-8 dekodiert, nicht zeilenweise in Python zerlegt und nicht fortlaufend in SQLite gespiegelt. Nur Blöcke mit `C`, `E` oder textuellen Borg-Warnungen werden genauer ausgewertet. Bei deaktivierter vollständiger Dateiliste verwendet Borg `--list --filter AMCE`: `A` und `M` werden ausschließlich als leichtgewichtige Live-Zähler ausgewertet und nicht in das permanente Protokoll geschrieben; `C` und `E` bleiben wegen der Warnungsdiagnose erhalten. Unveränderte `U`-Einträge werden weiterhin nicht angefordert. Unabhängig von dieser Option verwendet der Manager zusätzlich Borg `--progress`: Im Live-Dialog erscheinen dadurch die aktuell verarbeitete Dateianzahl, Original-/komprimierte/deduplizierte Datenmenge und der aktuell bearbeitete Pfad. Zusätzlich werden die Zähler `A` (neu), `M` (geändert), `C` (während des Einlesens verändert) und `E` (Fehler) sowie der zuletzt gemeldete A/M/C/E-Pfad angezeigt. Liegt eine nutzbare Quellenstatistik vor, friert jeder neu gestartete Backup-Lauf die zuletzt bekannte Quellengröße und Dateianzahl als eigene Laufbasis ein. Borg O (Originaldaten) und N (verarbeitete Dateien) werden direkt von dieser eingefrorenen Basis abgezogen. Die Restzeit ist anschließend eine rein deterministische Berechnung aus den verbleibenden Bytes mit der festen Annahme eines 1-Gbit/s-Interfaces und 80 % nutzbarem Durchsatz (effektiv 0,8 Gbit/s); die verbleibende Dateianzahl erhöht die Zeit nur über einen kleinen festen Korrekturfaktor, wenn die durchschnittlich verbleibenden Dateien klein sind. Aktuell gemessener Netzwerkdurchsatz, kurzfristige Borg-Raten, Files-Cache-Phasen und frühere Gesamtlaufzeiten werden nicht verwendet. Ein schneller Cache-Durchlauf kann die Restzeit damit nicht mehr sprunghaft verkürzen. Wird die eingefrorene Byte-Basis überschritten, wird keine Restzeit mehr berechnet, statt einen negativen Rest oder fälschlich 0 Minuten anzuzeigen. Ohne bekannte Quellenbasis bleibt die Fortschrittsleiste unbestimmt und es wird keine Restzeit berechnet. A/M/C/E bleiben ausschließlich leichtgewichtige Live-Zähler. Für die aktuelle Quelle wird nur der jeweils neueste Borg-Progresswert im Arbeitsspeicher gehalten; ein zusätzlicher Verlauf wird nicht mehr aufgebaut. Die Kachel **Netzwerk** zeigt dagegen den seit Jobstart kumulierten Upload-/Download-Traffic des Client-Interfaces, das Linux für die Repository-Route gewählt hat; diese beiden Summen werden zusammen mit der Ausführung dauerhaft gespeichert. Da Kernel-Interfacezähler verwendet werden, ist anderer Verkehr auf demselben Interface enthalten. Im Kopf des geöffneten Live-Dialogs zeigt **Client-Netzwerk** zusätzlich bis zu drei aktive IPv4-Interfaces des Clients mit Interface-Name, IP-Adresse und aktueller Upload-/Downloadrate; das Repository-Routeninterface steht zuerst. Diese momentanen Interface-Raten werden nicht gespeichert. Daneben zeigt eine separate **BBM**-Anzeige den gesamten Upload-/Downloadverkehr der nicht-loopback Netzwerkinterfaces des Manager-Containers. Sie dient insbesondere dazu, unerwarteten Manager-Netzwerkverkehr während eines Backups sichtbar zu machen und wird nur bei geöffnetem Live-Dialog ermittelt. Administratoren können einen wartenden oder laufenden Job außerdem direkt im Live-Dialog über **Job stoppen** kontrolliert abbrechen; ein Wechsel zu „Letzte Aktivitäten“ ist dafür nicht mehr erforderlich. Gibt Borg trotz `rc 1` tatsächlich keine Detailzeile aus, wird dies ausdrücklich als **Ursache nicht ausgegeben** angezeigt. Der vollständige SSH-/Borg-Befehl, stdout und eine gefilterte Fehler-/Warnungsausgabe stehen getrennt unter **Technische Details**. Borg schreibt Dateilisten und Statistik regulär nach stderr; normale Statuszeilen werden nicht als Fehler angezeigt.

Laufende Aktionen können gestoppt werden. Der Manager beendet dabei nicht mehr nur den direkten Wrapper-Prozess, sondern die vollständige Prozessgruppe aus SSH, Shell, runuser und Borg. Bei über SSH auf einem Gerät ausgeführten Backups bleibt nach der einmaligen Geheimnisübergabe zusätzlich ein überwachter Steuerkanal offen. Ein Abbruch schließt zuerst diesen Kanal; der Remote-Wrapper signalisiert Borg auf dem Gerät mit SIGINT und wartet auf das tatsächliche Prozessende, bevor SSH und der repositoryweite Queue-Platz freigegeben werden. Das verhindert insbesondere zurückbleibende Locks externer Repositorys. Erst bei ausbleibender Reaktion folgen SIGTERM und als letzte Stufe SIGKILL. Die Abbruchanforderung wartet auf diesen Abschluss, bevor ein neuer Lauf angeboten wird. Ein automatisches `borg break-lock` wird bewusst nicht ausgeführt, da bei gemeinsam genutzten Repositories sonst eine aktive Sperre eines anderen Clients entfernt werden könnte. Abgeschlossene Jobläufe können wiederholt oder einzeln gelöscht werden. Die Ausführungsliste bietet die Filter Alle, laufend/wartend, fehlgeschlagen, Warnung, erfolgreich und abgebrochen sowie eine Textsuche.

Neue vollständige Live-Protokolle werden ausschließlich als Dateien unter `/data/run-logs/run-ID.log` gespeichert. Während eines Laufs hält der Manager dafür einen gepufferten Log-Writer offen und schreibt Rohdatenblöcke von bis zu 256 KiB; der Dateipuffer wird spätestens nach 1 MiB beziehungsweise 750 ms geleert. Bei geschlossenem Laufdialog fragt die WebUI nur Statusdaten ab. Bei geöffnetem Live-Log überträgt der Server anhand eines Dateioffsets ausschließlich neu hinzugekommene Bytes. Initiale Logabfrage und Hintergrund-Polling sind serialisiert; verspätete Antworten können deshalb keinen Kopfblock doppelt anhängen. Fällt der Browser hinter die Ausgabe zurück oder wird die Logdatei gekürzt, wird automatisch der neueste begrenzte Ausschnitt geladen. Die aktive Browseransicht bleibt auf 768 KiB begrenzt; nach Abschluss wird die konfigurierte vollständige Kopf-/Endansicht einmal geladen. SQLite enthält nur Laufmetadaten, kleine bereinigte stdout-/Diagnosevorschauen und strukturierte Warnungszusammenfassungen. Normale Borg-Statuspfade werden weder während des Laufs noch beim Abschluss in die Datenbank geschrieben. Nur konkret betroffene Warnungspfade bleiben begrenzt strukturiert gespeichert, da Ausführungsdetails und Benachrichtigungen sie benötigen. Auch der laufende Prozess hält die Dateiliste nicht vollständig im Arbeitsspeicher. Beim Start werden ältere Rohvorschauen bei Bedarf zuerst in Logdateien gesichert, aus SQLite entfernt und die Datenbank anschließend mit `VACUUM` komprimiert.

Unter **System → Einstellungen → Ausführungs- und Benachrichtigungsprotokolle** sind konfigurierbar:

- Aufbewahrungsdauer in Tagen; `0` bedeutet unbegrenzt
- maximale Größe je Logdatei
- maximale in der WebUI geladene Protokollmenge
- sofortige Bereinigung abgelaufener Ausführungsprotokolle und Benachrichtigungszustellungen
- vollständiges Löschen aller Protokolle

Die automatische Bereinigung läuft täglich um 03:30 Uhr Europe/Berlin. Aktive und wartende Läufe werden niemals entfernt. Für jeden noch vorhandenen Backup-Job bleibt unabhängig von der Frist ausschließlich der neueste erfolgreiche beziehungsweise mit Warnung abgeschlossene Backup-Lauf als belastbarer letzter Sicherungsstand erhalten. Fehlgeschlagene oder abgebrochene Backup-Läufe werden nicht als „Letzter Stand geschützt“ markiert und unterliegen der normalen Aufbewahrungsfrist beziehungsweise können einzeln gelöscht werden. Die Quellenstatistik liegt direkt am vorhandenen Job und wird von der Fristbereinigung ebenfalls nicht entfernt. Wird ein Job gelöscht, entfällt dieser Schutz für dessen historische Läufe. Die Zustellungsprotokolle der Benachrichtigungen verwenden dieselbe Aufbewahrungsdauer. Nur **Alle Protokolle löschen** entfernt auch die geschützten letzten Backup-Stände, alle Benachrichtigungszustellungen und setzt die gespeicherten Quellenstatistiken vorhandener Jobs zurück. Bei manueller Bereinigung werden die logischen Änderungen sofort abgeschlossen. Ein angeforderter SQLite-Neuaufbau mit `VACUUM` wird aus Sicherheitsgründen für den nächsten Manager-Start vorgemerkt und vor Freigabe der WebUI ausgeführt; dadurch blockiert keine exklusive SQLite-Sperre die laufenden API-Abfragen.

Passphrasenfehler werden erst nach Abschluss eines fehlgeschlagenen Borg-Laufs diagnostiziert. Vorläufige Live-Fragmente können daher keine kurzzeitig eingeblendete falsche Meldung „Passphrase abgelehnt“ mehr erzeugen.

Unter **System → Einstellungen → Anzeige und Aktualisierung → Interface-Anzeige in der Kopfzeile** kann zusätzlich ein permanenter Netzwerkmonitor aktiviert werden. Als Quelle dient wahlweise das BBM-Hostsystem oder ein einzelnes aktiviertes verwaltetes Gerät. Automatisch werden bis zu fünf aktive Interfaces berücksichtigt; alternativ können nach einer Interface-Erkennung bis zu fünf Einträge manuell gewählt werden. Die tatsächlich angezeigte Anzahl ist zwischen 1 und 5 einstellbar. Angezeigt werden Interface-Name, primäre IPv4-Adresse und die aus Kernel-RX/TX-Zählern berechnete aktuelle Download-/Uploadrate. Das Intervall ist von 2 bis 60 Sekunden einstellbar. Für entfernte Geräte läuft nur eine kurze Controller-SSH-Netzwerkabfrage, kein Borg-Befehl. Die Werte werden nicht gespeichert. Auf Docker-Installationen nutzt die Standardquelle read-only eingebundene Host-Netzwerkstatistiken; falls diese nicht verfügbar sind, kennzeichnet die WebUI den Fallback auf die Container-Sicht.

### Archive

Der Archivbrowser arbeitet ohne FUSE wie ein Dateibrowser. Er zeigt Breadcrumb-Navigation sowie Name, Größe, Typ, POSIX-Rechte, Besitzer/Gruppe und Änderungszeit der Archivobjekte.



Die Archivübersicht ist repositoryzentriert. **Archive anzeigen** liest ausschließlich den persistenten Zwischenspeicher unter `/data/archive-cache` und startet niemals einen langen Borg-Scan innerhalb der HTTP-Anfrage. Ist noch kein Cache vorhanden, weist die WebUI darauf hin und bietet **Neu aus Repository einlesen** an. Dieser Repository-Scan wird als normale Hintergrund-Ausführung mit eigener Lauf-ID eingereiht; `borg info` und – bei Checkpoints beziehungsweise Kompatibilitätsfällen – `borg list` können dadurch auch bei sehr großen Repositorys länger laufen, ohne dass ein Reverse Proxy die Operation mit HTTP 504 beendet. Nach erfolgreichem Abschluss wird der Cache atomar ersetzt und die geöffnete Archivansicht automatisch neu geladen. Ein Backup-Job ist für das Auflisten, Anzeigen von Archivinformationen und Durchsuchen des Inhalts nicht erforderlich.

Verfügbare Funktionen:

- Repository direkt auswählen und die gespeicherte Liste sofort anzeigen
- Archivcache-Zeitpunkt und Datenquelle in der Zusammenfassung erkennen
- bei extern vorgenommenen Änderungen bewusst **Neu aus Repository einlesen** ausführen
- alle Archive des Repositorys immer absteigend mit dem neuesten Archiv zuerst anzeigen
- Archive anhand reservierter Archivserien, Borg-Hostname oder Archivname dem richtigen Gerät zuordnen und danach filtern
- nicht eindeutig erkennbare Archivnamen bei Bedarf separat anzeigen
- Jobzuordnung anhand der Archivpräfixe erkennen
- Legacy- und fremde Archive erkennen
- Checkpoint-Archive optional einblenden
- Archivdetails anzeigen
- Archivinhalt ohne FUSE durchsuchen
- bei eindeutiger Jobzuordnung Archive vergleichen, umbenennen oder wiederherstellen
- einzelne oder mehrere Archive repositoryweit auswählen und mit einer gemeinsamen Sicherheitsbestätigung löschen
- gemischte Auswahlen in Bestätigung und Laufprotokoll als **Mehrere Geräte** kennzeichnen
- nach der gesamten Mehrfachlöschung optional genau einmal Compact ausführen
- Compact unabhängig von einem Backup-Job direkt in der Repository-Liste starten

Die Gerätezuordnung verwendet zuerst aktuelle und historische Jobpräfixe. Für Legacy- oder fremde Archive werden anschließend der von Borg gespeicherte Hostname und ein aus dem Archivnamen erkennbares Gerät mit den konfigurierten Geräten abgeglichen. Aktuelle Namen wie `bbm-12-server01-2026-07-17T22:00:00`, historische Manager-Präfixe und übliche Muster wie `server01-2026-07-17_22-00-00` oder `docker-2026-07-17_03-20` werden erkannt. Sekunden im Zeitstempel sind optional. Der Filter arbeitet ausschließlich im Browser auf dem persistenten Cache und löst keinen zusätzlichen Borg-Aufruf aus. Eine Löschanforderung wird anhand der streng validierten ausgewählten Archivnamen sofort als normale Ausführung eingereiht und öffnet deren Protokoll. Das Repository wird nicht noch einmal innerhalb der HTTP-Anfrage vollständig eingelesen; ein inzwischen extern entferntes Archiv erscheint stattdessen als Borg-Fehler im sichtbaren Löschlauf.

Nach erfolgreichen Backups oder Archivbereinigungen oder Archivumbenennungen wird ausschließlich der Cache des betroffenen Repositorys invalidiert. Nach einer begonnenen Archivlöschung wird der Cache auch bei Abbruch oder Fehler verworfen, weil eine Mehrfachaktion bereits teilweise wirksam gewesen sein kann. Die nächste Anzeige baut ihn einmalig neu auf. Repositorys, die sich nicht geändert haben, werden weiterhin direkt aus dem Cache angezeigt. Bei verwalteten Repositories verwendet der Manager den direkten lokalen Pfad. Externe Repositories öffnet er selbst per Borg und SSH mit den zentral verschlüsselt gespeicherten Repository-Zugangsdaten. Ein Backup-Job ist für Lesen, Archivinformationen und Browsen nicht erforderlich. Restore und andere datenpfadabhängige Aktionen benötigen weiterhin einen passenden Ziel- beziehungsweise Quell-Client.

### Archivbrowser

Der Archivbrowser benötigt kein FUSE. Er verwendet Borg List und lädt jeweils die aktuelle Verzeichnisebene.

Zusätzlich kann ein Administrator standardmäßig ein Archiv eines lokal verwalteten Repositorys schreibgeschützt in den konfigurierten Hostpfad einhängen. Die Mounts verwenden FUSE `allow_other`, sodass der propagierte Mount auch vom Docker-Host aus betreten werden kann; das Image aktiviert dafür `user_allow_other` in `/etc/fuse.conf`. Die normale Compose-Konfiguration stellt dafür `/dev/fuse`, `SYS_ADMIN`, AppArmor-Freigabe und `rshared`-Mount-Propagation bereit. Externe SSH-Repositories bleiben vorerst ausgeschlossen. Pro Repository ist höchstens ein aktiver Mount möglich. Währenddessen warten Repository-Läufe; Archivbereinigung, Compact, Löschen und Umbenennen sind bis zum Aushängen gesperrt. Aktive und verwaiste Mount-Einträge werden in der Archivansicht angezeigt und können dort ausgehängt beziehungsweise entfernt werden.

Funktionen:

- in Ordner navigieren
- Dateityp, Größe und Änderungszeit anzeigen
- Dateien markieren
- Ordner markieren
- Auswahl in den Restore übernehmen
- Auswahl als TAR.GZ exportieren
- dauerhaft sichtbare Fehlermeldungen

### Archivexport

Wähle unter **Archive** die Aktion **Inhalt durchsuchen**, markiere die gewünschten Pfade und wähle **Auswahl exportieren (.tar.gz)**. Für den Export genügt der geprüfte Repository-Zugang des Managers. Das gilt auch für externe SSH-Repositories ohne zugeordneten Backup-Job. Für die Wiederherstellung ist weiterhin ein eindeutig zugeordneter Job erforderlich.

Der Manager schreibt die komprimierte Datei im Hintergrund nach `/data/exports`. Dafür muss auf dem Manager ausreichend Platz frei sein. Du kannst die Seite wechseln oder neu laden. Kehre mit demselben Administratorkonto zu **Archive** zurück und wähle **TAR.GZ herunterladen**. Ein fertiger Export ist 30 Minuten verfügbar und wird nach dem vollständigen Download entfernt. Mit **Export abbrechen** beendest du einen laufenden Auftrag. Bei einem Neustart des Managers gehen laufende und bereitgestellte Exporte verloren. Das Borg-Archiv bleibt erhalten.

### Wiederherstellung

BBM begrenzt die Gesamtdauer von `borg create` und `borg extract` auch bei `BBM_COMMAND_TIMEOUT=86400` nicht. Für Backups kannst du im Job eine maximale Gesamtlaufzeit setzen. Die Voreinstellung 0 bedeutet unbegrenzt. Wiederherstellungen, Probeläufe und das Entpacken für einen Export haben keine feste Laufzeitgrenze. Das gilt auch für die Vorbereitung innerhalb der Wiederherstellung. BBM erneuert die befristete SSH-Berechtigung für ein zusätzliches Zielgerät während des Restores und entfernt sie bei Laufende. Manuelles Stoppen bleibt möglich.

#### SSH-Endpunkt pro Repository

Unter **Repositories → Bearbeiten → SSH-Endpunkt für den Restore** kannst du für ein verwaltetes Repository eine andere Adresse desselben Managers hinterlegen. Zulässig sind z. B. `backup.example.org`, `192.0.2.20:2222` oder `[2001:db8::20]:2222`. Ohne Port gilt `BBM_REPOSITORY_SSH_PORT`. Ein leeres Feld übernimmt wieder `BBM_REPOSITORY_PUBLIC_HOST` und den globalen Port.

Die Wiederherstellungsansicht zeigt die Adresse zum gewählten Job. Das Zielgerät muss sie erreichen und dort denselben SSH-Hostschlüssel vorfinden. Prüfe den Weg mit **Nur testen**. Der Endpunkt gilt für neue Testläufe und Wiederherstellungen. Backup-Verbindungen, die Steuerverbindung zum Gerät, NFS-Mounts und die Borg-Adresse bleiben unverändert. Externe Repositories verwenden ihre eigene URL.

#### Vorhandene Daten

- **Nur in leeres Zielverzeichnis wiederherstellen** ist der Standard für ein alternatives Ziel. BBM legt einen fehlenden Zielordner an.
- **Vorhandene Dateien überspringen** ergänzt nur fehlende Pfade. Bereits vorhandene Dateien bleiben auch bei abweichendem Inhalt erhalten. Abweichende Dateigrößen führen zu einer Warnung mit bis zu zehn Beispielpfaden. Gleiche Größe ist kein Nachweis für identischen Inhalt.
- **Vorhandene Dateien überschreiben** erfordert beim Schreiben eine zusätzliche Bestätigung. Am alternativen Ziel werden reguläre Dateien der Auswahl ersetzt. Andere Dateien bleiben erhalten. Ohne Pfadauswahl umfasst der Lauf das gesamte Archiv.

Nach einem Abbruch wähle dasselbe Archiv, Gerät, Ziel, dieselbe Pfadauswahl und dasselbe Layout. Mit **Überspringen** prüft BBM die Pfade neu. Ein gespeicherter Dateioffset ist dafür nicht erforderlich. Prüfe unvollständige Dateien und stelle sie gezielt mit **Überschreiben** erneut her. Kontrolliere beim Ändern der Auswahl die Anordnung im Ziel, da sich die Auswahlwurzel verschieben kann.

Die Prüfung läuft auf dem Zielgerät vor der Extraktion. Währenddessen und bis zum Abschluss darf kein anderer Prozess das Ziel verändern. Für das Ergänzen und Überschreiben in alternativen Zielen erstellt BBM eine temporäre Liste der benötigten Archivpfade auf dem Zielgerät. Vorhandene Verzeichnisse werden weiterverwendet. Symbolische Links im Verzeichnispfad, nicht eindeutig darstellbare Pfade oder riskante Typwechsel stoppen den Vorgang.

#### Archivauswahl

Nach Auswahl des Jobs werden die tatsächlich verfügbaren Archivnamen geladen. Optional können alle Repository-Archive und Legacy-Archive freigegeben werden.

#### Zielgerät

Unter **Zielgerät** lässt sich ein bereits eingerichtetes, aktiviertes Gerät mit bestätigtem SSH-Hostschlüssel auswählen. Archiv und Repository stammen aus dem ausgewählten Backup-Job. Auf dem Zielgerät müssen Borg und der SSH-Zugang für BBM eingerichtet sein. Das Gerät muss den Repository-SSH-Port erreichen. Für ein verwaltetes Repository richtet BBM den Repository-Zugang für den Lauf vorübergehend ein.

#### Pfadauswahl

Pfade können manuell eingetragen oder aus dem Archivbrowser übernommen werden.

#### Dry-Run

Ein Testlauf prüft die Auswahl und den Borg-Befehl, schreibt aber keine Dateien. Der Lauf wird tatsächlich gestartet und direkt im Live-Protokoll geöffnet.

#### Live-Fortschritt

Vor dem eigentlichen Restore ermittelt BBM die Anzahl und Gesamtgröße der ausgewählten Archivobjekte in einem gestreamten Metadatenlauf. Im Live-Protokoll werden anschließend Dateien/Objekte, verarbeitete und verbleibende Größe, Prozent, Restzeit und der aktuell bearbeitete Pfad angezeigt. Die Werte bleiben nach Laufende als Abschlussstatistik erhalten. Der vorgeschaltete Scan lädt keine vollständige Dateiliste in den Manager, verursacht bei großen Auswahlen aber einen zusätzlichen Archiv-Metadatenlauf.

Die **aktuelle Rate** schätzt die Schreibgeschwindigkeit des Borg-Prozesses auf dem Zielgerät über die letzten zehn Sekunden. Sie kann sich auch innerhalb einer großen Datei ändern. BBM liest den Schreibzähler nur bei sichtbarem Jobdialog über die bestehende SSH-Verbindung aus. Ohne frische Messwerte, beim Probelauf und nach Abschluss erscheint ein Strich. Die **durchschnittliche Rate** beruht während des Restores auf dem von Borg gemeldeten Fortschritt seit Beginn der Datenphase. Nach Abschluss bezieht sie sich auf die gesamte Laufzeit. Für die Restzeit verwendet BBM eine geglättete Rate.

#### Originalpfad

Am Originalpfad ist eine Pfadauswahl erforderlich. Du kannst vorhandene Dateien überspringen oder das Überschreiben ausdrücklich bestätigen.

#### Alternatives Ziel

Zwei Layouts stehen zur Verfügung:

- Auswahlwurzel entfernen: nur die ausgewählte Datei oder der ausgewählte Ordner landet direkt im Ziel.
- vollständige Archivpfade beibehalten: der gesamte Pfad aus dem Archiv wird unterhalb des Zielverzeichnisses angelegt.

### Manager-Backup und Cache-Backup

Der BorgBackup Manager verwendet zwei getrennte Sicherungstypen. Dadurch bleibt die eigentliche Managersicherung klein, während große Borg-Caches unabhängig davon gesichert und wiederhergestellt werden können.

**Manager-Backup** (`borgbackup-manager-backup-v...bbm`) enthält nach einer verpflichtenden Integritätsprüfung:

- Manager-Datenbank und Einstellungen
- separate Sicherheitsdatenbank mit Benutzern und Sitzungshashes
- Master-Key für Repository-Passphrasen und Keyfiles
- Controller- und Repository-SSH-Schlüssel
- Borg-Keyfiles
- TLS-Zertifikate
- relevante nicht geheime Werte des aktuellen Umgebungsabbilds

Controller-Schlüssel, Repository-SSH-Hostschlüssel, Borg-Keyfiles/Passphrasen, TLS-Material und Benachrichtigungsgeheimnisse liegen verschlüsselt in der gesicherten `security.db`; der ebenfalls gesicherte `master.key` ist der zwingende Entschlüsselungsanker. `authorized_keys` und Klartextdateien unter `/run/bbm-secrets` werden aus den Datenbanken neu erzeugt. Fehlt die Security-Datenbank, der Master-Key oder passt beides nicht zusammen, wird kein Manager-Backup als erfolgreich gespeichert. Repository-Nutzdaten, vorhandene Backup-Artefakte, Exporte, vollständige Lauf-/Debug-Protokolle und Borg-/Archiv-Caches sind nicht Bestandteil neuer Manager-Backups. Neue Manager-Backups werden immer als AES-256-GCM-verschlüsselte `.bbm`-Dateien mit einer mindestens zwölf Zeichen langen, nicht gespeicherten Passphrase erzeugt. Import und Wiederherstellung setzen die aktuelle Backup-Baseline v1.3.5 oder neuer voraus; ältere Formate werden abgelehnt.

**Cache-Backups** werden als mehrere unabhängige Artefakte erzeugt:

- `borgbackup-manager-cache-manager-v...bbm` beziehungsweise `.zip` enthält ausschließlich den managerseitigen Borg-Cache `/data/borg-cache` und Borgs Repository-Sicherheitsstatus `/data/borg-security`.
- `borgbackup-manager-cache-client-<Gerätename>-h<ID>-v...bbm` beziehungsweise `.zip` enthält ausschließlich die BBM-Client-Caches und den zugehörigen Borg-Sicherheitsstatus eines Geräts. Alle Repository-Zuordnungen dieses Geräts liegen gemeinsam in dessen Gerätearchiv.

Beim Erstellen kann der BBM-Cache unabhängig aktiviert werden. Für Geräte stehen **Alle Geräte** oder eine **Mehrfachauswahl einzelner Geräte** zur Verfügung. Nicht ausgewählte Geräte werden nicht kontaktiert und erzeugen keine Warnungen. Für jedes ausgewählte Gerät wird eine eigene Datei erstellt; ein nicht erreichbares Gerät erzeugt nur für dieses Gerätearchiv eine Warnung, während die übrigen Artefakte weiter erstellt werden. Enthält ein Gerät weder sicherbaren Cache noch Borg-Sicherheitsstatus, wird keine leere Geräte-Datei angelegt.

Die Gerätebezeichnung wird im Dateinamen und in den internen Archivpfaden verwendet. Eine stabile Geräte-ID bleibt zusätzlich enthalten, damit identische oder später geänderte Namen keine Kollision verursachen. Flüchtige `lock.exclusive`-/`lock.roster`-Artefakte und symbolische Links werden nicht gesichert. Cache-Backups sind nur zulässig, wenn keine Ausführung läuft oder wartet.

Die Verschlüsselung des Cache-Backups ist **standardmäßig aktiviert und empfohlen**, kann aber bewusst deaktiviert werden. Verschlüsselte Cache-Backups werden als `.bbm`, unverschlüsselte Cache-Backups als `.zip` gespeichert. Die Einstellung ist unabhängig vom Manager-Backup; dessen Verschlüsselung bleibt verpflichtend.

Für beide Backup-Typen zeigt die WebUI während der Erstellung eine Live-Statusanzeige mit Phase, Fortschrittsbalken und den letzten Statusschritten. Bei einem Geräte-Cache-Backup werden aktuelles Gerätearchiv, Repository und übertragene Datenmenge angezeigt; der Gesamtfortschritt umfasst alle zu erzeugenden Einzeldateien. Beim Manager-Cache werden verarbeitete Dateien und Bytes gemeldet; bei verschlüsselten Backups wird anschließend der Verschlüsselungsfortschritt angezeigt. Ein Seiten-Reload nimmt einen noch laufenden Backup-Task automatisch wieder auf.

Die Kompression ist je Backup wählbar: keine, Deflate 1 (schnell), Deflate 6 (Standard) oder Deflate 9 (maximal). Die Verschlüsselung arbeitet streamend und lädt auch große Cache-Dateien nicht vollständig in den Arbeitsspeicher.

Unter **System → Manager-Backup → Borg-Cache verwalten** werden Manager-Cache und Manager-Borg-Security sowie Client-Zustände ausschließlich auf Knopfdruck geprüft. Für Client-Prüfungen kann zwischen **allen Geräten** und einer **Mehrfachauswahl bestimmter Geräte** gewählt werden. Pro ausgewähltem Client untersucht BBM den privaten **BBM-Client-Cache** `$HOME/.cache/borgbackup-manager/`, den **Legacy-Borg-Cache** `$HOME/.cache/borg/` beziehungsweise `BORG_CACHE_DIR` und den Borg-Sicherheitsstatus unter `$HOME/.config/borg/security/` beziehungsweise `BORG_SECURITY_DIR`. Ein Legacy-Borg-Cache mit derselben Borg-Repository-ID wie ein aktuelles BBM-Repository gilt nur als zugeordnet und wird vom BBM nicht verwendet; er kann bewusst manuell gelöscht werden. Aktive BBM-Client-Caches können separat **zurückgesetzt** werden. Dabei bleiben Repository-Daten und Borg-Sicherheitsstatus erhalten, der nächste Backup-Lauf kann wegen des Cache-Neuaufbaus jedoch deutlich länger dauern. Ein Reset ist bei laufenden/wartenden Ausführungen oder während eines Manager-/Cache-Backups gesperrt. Security-Einträge zeigen zusätzlich `location` und `manifest-timestamp`; mehrere Security-Verzeichnisse für denselben gespeicherten Repository-Standort werden anhand vergleichbarer `manifest-timestamp`-Werte als neuerer beziehungsweise eindeutig älterer Stand gekennzeichnet. Verwaiste Einträge und eindeutig ältere Duplikate können vorausgewählt werden; unbekannte reguläre Borg-Caches und Security-Verzeichnisse sind manuell löschbar, werden aber nie automatisch ausgewählt. Restore-Rückfall-Sicherungen `repository-<ID>.pre-bbm-restore-<Zeit>` bleiben eine eigene Kategorie. Vor jeder destruktiven Bereinigung wird der betroffene Client-Zustand erneut geprüft. Managerseitig werden `/data/borg-cache` und `/data/borg-security` nach denselben konservativen Zuordnungs- und `manifest-timestamp`-Regeln geprüft und nur explizit ausgewählte Einträge entfernt.

Der kompakte Bereich **Backup hochladen** steht direkt unter **Manager-Backup erstellen**. Dort können Manager- und Cache-Backups im vom BBM erzeugten `.bbm`-/`.zip`-Format übernommen werden. BBM prüft Typ, Dateiname, Größenlimit und Struktur, lehnt bereits vergebene Dateinamen ab und speichert neue Backups mit Modus `0600`.

Ein **Manager-Backup** wird über **Manager-Backup wiederherstellen** vollständig eingespielt. Vorher erzeugt BBM ein separates verschlüsseltes Sicherheitsbackup. Cache-Backups können dort nicht ausgewählt beziehungsweise nicht als Managerzustand eingespielt werden. Unterstützt werden ausschließlich Manager-Backups mit Metadatenversion v1.3.5 oder neuer.

Unter **Cache-Backup wiederherstellen** kann der managerseitige Borg-Cache gezielt zurückgespielt werden; ein bestehender Manager-Cache wird zuvor als `pre-bbm-restore`-Sicherheitskopie erhalten. Gesicherte Client-Caches werden pro Gerätearchiv und Repository einzeln angeboten. Als Ziel kann das ursprüngliche Gerät oder ein anderes aktives Gerät gewählt werden, das demselben Repository zugeordnet ist. Ein vorhandener Zielcache auf dem Client wird vor dem Austausch als `repository-<ID>.pre-bbm-restore-<Zeit>` erhalten. Der mitgesicherte Borg-Sicherheitsstatus wird nur ergänzt, wenn für die echte Borg-Repository-ID noch kein Security-Ordner vorhanden ist; ein bestehender Sicherheitsstatus wird nicht durch einen möglicherweise älteren Backup-Stand überschrieben. Die aktuelle Geräte-/Repository-Zuordnung und ein aktiviertes Zielgerät sind Pflicht.

Für einen Serverwechsel wird zuerst das Manager-Backup mit `restore-backup.sh` eingespielt. Separate Cache-Backups werden danach über die WebUI gezielt wiederhergestellt. `restore-backup.sh` weist separate Cache-Backup-Dateien als Manager-Restore-Eingabe ausdrücklich zurück.

### Benachrichtigungszentrale

Unter **System → Benachrichtigungen** konfigurieren Administratoren eine zentrale Ereigniszustellung. Unterstützt werden:

- E-Mail über SMTP mit STARTTLS, direktem TLS/SSL oder bewusst unverschlüsseltem Transport für isolierte interne Netze
- generischer JSON-Webhook
- Discord-Webhook
- Telegram-Bot mit Chat-ID oder Kanalname

Die Ereignisauswahl umfasst fehlgeschlagene, mit Warnungen beendete und optional erfolgreiche Backups, abgebrochene Läufe, Repository-Aktionen, Zeitplanfehler sowie sonstige Manager-Ausführungen. Zusätzlich kann **Systemstatus: Störung und Entwarnung** aktiviert werden (bei bestehenden und neuen Einstellungen standardmäßig aktiv): Der unabhängige Health-Watchdog prüft Datenbank, Authentifizierungs-/Security-Store, Scheduler und Repository-SSH. Eine Meldung wird erst nach zwei gleichen fehlerhaften Prüfungen versendet und bei bestätigter Erholung genau einmal aufgelöst. Bei strukturierten Borg-Warnungen enthält die Nachricht zusätzlich die konkret betroffene Datei beziehungsweise den Pfad; bis zu zehn Einträge werden ausgegeben, weitere als Anzahl zusammengefasst. Erfolgsereignisse sind standardmäßig deaktiviert, damit Installationen mit vielen täglichen Backups nicht unnötig viele Meldungen erzeugen.

Bei fehlgeschlagenen Läufen steht die erkannte Ursache im E-Mail-Betreff. Die Mail nennt den nächsten Prüfschritt, die Laufnummer und die verfügbaren Zeitangaben. Je nach Befund kommen Rückgabecode, Fehler-ID oder Segment und Offset hinzu. Kann BBM die Ursache nicht bestimmen, verweist die Mail auf die Ausführung. BBM übernimmt keine freien Protokollzeilen in diese Fehlermails. Wenn du den gefilterten Diagnoseausschnitt abschaltest, entfallen Ursache, Prüfhinweis und Fehlerdetails.

SMTP-Passwort, Webhook-URL und Telegram-Bot-Token liegen ausschließlich verschlüsselt in der Sicherheitsdatenbank. Die nicht geheimen Einstellungen werden unter `/data/notifications.json` gespeichert und sind Bestandteil eines Manager-Backups. Leere Geheimnisfelder behalten den bereits gespeicherten Wert; separate Löschoptionen entfernen ihn ausdrücklich.

Jeder Kanal besitzt eine Testfunktion. Das Zustellungsprotokoll zeigt Versandzeit, Kanal, Ereignis, Titel sowie Erfolg oder konkrete Fehlermeldung. Ein fehlgeschlagener Benachrichtigungsversand verändert niemals den Status des Borg-Laufs und blockiert keine Repository- oder globale Warteschlange. Der Versand startet erst, nachdem der Laufstatus gespeichert und der Ausführungsplatz freigegeben wurde.

Der generische Webhook erhält ein JSON-Dokument mit `source`, `event`, `severity`, `title`, `message`, `run_id` und `timestamp`. Diagnoseausschnitte sind gefiltert, auf 4.000 Zeichen begrenzt und können vollständig deaktiviert werden.

### Zeitzone

Anwendungs- und Aktivitätszeitpunkte werden als UTC gespeichert und verbindlich in `Europe/Berlin` dargestellt. Borg 1.x liefert Archivzeitpunkte teilweise ohne Zeitzonenkennung; solche Werte interpretiert der Manager als lokale Zeit der konfigurierten Zeitzone, statt sie fälschlich als UTC nochmals umzurechnen. Cron-Ausdrücke werden ebenfalls in `Europe/Berlin` ausgeführt. Der Manager setzt `TZ=Europe/Berlin` auch für remote gestartete Borg-Befehle, damit Start- und Endzeiten im Borg-Protokoll mit der WebUI übereinstimmen.

### Aktionsbezogene Aktualisierung

Nach Speichern, Löschen, Prüfen oder Starten einer Borg-Aktion bestätigt die WebUI den Vorgang sofort am betätigten Button und in der Statusanzeige des Seitenkopfs. Sind Aufgaben aktiv, zeigt dieselbe Position vor dem Hell-/Dunkel-Schalter die aktuell laufende Aufgabe und gegebenenfalls die Zahl weiterer aktiver Läufe. Ein Klick öffnet ohne Zwischenmenü unmittelbar das Live-Log des aktuell laufenden Vorgangs. Gibt es noch keinen laufenden, aber bereits einen wartenden Lauf, öffnet der Klick den nächsten wartenden Vorgang. Hintergrundläufe werden anhand ihrer konkreten Lauf-ID bis zu einem Endstatus verfolgt. Erst danach lädt der Browser gezielt die betroffenen Daten neu, beispielsweise Jobs, Repositories, Laufprotokolle oder die aktuell geöffnete Archivliste. Diese Aktualisierung hängt nicht vom konfigurierten Hintergrundintervall ab und benötigt kein vollständiges Neuladen der Seite. GET-Abfragen verwenden zusätzlich `no-store`, damit nach einer Aktion keine veraltete Browserantwort angezeigt wird.

### Persönliche Darstellung und Sprache

Jeder Benutzer öffnet in der Seitenleiste unter seinem Benutzernamen den Eintrag **Profil**. Dieser führt auf eine eigene Profilseite mit Kontoübersicht, direkt bearbeitbaren Einstellungen für **Darstellung & Sprache**, einem eigenen Formular für **Passwort ändern** und dem geschützten Verwaltungsdialog für **Zwei-Faktor-Authentifizierung**. Unter **Darstellung & Sprache** lässt sich die Oberfläche unabhängig einstellen:

- Sprache: Deutsch oder Englisch
- Farbschema: Automatisch, Hell oder Dunkel

Beide Werte werden benutzerbezogen in der Sicherheitsdatenbank gespeichert. Eine Änderung wirkt ausschließlich auf das angemeldete Konto und verändert weder die Darstellung anderer Benutzer noch eine systemweite Vorgabe. Das integrierte Betriebshandbuch und die aktuellen Release Notes werden passend zur gewählten Sprache geladen.

### Systemeinstellungen

Administratoren können systemweit konfigurieren:

- Darstellungsdichte mit deutlich unterscheidbaren Modi „Komfortabel“ und „Kompakt“
- Anzahl letzter Läufe im Dashboard
- Anzahl Läufe in der Protokollliste
- zusätzliche Hintergrundaktualisierung; gestartete Aktionen werden unabhängig davon bis zum Abschluss verfolgt
- sichtbarer Aktionsstatus mit laufender, erfolgreicher oder fehlgeschlagener Bestätigung
- maximale Höhe der Archivübersicht und weiterer scrollbarer Listen
- Aufbewahrungsdauer der Laufprotokolle
- maximale Logdateigröße pro Lauf
- maximale Protokollmenge in der WebUI
- manuelle Bereinigung und Speicherübersicht
- automatische Größenberechnung nach manuellen Schreibvorgängen und genau einmal nach Abschluss eines vollständigen Zeitplans
- Compact nach geplanter Archivbereinigung
- zentrale Ausschlussvorlagen

### Release Notes

Release Notes werden passend zur persönlichen Spracheinstellung auf Deutsch oder Englisch geladen und innerhalb der WebUI mit automatischem Zeilenumbruch angezeigt. Lange Befehle, Pfade und Textzeilen bleiben innerhalb der verfügbaren Anzeigefläche.

## Installation

Es stehen zwei getrennte Installationswege zur Verfügung.

### Geführter lokaler Quellcode-Build

```bash
cd /opt
unzip /pfad/BorgBackup-Manager-1.5.9.zip
cd BorgBackup-Manager
chmod +x install.sh update.sh recovery.sh restore-backup.sh
bash install.sh
```

Das ZIP erzeugt direkt `/opt/BorgBackup-Manager` und keinen Ordner mit Versionssuffix. `install.sh` erstellt die Hostkonfiguration, baut das Image lokal und startet den Stack.

### Installation mit dem veröffentlichten GHCR-Image

Für eine Installation ohne Projektquellcode sind ausschließlich die beiden Dateien im Ordner `docker-compose/` erforderlich:

```text
docker-compose/
├── compose.yaml
├── .env.example
├── README.de.md
└── README.md
```

```bash
mkdir -p /opt/borgbackup-manager
cd /opt/borgbackup-manager
cp /pfad/BorgBackup-Manager/docker-compose/compose.yaml .
cp /pfad/BorgBackup-Manager/docker-compose/.env.example .env
chmod 600 .env
editor .env
docker compose pull
docker compose up -d
docker compose logs --tail=200 borg-manager
```

Bei einer echten Neuinstallation gibt der Container Benutzername und temporäres Passwort genau einmal im lokalen Startprotokoll aus. `BBM_SHOW_INITIAL_ADMIN_ON_START=1` ist im imagebasierten Beispiel voreingestellt. Die Zugangsdaten bleiben bis zum erzwungenen Passwortwechsel zusätzlich verschlüsselt abrufbar:

```bash
docker compose exec -T borg-manager python -m app.initial_admin
```

Die automatische Ausgabe kann mit `BBM_SHOW_INITIAL_ADMIN_ON_START=0` deaktiviert werden. Da das temporäre Passwort bei aktivierter Ausgabe im Docker-Protokoll steht, muss es unmittelbar nach der ersten Anmeldung geändert werden; Zugriff auf Docker und dessen Protokolle ist administrativ zu schützen.

Die vollständige Beschreibung aller Variablen befindet sich in [`docker-compose/README.de.md`](docker-compose/README.de.md); die englische Fassung liegt unter [`docker-compose/README.md`](docker-compose/README.md).

Archiv-Mounts sind Bestandteil der normalen Compose-Konfiguration und ohne zusätzliche Override-Datei aktiv. Der Docker-Host muss `/dev/fuse` bereitstellen. `compose.yaml` reicht das Gerät durch, ergänzt `SYS_ADMIN`, verwendet `rshared`-Mount-Propagation und erlaubt FUSE über AppArmor. Der Hostpfad aus `BBM_ARCHIVE_MOUNT_PATH` muss für `BBM_BORG_UID:BBM_BORG_GID` zugänglich sein.

```bash
sudo modprobe fuse
sudo mkdir -p /docker_data/borgbackup-manager/archive-mounts
sudo chown 1000:1000 /docker_data/borgbackup-manager/archive-mounts
sudo chmod 700 /docker_data/borgbackup-manager/archive-mounts

docker compose pull
docker compose up -d
```

`/data/exports` bleibt ausschließlich der temporäre TAR.GZ-Exportbereich; echte Mounts werden getrennt unter `/archive-mounts` geführt und über den Hostpfad sichtbar gemacht.

Das Compose-Profil verwendet `ghcr.io/the-ab/borgbackup-manager:${BBM_IMAGE_TAG}`. `BBM_IMAGE_TAG=latest` folgt dem jeweils veröffentlichten aktuellen Image; für reproduzierbare Installationen sollte stattdessen ein fester Tag `v1.5.9` gesetzt werden. Ein frisches, leeres und durch Docker als `root` angelegtes Repository-Verzeichnis wird beim ersten Containerstart sicher für `BBM_BORG_UID:BBM_BORG_GID` initialisiert. Nicht leere Repository-Verzeichnisse werden niemals automatisch rekursiv umgebogen; dort müssen Eigentümer, Gruppenrechte oder ACLs auf dem Host passend gesetzt sein.

### `.env` und Skriptverhalten

`.env.example` enthält alle regulär unterstützten Hostvariablen mit produktionsnahen Standardwerten. `install.sh` erzeugt eine vollständige `.env`, erhält bei erneuter Ausführung zusätzliche bestehende Schlüssel und validiert Ports, Pfade, Boolean-Werte, Zeitlimits, Cookie-Namen, Darstellung und Logrotation. Daten- und Repository-Pfad dürfen nicht identisch sein.

Der Updater verifiziert vor jedem Einlesen des Release-ZIPs die veröffentlichte SHA-256-Prüfsumme und validiert anschließend neben den Laufzeitdateien auch `.env.example`, README, Installationsanleitung und Release Notes. Fehlende neue `.env`-Werte werden mit ihren Erläuterungen ergänzt. Wird der Vorgang nach dem kontrollierten Container-Stopp abgebrochen oder scheitert die Managersicherung, startet `update.sh` den zuvor gestoppten Container automatisch wieder und entfernt eine unvollständige `.partial`-Datei. `--one-file-system` verhindert zusätzlich, dass unerwartete Unter-Mounts in die Managersicherung gelangen.

Standardwerte:

```text
WebUI:          https://SERVER:8443
Repository-SSH: SERVER:2222
Daten:          /docker_data/borgbackup-manager/data
Repositories:   /docker_data/borgbackup-manager/repositories
Lokaler Build:  borgbackup-manager:latest
GHCR:           ghcr.io/the-ab/borgbackup-manager:latest oder :v1.5.9
Container:      borgbackup-manager
```

## Update

BorgBackup Manager v1.5.9 behält v1.3.5 als einmalige Kompatibilitätsgrenze bei. Jede regulär gestartete v1.3.5-Installation kann direkt aktualisiert werden. Harmlose zusätzliche Tabellen oder Spalten aus früheren Updates, einschließlich der alten Tabelle `archive_mounts`, werden automatisch normalisiert; ein manueller SQLite-Eingriff ist nicht erforderlich. Sehr alte Installationen können weiterhin nicht direkt aktualisiert werden, weil historische Datenbank-, API-, Updater- und Dateiformat-Migrationen nicht mehr enthalten sind.

Vor dem Update von v1.3.5 ein frisches verschlüsseltes Manager-Backup erstellen und prüfen. Für eine regulär gestartete v1.3.5-Installation ist keine zusätzliche Datenbankbereinigung und keine manuelle Entfernung alter Tabellen erforderlich. v1.5.9 übernimmt den vollständigen aktuellen Datenbestand automatisch in das exakte neue Schema und entfernt ungenutzte Zusatzobjekte erst nach erfolgreichem Inhaltsvergleich.

## Sicherheitshinweise

- `/data/security/security.db` und `/data/security/master.key` nur gemeinsam sichern und wiederherstellen.
- Private SSH-Schlüssel, TLS-Privatschlüssel, Repository-Passphrasen und Borg-Keyfiles liegen verschlüsselt in `security.db`; Klartextdateien entstehen nur temporär unter `/run/bbm-secrets` oder `/tmp/bbm-borg.*`.
- Port 2222 per Firewall auf bekannte Clients begrenzen.
- Mehrere Clients in einem Repository müssen gegenseitig vertrauenswürdig sein.
- Borg Repair und automatisches Break-lock werden absichtlich nicht angeboten.
- Datenbanken und aktive Anwendungen benötigen anwendungskonsistente Dumps oder Snapshots.
- Vor Restore, Archivbereinigung, Compact und Archivlöschung aktuelle Sicherungen prüfen.

## Vorhandenes verwaltetes Repository gezielt auswählen

Neben **Automatisch suchen** steht auf der Repository-Seite **Ordner auswählen** zur Verfügung. Der Browser ist strikt auf `/repositories` begrenzt, folgt keinen symbolischen Links und kennzeichnet auch verschachtelte Unterordner mit Borg-`config` als auswählbar. Befindet man sich bereits im Repository-Ordner, erscheint **Dieses Repository auswählen**. Die Auswahl füllt das vorhandene Importformular; vor der Registrierung wird das Repository geprüft und niemals initialisiert oder überschrieben.

## Diagnose

```bash
cd /opt/BorgBackup-Manager
docker compose ps
docker compose logs --tail=200 borg-manager
curl -k https://127.0.0.1:8443/api/ready
```

Die Web-API läuft als Benutzer `borg`. Managerseitige Borg-Aktionen werden deshalb direkt unter diesem Benutzer ausgeführt; `runuser` wird nur in Root-Kontexten verwendet. Die Root-exklusive Prüfung `sshd -t` wird beim Containerstart ausgeführt und in der WebUI-Diagnose über eine geschützte Laufzeitmarkierung angezeigt.

Repository-Dienst:

`/data/logs/debug.log` ist ausschließlich für echte Störfälle vorgesehen: unerwartete Tracebacks, unbehandelte Anwendungs- und Hintergrundfehler, kritische Framework-/Systemfehler sowie managerseitige HTTP-5xx-Antworten wie 500, 502, 503 oder 504. Normale Backup-Ausgaben, Quellenstatistik-Scans, erwartbare Borg-Warnungen und lediglich lange Antworten werden dort nicht gespeichert. Bei geschützten technischen Fehlern zeigt die WebUI eine kurze `BBM-...`-Fehler-ID. Der kurze Hinweis nach einem fehlgeschlagenen oder abgebrochenen Lauf verschwindet nach sechs Sekunden automatisch; andere handlungsrelevante rote Fehlermeldungen bleiben bis zum Schließen sichtbar.

```bash
docker compose exec -T borg-manager pgrep -a sshd
docker compose exec -T borg-manager tail -n 200 /data/logs/sshd.log
docker compose exec -T borg-manager tail -n 200 /data/logs/borg-serve.log
docker compose exec -T borg-manager tail -n 200 /data/logs/debug.log
```

## Entwicklung und Prüfung

```bash
python -m compileall app
node --check app/static/app.js
bash -n install.sh update.sh recovery.sh restore-backup.sh
sh -n docker/entrypoint.sh docker/borg-serve.sh
python scripts/project-audit.py
PYTHONPATH=. pytest -q
```


### Checkpoint-Archive

Die Archivübersicht zeigt erkannte Checkpoint-Archive automatisch und kennzeichnet sie eindeutig als unvollständig. Checkpoints entstehen bei unterbrochenen Sicherungen und können nur einen Teil der vorgesehenen Dateien enthalten; Restore oder Löschen sollte daher bewusst erfolgen. Im Restore-Dialog bleibt eine separate Freigabe erhalten.

## Lokales Recovery-Skript

Alle bisherigen Befehle zur Kontowiederherstellung sind über ein gemeinsames Skript erreichbar:

```bash
cd /opt/BorgBackup-Manager
./recovery.sh
```

Das interaktive Menü bietet:

1. Kontozustand anzeigen
2. einmalige Erstanmeldedaten anzeigen
3. Benutzerkonto entsperren
4. Benutzerpasswort zurücksetzen
5. Benutzerpasswort zurücksetzen und Administratorrolle setzen
6. JSON-Status für Diagnose ausgeben

Direkte Aufrufe sind ebenfalls möglich:

```bash
./recovery.sh status
./recovery.sh status-json
./recovery.sh initial-admin
./recovery.sh unlock BENUTZER
./recovery.sh reset BENUTZER
./recovery.sh reset-admin BENUTZER
```

Passwortresets widerrufen bestehende Sitzungen und erzeugen ein temporäres Passwort. Das Skript arbeitet ausschließlich lokal über `docker compose exec` und stellt keinen zusätzlichen Recovery-Endpunkt über das Netzwerk bereit.

## Repository- und Archivstatistiken

Die Repository-Übersicht zeigt nach **Größe berechnen**:

| Wert | Bedeutung |
|---|---|
| Original | Summe der ursprünglichen Daten aller Archive gemäß Borg-Statistik |
| Dedupliziert | repositoryweit vorhandene eindeutige, komprimierte Chunks |
| Komprimiert | Summe der komprimierten Daten vor repositoryweiter Deduplizierung |
| Dateisystem | nur bei verwalteten Repositories: tatsächliche Größe der Repository-Dateien im eingebundenen Verzeichnis |

Bei externen Repositories kann der Manager keine serverseitige Dateisystembelegung wie mit `du` ermitteln. Dort werden deshalb die drei von Borg gelieferten Werte angezeigt. Die Werte stehen zeilenweise mit Bezeichnung links und Größe rechts. Bei verwalteten Repositories wird darunter zusätzlich die lokale Dateisystembelegung angezeigt.

Die Archivübersicht speichert die einmal aus Borg geladenen Detailangaben persistent und zeigt sie anschließend ohne erneuten repositoryweiten Scan:

- Start- und Endzeit
- Dauer
- Anzahl der Dateien
- Originalgröße
- komprimierte Größe
- deduplizierte Größe dieses Archivs
- Hostname, Benutzer, Kommentar und Archiv-ID

Die deduplizierte Größe eines einzelnen Archivs bezeichnet nur die Chunks, die ausschließlich dieses Archiv benötigt. Sie darf deshalb nicht zur repositoryweiten deduplizierten Größe aufsummiert werden.

Der Cache enthält keine Repository-Nutzdaten, sondern ausschließlich die JSON-Metadaten der Archivübersicht. Er ist regenerierbar, wird nicht in Update-Backups aufgenommen und kann bei externen Borg-Änderungen über **Neu aus Repository einlesen** ersetzt werden. Archivdetails werden direkt aus der gespeicherten Liste angezeigt, sofern Borg dort bereits vollständige Statistiken geliefert hat.

## Lizenz, Sicherheit und Beiträge

Der selbst entwickelte Quellcode steht unter der [Apache License 2.0](LICENSE). Wichtige Lizenzen von Drittkomponenten und der Unabhängigkeitshinweis sind in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) zusammengefasst.

Sicherheitsmeldungen müssen nach [SECURITY.md](SECURITY.md) erfolgen und dürfen nicht als öffentliche Issues veröffentlicht werden. Anforderungen für Beiträge stehen in [CONTRIBUTING.md](CONTRIBUTING.md). Das Repository wird bewusst manuell gepflegt und veröffentlicht; automatische Abhängigkeits-Pull-Requests sowie gehostete CI- und Container-Build-Workflows sind nicht Bestandteil des Projekts.

Nur die aktuelle Version erhält Sicherheitskorrekturen. Frühere Releases werden nicht als unterstützte Produktversionen gepflegt.

### Updateprüfung

Die WebUI kann das neueste Release von `https://github.com/the-ab/BorgBackup-Manager` prüfen. Standardmäßig erfolgt die Prüfung alle 24 Stunden. Unter **System → Einstellungen → Updateprüfung** kann sie deaktiviert oder auf 1 bis 720 Stunden eingestellt werden. Optional können `BBM_UPDATE_CHECK_ENABLED=0|1` und `BBM_UPDATE_CHECK_INTERVAL_HOURS=24` als Umgebungsstandard verwendet werden. Die Prüfung lädt ausschließlich Release-Metadaten; Updates werden nicht automatisch installiert.

