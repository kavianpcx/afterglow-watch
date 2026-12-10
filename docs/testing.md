# Verification and test limits

Active rooms and chat are kept in memory and clear when the server restarts. Guests can briefly fall behind while buffering. See [SECURITY.md](../SECURITY.md).

## Current packages

- [Linux server 0.3.3](https://github.com/kavianpcx/lanowatch/actions/runs/48554042340): the exact release archive passed checksum, installer, HTTPS playback in Direct and Shared, and the update-dialog and Home Screen icon checks.
- [Windows installer](https://github.com/kavianpcx/lanowatch/actions/runs/48554310107): the existing published EXE installed and opened both modes against the 0.3.3 server source. The published Linux desktop client also opened both modes against the exact 0.3.3 binary in a headless desktop run.
- [Android preview](https://github.com/kavianpcx/lanowatch/actions/runs/48553731939/job/149177236861): the exact APK installed on an Android 15 emulator and passed playback synchronization, room creation and joining by code with server 0.3.2.
- [Mac and iOS web](https://github.com/kavianpcx/lanowatch/actions/runs/48552863846/job/149174195497): the published Apple silicon preview ran against server 0.3.2, and iPhone-sized WebKit joined and synchronized MP4 playback. The Mac build isn't notarized. This was not a physical iPhone test.

These used synthetic media and isolated clients. They do not measure performance across independent internet providers. See the [earlier temporary public HTTPS test](https://github.com/kavianpcx/lanowatch/actions/runs/48282093091) for separate network evidence.

## Development checks

Run `go test -race ./...` and `go vet ./...`. The browser HTTPS check uses [`scripts/remote-e2e.py`](../scripts/remote-e2e.py) with an isolated proxy and a synthetic clip.
