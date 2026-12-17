"""Self-contained Python for a client's restore into a populated directory."""

# Use the existing supervised SSH session. No BBM package or Borg Python
# bindings are required on the device. Only progress and diagnostics cross SSH.
RESTORE_PLAN = r'''
import os
import stat
import subprocess
import sys
import tempfile
from functools import lru_cache

target, strip, policy, dry, archive = sys.argv[1:6]
target = os.path.normpath(target)
strip = int(strip)
dry = dry == "1"

def report(message):
    print(message, file=sys.stderr, flush=True)

def info(path):
    try:
        return os.lstat(path)
    except FileNotFoundError:
        return None

@lru_cache(maxsize=4096)
def check_parent(path):
    parent = os.path.dirname(path)
    if parent != path:
        check_parent(parent)
    entry = info(path)
    if entry and not stat.S_ISDIR(entry.st_mode):
        raise ValueError("Unsicherer Zielpfad (Link oder keine Verzeichnisstruktur): " + repr(path))

def fields(stream):
    # bpath preserves the actual filename. Do not silently substitute invalid
    # UTF-8 bytes when deciding which paths may be overwritten.
    tail = b""
    while True:
        block = stream.read(65536)
        if not block:
            break
        parts = (tail + block).split(b"\0")
        tail = parts.pop()
        yield from parts
    if tail:
        raise ValueError("Unvollständige Archivmetadaten")

def plan(patterns):
    check_parent(target)
    count = size = skipped = different = 0
    examples = []
    args = ["borg", "--lock-wait", "600", "list", "--format", "{bpath}{NUL}{type}{NUL}{size}{NUL}",
            archive, *sys.argv[6:]]
    with subprocess.Popen(args, stdout=subprocess.PIPE) as proc:
        try:
            data = fields(proc.stdout)
            for raw in data:
                path = raw.decode("utf-8")
                kind = next(data, None)
                length = int(next(data, b""))
                parts = path.split("/")
                if path == "." or len(parts) <= strip:
                    continue
                if (any(part in ("", ".", "..") for part in parts) or path.rstrip() != path
                        or "\r" in path or "\n" in path):
                    raise ValueError("Archivpfad nicht sicher als exaktes Muster darstellbar: " + repr(path))
                dest = os.path.join(target, *parts[strip:])
                check_parent(os.path.dirname(dest))
                entry = info(dest)
                if entry:
                    # Preserve existing directory permissions and timestamps as
                    # far as possible. Children are planned independently.
                    if kind == b"d" and stat.S_ISDIR(entry.st_mode):
                        continue
                    regular = kind == b"-" and stat.S_ISREG(entry.st_mode)
                    if policy == "skip":
                        skipped += 1
                        if regular and entry.st_size != length:
                            different += 1
                            if different <= 10:
                                examples.append(repr(dest))
                        continue
                    if not regular:
                        raise ValueError("Kein Überschreiben von Links oder abweichenden Dateitypen: " + repr(dest))
                patterns.write(b"+ pf:" + raw + b"\n")
                count += 1
                size += length
        except BaseException:
            proc.terminate()
            raise
    if proc.returncode != 0:
        raise ValueError("Archivliste unvollständig (RC %s)" % proc.returncode)
    patterns.write(b"- re:.*\n")
    patterns.seek(0)
    summary = "ÜBERSPRUNGEN: %d vorhandene Einträge, davon %d mit abweichender Dateigröße." % (skipped, different)
    report(summary)
    report("\x1eBBMRESTORE\tBASELINE\t%d\t%d" % (count, size))
    return count, summary, examples

def run():
    report("ZIEL: " + target)
    report("VORHANDENE DATEIEN: " + ("überspringen" if policy == "skip" else "überschreiben"))
    report("\x1eBBMRESTORE\tPREPARING")
    with tempfile.TemporaryFile() as patterns:
        count, summary, examples = plan(patterns)
        code = 0
        if count:
            if not dry:
                os.makedirs(target, exist_ok=True)
                if os.path.realpath(target) != target:
                    raise ValueError("Restore-Ziel enthält einen symbolischen Link")
            fd = patterns.fileno()
            args = ["borg", "--lock-wait", "600", "--log-json", "extract", "--progress", "--list",
                    "--patterns-from", "/dev/fd/%d" % fd]
            if strip:
                args.extend(["--strip-components", str(strip)])
            if dry:
                args.append("--dry-run")
            report("\x1eBBMRESTORE\tRESTORING")
            code = subprocess.call([*args, archive], cwd="/" if dry else target, pass_fds=(fd,))
        else:
            report("Keine neuen Einträge wiederherzustellen.")
        if examples:
            report(summary)
            for name in examples:
                report("WARNUNG: Abweichende Dateigröße, übersprungen: " + name)
            if code == 0:
                code = 1
        report("\x1eBBMRESTORE\tFINISHED\t%d" % code)
        return code

try:
    sys.exit(run())
except Exception as error:
    report("FEHLER: " + str(error))
    sys.exit(2)
'''.strip()
