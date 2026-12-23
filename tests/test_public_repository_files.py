from pathlib import Path

ROOT = Path(__file__).parents[1]


def test_public_repository_governance_files_exist():
    required = [
        "LICENSE", "NOTICE", "SECURITY.md", "CONTRIBUTING.md",
        "THIRD-PARTY-NOTICES.md", "RELEASE_CHECKLIST.md",
        "RELEASE_CHECKLIST.de.md", "scripts/release-check.sh",
    ]
    for relative in required:
        path = ROOT / relative
        assert path.is_file(), relative
        assert path.stat().st_size > 0, relative


def test_hosted_github_automation_is_not_shipped():
    assert not (ROOT / ".github/dependabot.yml").exists()
    assert not (ROOT / ".github/workflows/ci.yml").exists()


def test_readmes_disclose_independence_ai_assistance_and_license():
    english = (ROOT / "README.md").read_text(encoding="utf-8")
    german = (ROOT / "README.de.md").read_text(encoding="utf-8")
    assert "independent third-party" in english
    assert "not affiliated" in english
    assert "OpenAI ChatGPT" in english
    assert "Apache License 2.0" in english
    assert "unabhängiges Community-Projekt" in german
    assert "OpenAI ChatGPT" in german
    assert "Apache License 2.0" in german


def test_ignore_files_cover_local_runtime_and_release_artifacts():
    gitignore = (ROOT / ".gitignore").read_text(encoding="utf-8")
    dockerignore = (ROOT / ".dockerignore").read_text(encoding="utf-8")
    for pattern in [
        ".env", "install-config.env", "docker-compose.override.yml",
        "data/", "backup/", "backups/", "*.db", "*.sqlite3",
        "*.log", "updates/",
    ]:
        assert pattern in gitignore
    for pattern in [
        ".env", "install-config.env", "data", "backups", "*.db",
        "*.sqlite3", "*.log", "updates",
    ]:
        assert pattern in dockerignore


def test_synthetic_private_key_markers_are_not_contiguous_in_source():
    scanned = [
        ROOT / "app/static/index.html",
        ROOT / "app/schemas.py",
        ROOT / "tests/test_runner.py",
    ]
    marker = "BEGIN OPENSSH " + "PRIVATE KEY"
    for path in scanned:
        assert marker not in path.read_text(encoding="utf-8"), path


def test_updater_preserves_current_public_repository_files_without_transition_cleanup():
    update = (ROOT / "update.sh").read_text(encoding="utf-8")
    for name in [
        "LICENSE", "NOTICE", "SECURITY.md", "CONTRIBUTING.md",
        "THIRD-PARTY-NOTICES.md", "RELEASE_CHECKLIST.md",
        "RELEASE_CHECKLIST.de.md", "pytest.ini", "scripts", "app",
    ]:
        assert name in update
    assert 'legacy_github = target / ".github"' not in update
    assert '".github",' not in update


def test_release_metadata_is_inside_updater_managed_app_directory():
    assert (ROOT / "app/release.py").is_file()
    assert not (ROOT / "RELEASE_DATE").exists()


def test_container_image_includes_license_and_notice_files():
    dockerfile = (ROOT / "Dockerfile").read_text(encoding="utf-8")
    assert "COPY LICENSE NOTICE SECURITY.md CONTRIBUTING.md THIRD-PARTY-NOTICES.md ./" in dockerfile


def test_runtime_directories_are_not_shipped_in_project_release():
    assert not (ROOT / "data").exists()
    assert not (ROOT / "repositories").exists()
    release_check = (ROOT / "scripts/release-check.sh").read_text(encoding="utf-8")
    audit = (ROOT / "scripts/project-audit.py").read_text(encoding="utf-8")
    assert "Runtime directory must not be released" in release_check
    assert "Runtime directory must not be included" in audit


def test_warranty_notice_is_available_on_sign_in_and_in_both_manuals():
    import json
    import re

    static = ROOT / "app/static"
    html = (static / "index.html").read_text(encoding="utf-8")
    translations = (static / "i18n.js").read_text(encoding="utf-8")
    login = html.split('<form class="login-card"', 1)[1].split('</form>', 1)[0]
    notice = login.split('<details class="login-notice">', 1)[1].split('</details>', 1)[0]
    assert "<summary>Gewährleistung und Haftung</summary>" in notice
    assert "<input" not in notice
    for label in re.findall(r"<(?:summary|p)>([^<]+)</", notice):
        assert json.dumps(label, ensure_ascii=False) + ": " in translations
    for lang, ext, title, exception, advice in [
        ("de", ".de.md", "Gewährleistung und Haftung", "Zwingendes Recht", "unabhängige Sicherungskopien"),
        ("en", ".md", "Warranty and liability", "Mandatory law", "independent copies"),
    ]:
        readme = (ROOT / ("README" + ext)).read_text(encoding="utf-8")
        manual = (static / f"help.{lang}.html").read_text(encoding="utf-8")
        assert 'href="#help?section=help-license"' in manual
        assert manual.count('id="help-license"') == 1
        for phrase in (title, exception, advice, "Apache License 2.0"):
            assert phrase in readme and phrase in manual
            assert phrase in (notice if lang == "de" else translations)
        assert "assumes responsibility for" not in readme
        assert "übernimmt die Verantwortung für" not in readme


def test_upload_hint_translation_matches_the_visible_text():
    import json

    static = ROOT / "app/static"
    html = (static / "index.html").read_text(encoding="utf-8")
    translations = (static / "i18n.js").read_text(encoding="utf-8")
    hint = next(line for line in html.splitlines() if "lehnt er den Upload ab" in line)
    key = hint.split(">", 1)[1].split("<", 1)[0]
    entry = next(line for line in translations.splitlines() if json.dumps(key, ensure_ascii=False) in line)
    assert "rejects the upload if the filename is already in use" in entry
