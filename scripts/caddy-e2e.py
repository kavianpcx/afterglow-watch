#!/usr/bin/env python3
"""Check Afterglow's Caddy/HTTPS architecture without exposing a server."""
import argparse
import contextlib
import importlib.util
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time

SCRIPTS = Path(__file__).resolve().parent
LOOPBACK = "127.0.0.1"
spec = importlib.util.spec_from_file_location("remote", SCRIPTS / "remote-e2e.py")
remote = importlib.util.module_from_spec(spec)
spec.loader.exec_module(remote)


def spare_port():
    with socket.socket() as reserve:
        reserve.bind((LOOPBACK, 0))
        return reserve.getsockname()[1]


def wait_listener(process, port, log):
    for _ in range(100):
        if process.poll() is not None:
            break
        try:
            with socket.create_connection((LOOPBACK, port), timeout=.2):
                return
        except OSError:
            time.sleep(.1)
    raise RuntimeError(f"No listener on loopback port {port}: {log.read_text()}")


@contextlib.contextmanager
def process(command, env, log, port):
    with log.open("w") as out:
        proc = subprocess.Popen(command, env=env, stdout=out, stderr=out)
    try:
        wait_listener(proc, port, log)
        yield
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


@contextlib.contextmanager
def browser_fixture(binary, origin, mode, tmp, fixture):
    port = spare_port()
    env = {
        **os.environ,
        "AG_FIXTURE_LISTEN": f"{LOOPBACK}:{port}",
        "AG_FIXTURE_FILE": str(fixture),
        "AG_FIXTURE_PUBLIC_URL": origin,
        "AG_FIXTURE_MODE": mode,
        "AG_FIXTURE_DELAY_MS": "1700",
    }
    # This binary is produced with go test -c; the fixture is not a server flag
    # and is never compiled into or used by the shipped server.
    with process(
        [binary, "-test.run=^TestBrowserFixtureServer$", "-test.v"],
        env, tmp / "fixture.log", port,
    ):
        yield port


def check(args, mode, tmp, fixture, leaf, key, homes):
    port = spare_port()
    origin = f"https://{remote.HOST}:{port}/"
    candidate = (
        browser_fixture(args.fixture_server, origin, mode, tmp, fixture)
        if args.fixture_server else remote.afterglow(args.server, origin, mode, tmp)
    )
    env = {**os.environ, "XDG_DATA_HOME": str(tmp), "XDG_CONFIG_HOME": str(tmp)}
    with candidate as backend:
        config = tmp / "Caddyfile"
        config.write_text(
            "{\n    admin off\n    auto_https disable_redirects\n}\n"
            f"{remote.HOST}:{port} {{\n"
            f"    bind {LOOPBACK}\n    tls \"{leaf}\" \"{key}\"\n"
            f"    reverse_proxy {LOOPBACK}:{backend}\n}}\n"
        )
        remote.run(args.caddy, "validate", "--config", config, "--adapter", "caddyfile")
        with contextlib.ExitStack() as stack:
            stack.enter_context(process(
                [args.caddy, "run", "--config", config, "--adapter", "caddyfile"],
                env, tmp / "caddy.log", port,
            ))
            fields = {
                "AG_REMOTE_ORIGIN": origin, "AG_REMOTE_MODE": mode,
                "AG_REMOTE_FIXTURE": str(fixture), "AG_VIEWERS": str(args.viewers),
            }
            sides = ("HOST", "GUEST", "THIRD") if args.fixture_server else ("HOST", "GUEST")
            for i, side in enumerate(sides):
                tunnel = stack.enter_context(remote.TunnelServer(
                    (LOOPBACK, 0), remote.tunnel_handler(port, f"127.0.0.{2+i}"),
                ))
                proxy = stack.enter_context(remote.serve(tunnel))
                fields[f"AG_{side}_PROXY"] = f"http://{LOOPBACK}:{proxy}"
                fields[f"AG_{side}_HOME"] = str(homes[min(i, 1)])
            script = "media-queue-browser-test.cjs" if args.fixture_server else "remote-browser-test.cjs"
            subprocess.run(
                ["node", str(SCRIPTS / script)], check=True,
                env={**env, **fields}, timeout=180,
            )
    print(f"Caddy HTTPS check passed: {mode}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--server", type=Path, help="Linux production Afterglow binary")
    target.add_argument("--fixture-server", type=Path, help="Browser test binary from go test -c")
    parser.add_argument("--caddy", type=Path, required=True, help="Existing Caddy binary")
    parser.add_argument("--mode", choices=("direct", "shared", "both"), default="both")
    parser.add_argument("--viewers", type=int, choices=range(3, 17), default=3)
    args = parser.parse_args()
    for k in ("server", "fixture_server", "caddy"):
        if (path := getattr(args, k)) is not None:
            setattr(args, k, path.resolve(strict=True))
    with tempfile.TemporaryDirectory(prefix="afterglow-caddy-") as name:
        tmp = Path(name)
        leaf, key, homes = remote.secrets_dir(tmp)
        fixture = tmp / "sample.webm"
        remote.run(
            "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error",
            "-f", "lavfi", "-i", "testsrc2=s=160x90:r=15:d=43",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=43",
            "-c:v", "libvpx-vp9", "-threads", "2", "-deadline", "realtime", "-cpu-used", "6",
            "-b:v", "0", "-crf", "38", "-g", "30", "-c:a", "libopus", "-b:a", "24k", fixture,
        )
        for mode in ("direct", "shared") if args.mode == "both" else (args.mode,):
            check(args, mode, tmp, fixture, leaf, key, homes)


if __name__ == "__main__":
    main()
