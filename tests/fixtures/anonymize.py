#!/usr/bin/env python3
"""Anonymize captured fixtures in place: tests/fixtures/anonymize.py FILE...

Replaces what identifies a session, a message, a request or a person, the same
value always by the same stand-in within a file (a transcript keeps its links):

  UUIDs                       00000000-0000-4000-8000-000000000001, ...
  toolu_/msg_/req_... ids     toolu-1, msg-1, req-1, ...
  "signature" values          sig-1, ...
  home directories (macOS, Linux)   /home/user
  e-mail addresses            user@example.com
  names in .git/info/scan-names (a regex per line, # for a comment)   client

Running it twice changes nothing. Read the diff afterwards: free text can hold
other names.
"""
import re
import subprocess
import sys
from pathlib import Path

UUID = re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b")
PREFIXED_ID = re.compile(r"\b(toolu|srvtoolu|msg|msgrv|req|resp|call)_[A-Za-z0-9]{10,}")
SIGNATURE = re.compile(r'("signature"\s*:\s*")([^"]+)(")')
USER_PATH = re.compile(r"/(?:Users|home)/(?!user\b)[^/\s\"'\\]+")
EMAIL = re.compile(r"\b[\w.+-]+@(?!example\.com\b)[\w-]+(?:\.[\w-]+)+")
ANONYMOUS_UUID = re.compile(r"00000000-0000-4000-8000-(\d{12})")
ANONYMOUS_NUMBERED = re.compile(r'(?:sig|toolu|srvtoolu|msg|msgrv|req|resp|call)-(\d+)')


def scan_names():
    git_dir = subprocess.run(["git", "rev-parse", "--git-common-dir"], capture_output=True, text=True).stdout.strip()
    names_file = Path(git_dir) / "info" / "scan-names"
    if not names_file.is_file():
        return None
    lines = (line.strip() for line in names_file.read_text(encoding="utf-8").splitlines())
    names = [line for line in lines if line and not line.startswith("#")]
    return re.compile("|".join(names), re.IGNORECASE) if names else None


def anonymize(text, client_names):
    seen = {}
    counters = {}

    def stand_in(kind, original):
        key = (kind, original)
        if key not in seen:
            counters[kind] = counters.get(kind, 0) + 1
            seen[key] = counters[kind]
        return seen[key]

    for match in ANONYMOUS_UUID.finditer(text):
        counters["uuid"] = max(counters.get("uuid", 0), int(match.group(1)))
    for match in ANONYMOUS_NUMBERED.finditer(text):
        kind = match.group(0).rsplit("-", 1)[0]
        counters[kind] = max(counters.get(kind, 0), int(match.group(1)))

    def uuid_stand_in(match):
        if match.group(0).startswith("00000000-0000-4000-8000-"):
            return match.group(0)
        return "00000000-0000-4000-8000-%012d" % stand_in("uuid", match.group(0))

    def prefixed_stand_in(match):
        return "%s-%d" % (match.group(1), stand_in(match.group(1), match.group(0)))

    def signature_stand_in(match):
        if re.fullmatch(r"sig-\d+", match.group(2)):
            return match.group(0)
        return "%ssig-%d%s" % (match.group(1), stand_in("sig", match.group(2)), match.group(3))

    text = UUID.sub(uuid_stand_in, text)
    text = PREFIXED_ID.sub(prefixed_stand_in, text)
    text = SIGNATURE.sub(signature_stand_in, text)
    text = USER_PATH.sub("/home/user", text)
    text = EMAIL.sub("user@example.com", text)
    if client_names:
        text = client_names.sub("client", text)
    return text


def main(paths):
    if not paths:
        sys.exit(__doc__)
    client_names = scan_names()
    if client_names is None:
        print("Client names not anonymized: no .git/info/scan-names", file=sys.stderr)
    for path in map(Path, paths):
        original = path.read_text(encoding="utf-8")
        anonymized = anonymize(original, client_names)
        if anonymized != original:
            path.write_text(anonymized, encoding="utf-8")
            print("anonymized", path)


if __name__ == "__main__":
    main(sys.argv[1:])
