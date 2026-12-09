#!/usr/bin/env python3
"""Exercise the actual embedded UI of a built Linux server through HTTPS.

All endpoints are local and ephemeral. Separate browser processes use distinct
CONNECT tunnels whose outbound sockets bind 127.0.0.2 and 127.0.0.3. This proves
separate sessions and TLS proxy paths, not independent Internet connections.
"""
import argparse
import contextlib
import hashlib
import http.client
import http.server
import json
import os
from pathlib import Path
import re
import select
import socket
import socketserver
import ssl
import subprocess
import tempfile
import threading
import time

HOST = "watch.afterglow.test"
UP = "127.0.0.1"
LIMIT = 16 << 20
ROOT = Path(__file__).resolve().parent


def run(*cmd):
    subprocess.run([str(x) for x in cmd], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def secrets_dir(tmp):
    """Make an isolated trust store, with a constrained CA and exact host SAN."""
    ca, ca_key = tmp / "ca.pem", tmp / "ca.key"
    leaf, leaf_key, csr = tmp / "leaf.pem", tmp / "leaf.key", tmp / "leaf.csr"
    ext = tmp / "leaf.ext"
    ext.write_text(f"subjectAltName=DNS:{HOST}\nbasicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\n")
    run("openssl", "req", "-x509", "-newkey", "rsa:2048", "-sha256", "-nodes", "-days", "1",
        "-subj", "/CN=Afterglow E2E temporary root", "-addext", "basicConstraints=critical,CA:TRUE,pathlen:0",
        "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-keyout", ca_key, "-out", ca)
    run("openssl", "req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", f"/CN={HOST}", "-keyout", leaf_key, "-out", csr)
    run("openssl", "x509", "-req", "-in", csr, "-CA", ca, "-CAkey", ca_key, "-CAcreateserial",
        "-days", "1", "-sha256", "-extfile", ext, "-out", leaf)
    homes = []
    for side in ("host", "guest"):
        home = tmp / side
        store = home / ".pki/nssdb"
        store.mkdir(parents=True)
        run("certutil", "-N", "--empty-password", "-d", "sql:" + str(store))
        run("certutil", "-A", "-d", "sql:" + str(store), "-n", "Afterglow temporary E2E root", "-t", "C,,", "-i", ca)
        homes.append(home)
    return leaf, leaf_key, homes


@contextlib.contextmanager
def serve(server):
    worker = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": .05}, daemon=True)
    worker.start()
    try:
        yield server.server_port
    finally:
        server.shutdown()
        server.server_close()
        worker.join(timeout=3)


class TunnelServer(http.server.ThreadingHTTPServer):
    daemon_threads = True


def tunnel_handler(watched_port, source):
    dest = f"{HOST}:{watched_port}"

    class Tunnel(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_CONNECT(self):
            if self.path != dest:
                self.send_error(403)
                return
            try:
                with socket.create_connection((UP, watched_port), timeout=5, source_address=(source, 0)) as upstream:
                    self.send_response_only(200, "Connection established")
                    self.end_headers()
                    streams = [self.connection, upstream]
                    while True:
                        ready, _, _ = select.select(streams, [], [], 40)
                        if not ready:
                            return
                        for sender in ready:
                            data = sender.recv(65536)
                            if not data:
                                return
                            (upstream if sender is self.connection else self.connection).sendall(data)
            except OSError:
                # A browser can cancel outstanding media/poll transfers.
                return
    return Tunnel


def read_fixed(headers, reader):
    size = int(headers.get("Content-Length", "0"))
    if not 0 <= size <= LIMIT:
        raise ValueError("fixture request exceeded bound")
    return reader.read(size) if size else None


def reverse_handler(tag):
    data = {"port": None, "events": []}
    lock = threading.Lock()
    excluded = {"connection", "server", "date", "transfer-encoding", "proxy-connection"}

    class Reverse(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def forward(self):
            if self.headers.get("Host") != tag["canonical_host"] or not self.path.startswith("/") or self.path.startswith("//"):
                self.send_error(400)
                return
            headers = {k: v for k, v in self.headers.items() if k.lower() not in excluded}
            client = http.client.HTTPConnection(UP, data["port"], timeout=8)
            try:
                body = read_fixed(self.headers, self.rfile)
                client.request(self.command, self.path, body, headers)
                result = client.getresponse()
                raw = result.read(LIMIT + 1)
                if len(raw) > LIMIT:
                    self.send_error(502)
                    return
                cover = {
                    "source": self.client_address[0], "host": self.headers.get("Host"), "method": self.command,
                    "path": self.path, "status": result.status, "content_range": result.headers.get("Content-Range"),
                    "client_range": self.headers.get("Range"), "size": len(raw), "sha256": hashlib.sha256(raw).hexdigest(),
                    "type": result.headers.get("Content-Type"),
                }
                with lock:
                    data["events"].append(cover)
                self.send_response(result.status)
                for k, v in result.getheaders():
                    if k.lower() not in excluded and k.lower() != "content-length":
                        self.send_header(k, v)
                self.send_header("Content-Length", str(len(raw) if self.command != "HEAD" else int(result.headers.get("Content-Length", "0"))))
                self.end_headers()
                if self.command != "HEAD":
                    for i in range(0, len(raw), 32768):
                        self.wfile.write(raw[i:i + 32768])
                        # A small deterministic home-like inter-path asymmetry.
                        if len(raw) > 32768 and self.client_address[0] == "127.0.0.3":
                            time.sleep(.007)
            except (OSError, ValueError, http.client.HTTPException):
                return
            finally:
                client.close()

        do_GET = do_PUT = do_POST = do_HEAD = forward
    return Reverse, data


@contextlib.contextmanager
def afterglow(binary, origin, mode, tmp):
    log = tmp / f"afterglow-{mode}.log"
    with log.open("w") as out:
        p = subprocess.Popen([binary, "--listen", "127.0.0.1:0", "--public-url", origin.rstrip("/"),
                              "--secure-cookies", "--room-mode", mode], stdout=out, stderr=out)
    try:
        end = time.monotonic() + 10
        while time.monotonic() < end:
            output = log.read_text()
            match = re.search(r"(?:Lanowatch|Afterglow) listening on 127\.0\.0\.1:(\d+)", output)
            if match and f"CONNECT URL: {origin}" in output:
                yield int(match.group(1))
                return
            if p.poll() is not None:
                break
            time.sleep(.03)
        raise AssertionError(f"server did not print the expected setup URL: {log.read_text()}")
    finally:
        p.terminate()
        try:
            p.wait(timeout=5)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait()


def prove_routes(events, fixture, origin):
    host, guest = "127.0.0.2", "127.0.0.3"
    assert all(x["host"] == origin.split("//", 1)[1].rstrip("/") for x in events)
    landing = {x["source"] for x in events if x["path"].split("?")[0] == "/" and x["status"] == 200}
    assert {host, guest}.issubset(landing), events[-10:]
    uploads = [x for x in events if x["path"].endswith("/media") and x["method"] == "PUT" and x["status"] == 201]
    assert len(uploads) == 1 and uploads[0]["source"] == host, uploads
    matches = [x for x in events if x["source"] == guest and x["path"].split("?")[0].endswith("/media")
               and x["method"] == "GET" and x["status"] == 206]
    assert matches, "guest did not receive any HTTP byte ranges through its distinct path"
    for x in matches:
        m = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", x["content_range"] or "")
        assert m, x
        a, b, total = map(int, m.groups())
        payload = fixture[a:b + 1]
        assert total == len(fixture) and len(payload) == x["size"], x
        assert hashlib.sha256(payload).hexdigest() == x["sha256"], x
    print(json.dumps({"hostSource": host, "guestSource": guest, "guest206Responses": len(matches),
                      "allGuestRangeBytesMatch": True, "separateInternetProviders": False}), flush=True)


def check(binary, mode, tmp, fixture, leaf, key, homes):
    tag = {}
    handler, ledger = reverse_handler(tag)
    with TunnelServer((UP, 0), handler) as proxy:
        origin = f"https://{HOST}:{proxy.server_port}/"
        tag["canonical_host"] = f"{HOST}:{proxy.server_port}"
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.minimum_version = ssl.TLSVersion.TLSv1_2
        tls.load_cert_chain(leaf, key)
        proxy.socket = tls.wrap_socket(proxy.socket, server_side=True)
        with afterglow(binary, origin, mode, tmp) as backend:
            ledger["port"] = backend
            with serve(proxy):
                with TunnelServer((UP, 0), tunnel_handler(proxy.server_port, "127.0.0.2")) as host, \
                     TunnelServer((UP, 0), tunnel_handler(proxy.server_port, "127.0.0.3")) as guest:
                    with serve(host) as hp, serve(guest) as gp:
                        subprocess.run(["node", str(ROOT / "remote-browser-test.cjs")], check=True, env={
                            **os.environ, "AG_REMOTE_ORIGIN": origin, "AG_REMOTE_MODE": mode,
                            "AG_REMOTE_FIXTURE": str(fixture), "AG_HOST_PROXY": f"http://{UP}:{hp}",
                            "AG_GUEST_PROXY": f"http://{UP}:{gp}", "AG_HOST_HOME": str(homes[0]),
                            "AG_GUEST_HOME": str(homes[1]),
                        }, timeout=160)
        prove_routes(ledger["events"], fixture.read_bytes(), origin)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", required=True, type=Path, help="already-built Linux Afterglow server")
    parser.add_argument("--mode", choices=("direct", "shared", "both"), default="both")
    args = parser.parse_args()
    binary = args.server.resolve(strict=True)
    if not os.access(binary, os.X_OK):
        parser.error("--server must be an executable")
    with tempfile.TemporaryDirectory(prefix="afterglow-https-") as directory:
        tmp = Path(directory)
        leaf, key, homes = secrets_dir(tmp)
        fixture = tmp / "synthetic-screening.webm"
        run("ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
            "testsrc2=s=160x90:r=15:d=43", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=43",
            "-c:v", "libvpx-vp9", "-threads", "2", "-deadline", "realtime", "-cpu-used", "6",
            "-b:v", "0", "-crf", "38", "-g", "30", "-c:a", "libopus", "-b:a", "24k", fixture)
        for mode in ("direct", "shared") if args.mode == "both" else (args.mode,):
            check(binary, mode, tmp, fixture, leaf, key, homes)


if __name__ == "__main__":
    main()
