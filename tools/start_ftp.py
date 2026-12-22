#!/usr/bin/env python3
"""Start ordinary ftpsrv through ElNino's ELF loader. By OGScriptKid."""

import argparse
import ftplib
import hashlib
import ipaddress
from pathlib import Path
import socket
import sys
import time


# ps5-payload-dev/ftpsrv v0.23, ftpsrv-ps5.elf (not the install variant).
PAYLOAD_SIZE = 192728
PAYLOAD_SHA256 = "93a20d6279e41af4a3d7c5d19edfa7954711a30e6dee921f7a33f3e447ef2ab9"
LOADER_PORT = 9021
FTP_PORT = 2121


def ftp_greeting(host, timeout):
    """Return the FTP greeting after an anonymous login succeeds."""
    with ftplib.FTP() as ftp:
        ftp.connect(host, FTP_PORT, timeout=timeout)
        ftp.login("anonymous", "anonymous@local")
        return ftp.getwelcome()


def wait_for_loader(host, seconds):
    deadline = time.monotonic() + seconds
    while True:
        try:
            return socket.create_connection((host, LOADER_PORT), timeout=3)
        except OSError:
            if time.monotonic() >= deadline:
                raise TimeoutError(f"ELF loader did not open TCP {LOADER_PORT} within {seconds}s")
            time.sleep(1)


def wait_for_ftp(host, seconds):
    deadline = time.monotonic() + seconds
    while True:
        try:
            return ftp_greeting(host, 3)
        except (OSError, EOFError, ftplib.Error):
            if time.monotonic() >= deadline:
                raise TimeoutError(f"FTP did not answer on TCP {FTP_PORT} within {seconds}s")
            time.sleep(1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ps5-ip", required=True, type=ipaddress.IPv4Address)
    parser.add_argument("--payload", required=True, type=Path, help="ftpsrv v0.23 ftpsrv-ps5.elf")
    args = parser.parse_args()
    host = str(args.ps5_ip)

    payload = args.payload.read_bytes()
    digest = hashlib.sha256(payload).hexdigest()
    if len(payload) != PAYLOAD_SIZE or digest != PAYLOAD_SHA256 or payload[:4] != b"\x7fELF":
        parser.error("payload is not the pinned ordinary ftpsrv v0.23 ftpsrv-ps5.elf")

    # Do not send another payload if an FTP server is already listening.
    try:
        greeting = ftp_greeting(host, 2)
    except (OSError, EOFError, ftplib.Error):
        pass
    else:
        print(f"FTP is already listening at {host}:{FTP_PORT}: {greeting}")
        return 0

    print(f"Waiting for ElNino's ELF loader at {host}:{LOADER_PORT}...", flush=True)
    with wait_for_loader(host, 90) as loader:
        loader.settimeout(5)
        loader.sendall(payload)
        loader.shutdown(socket.SHUT_WR)
        try:
            loader.recv(4096)
        except socket.timeout:
            pass

    print(f"Sent {len(payload)} verified bytes; checking FTP...", flush=True)
    greeting = wait_for_ftp(host, 30)
    print(f"FTP ready at {host}:{FTP_PORT}: {greeting}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, TimeoutError) as exc:
        print(f"FTP start failed: {exc}", file=sys.stderr)
        sys.exit(1)
