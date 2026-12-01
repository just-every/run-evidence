#!/usr/bin/env python3
"""Run a foreground command under a child reaper in a Linux container."""

import ctypes
import os
import signal
import subprocess
import sys


def main():
    if sys.platform != 'linux' or len(sys.argv) < 2:
        sys.exit('Usage on Linux: python3 scripts/with-child-reaper.py COMMAND [ARGS...]')

    libc = ctypes.CDLL(None, use_errno=True)
    set_child_subreaper = 36  # Linux PR_SET_CHILD_SUBREAPER
    if libc.prctl(set_child_subreaper, 1, 0, 0, 0) != 0:
        raise OSError(ctypes.get_errno(), 'Could not become a child subreaper')

    child = subprocess.Popen(sys.argv[1:], start_new_session=True)
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda received, _frame: child.send_signal(received))

    while True:
        pid, status = os.wait()
        if pid == child.pid:
            code = os.waitstatus_to_exitcode(status)
            return code if code >= 0 else 128 - code


if __name__ == '__main__':
    sys.exit(main())
