"""Permissions for the test Mac: what a person would allow by clicking OK.

ONLY for GitHub's throwaway Macs (born for one job, then deleted). It writes to the
privacy database (TCC), so the test doesn't hang in front of a question.
"""
import ctypes
import os
import sqlite3
import subprocess
import sys
import time

if not os.environ.get("GITHUB_ACTIONS"):
    sys.exit("only on GitHub's throwaway Macs")

libc = ctypes.CDLL(None)


def path_of(pid):
    buf = ctypes.create_string_buffer(4096)
    n = libc.proc_pidpath(pid, buf, 4096)
    return buf.value.decode(errors="replace") if n > 0 else ""


def parent(pid):
    try:
        return int(subprocess.check_output(["ps", "-o", "ppid=", "-p", str(pid)]).strip() or 0)
    except (subprocess.CalledProcessError, ValueError):
        return 0


clients = ["/usr/bin/osascript", "/bin/bash", "/bin/sh", "/bin/zsh", "/usr/libexec/sshd-keygen-wrapper", "/usr/libexec/sshd-session"]
clients += sys.argv[2:]
pid = os.getpid()
while pid > 1:
    if path_of(pid):
        clients.append(path_of(pid))
    pid = parent(pid)
try:
    responsible = libc.responsibility_get_pid_responsible_for_pid
    responsible.restype = ctypes.c_int
    clients.append(path_of(responsible(os.getpid())))
except AttributeError:
    pass
clients = [c for c in dict.fromkeys(clients) if c]
bundles = ["com.apple.ScriptEditor2", "com.apple.Terminal", "com.apple.reminders", "com.apple.iCal"]
targets = ["com.apple.reminders", "com.apple.systemevents", "com.apple.ScriptEditor2", "com.apple.iCal", "com.apple.finder"]

con = sqlite3.connect(sys.argv[1])
columns = con.execute("PRAGMA table_info(access)").fetchall()
known = {"auth_value": 2, "auth_reason": 4, "auth_version": 1, "flags": 0, "last_modified": int(time.time()), "boot_uuid": "UNUSED", "last_reminded": 0}


def grant(service, who, kind_of, target=None):
    row = {}
    for _c, name, kind, required, default, _p in columns:
        if name == "service":
            row[name] = service
        elif name == "client":
            row[name] = who
        elif name == "client_type":
            row[name] = kind_of
        elif name == "indirect_object_identifier":
            row[name] = target or "UNUSED"
        elif name == "indirect_object_identifier_type":
            row[name] = 0
        elif name in known:
            row[name] = known[name]
        elif required and default is None:
            row[name] = 0 if "INT" in (kind or "").upper() else "UNUSED"
    con.execute(f"INSERT OR REPLACE INTO access ({','.join(row)}) VALUES ({','.join('?' * len(row))})", list(row.values()))


everyone = [(c, 1) for c in clients] + [(p, 0) for p in bundles]
for who, kind_of in everyone:
    for service in ("kTCCServiceReminders", "kTCCServiceCalendar", "kTCCServiceAccessibility", "kTCCServiceScreenCapture", "kTCCServiceSystemPolicyAllFiles"):
        grant(service, who, kind_of)
    for b in targets:
        grant("kTCCServiceAppleEvents", who, kind_of, b)
con.commit()
print("allowed:", *[c for c, _ in everyone], sep="\n  ")
