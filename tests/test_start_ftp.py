"""Local transport check for the FTP handoff. By OGScriptKid."""

import hashlib
import io
from pathlib import Path
import socket
import sys
import tempfile
import threading
import unittest
from unittest import mock

from tools import start_ftp


class StartFtpTest(unittest.TestCase):
    def test_sends_verified_elf_then_waits_for_ftp_greeting(self):
        payload = b"\x7fELF" + b"test payload"
        received = bytearray()
        errors = []

        with socket.socket() as loader, socket.socket() as ftp_server:
            loader.bind(("127.0.0.1", 0))
            loader.listen(1)
            loader.settimeout(5)
            ftp_server.bind(("127.0.0.1", 0))
            ftp_server.settimeout(5)

            def serve():
                try:
                    with loader.accept()[0] as client:
                        client.settimeout(5)
                        while chunk := client.recv(4096):
                            received.extend(chunk)
                        client.sendall(b"OK")
                    ftp_server.listen(1)
                    with ftp_server.accept()[0] as client:
                        client.settimeout(5)
                        client.sendall(b"220 test FTP ready\r\n")
                        if client.recv(4096).startswith(b"USER"):
                            client.sendall(b"331 password required\r\n")
                        if client.recv(4096).startswith(b"PASS"):
                            client.sendall(b"230 logged in\r\n")
                        if client.recv(4096).startswith(b"QUIT"):
                            client.sendall(b"221 bye\r\n")
                except Exception as exc:
                    errors.append(exc)

            worker = threading.Thread(target=serve, daemon=True)
            worker.start()
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "ftpsrv-ps5.elf"
                path.write_bytes(payload)
                with mock.patch.object(start_ftp, "PAYLOAD_SIZE", len(payload)), \
                     mock.patch.object(start_ftp, "PAYLOAD_SHA256", hashlib.sha256(payload).hexdigest()), \
                     mock.patch.object(start_ftp, "LOADER_PORT", loader.getsockname()[1]), \
                     mock.patch.object(start_ftp, "FTP_PORT", ftp_server.getsockname()[1]), \
                     mock.patch.object(sys, "argv", ["start_ftp.py", "--ps5-ip", "127.0.0.1", "--payload", str(path)]), \
                     mock.patch("sys.stdout", new_callable=io.StringIO) as output:
                    self.assertEqual(start_ftp.main(), 0)
                    self.assertIn("FTP ready", output.getvalue())
            worker.join(timeout=5)

        self.assertFalse(errors)
        self.assertEqual(bytes(received), payload)


if __name__ == "__main__":
    unittest.main()
