# Verification and test limits

The server keeps rooms and chat in memory; a restart clears them. There may be brief playback differences while a guest buffers. See [SECURITY.md](../SECURITY.md).

## Previous tests

The [recorded public HTTPS run](https://github.com/kavianpcx/lanowatch/actions/runs/48282093091) used a temporary domain and independent browser sessions with a synthetic clip. The largest sampled drift in that run was 21 ms; this is not a guarantee of playback latency on other networks.

## Run the checks

Run `go test -race ./...` and `go vet ./...`. The [verification workflow](../.github/workflows/verify.yml) covers Linux, Windows and Android. The unchanged macOS preview was tested in the [v0.2.2 verification run](https://github.com/kavianpcx/lanowatch/actions/runs/48181663749). The automated HTTPS test uses distinct simulated routes through Caddy, not separate real Internet providers. The terminal screenshots illustrate what to copy; they don't establish public reachability. To test through an actual Caddy reverse proxy on your own machine, use `CHROMIUM=/path/to/chrome python3 scripts/caddy-e2e.py --server /path/to/lanowatch --caddy /path/to/caddy` after `npm ci`. The test uses an isolated temporary certificate and never exposes a public port. For the media queue scenario, build the test fixture with `go test -c -o /tmp/lanowatch-fixture .` and use `--fixture-server /tmp/lanowatch-fixture --viewers 3` in place of `--server /path/to/lanowatch`. The external source in that scenario is a synthetic fixture; the real link policy is also covered by server tests.
