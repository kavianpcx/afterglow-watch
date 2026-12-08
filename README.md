# Afterglow Watch

**Press play, together.** Afterglow is an English, open-source movie room for friends. It comes with a self-hosted server and a responsive, installable web client. No accounts, commercial streaming integrations, or external UI assets.

![Afterglow’s screening room, with the original synthetic demo film and a live guest chat](docs/watch-room.webp)

<details>
<summary>Lobby and mobile screenshots</summary>

![Desktop lobby with create, join and connect controls](docs/lobby.webp)

<img src="docs/watch-mobile.webp" alt="The same watch room on a 390-pixel mobile screen" width="390">

</details>

## Start a movie night

1. **Run the server.** Download the binary for your OS from [GitHub Releases](https://github.com/kavianpcx/afterglow-watch/releases) and verify it against `SHA256SUMS.txt`. Extract it and run `./afterglow` on Linux, or `.\afterglow.exe` in Windows PowerShell. Open `http://127.0.0.1:8080`. Use a reachable HTTPS address (see below) when inviting friends outside the host computer.
2. **Create and share an invite.** Enter a name, choose **Create a room**, and **Copy invite**. Your friends open the invite link directly, or open the client, use **Connect to another server**, and enter the room code. If no nickname is given, the server supplies one.
3. **Choose or drop a video.** The host uploads one MP4 or WebM, with progress and a cancel button. The server stages the file before playback. Friends stream the movie in the player with no separate file download to manage.
4. **Watch together.** Every member can play, pause or seek for everyone. Volume is local. The room also has a member list, chat, and quick emoji. If a browser blocks autoplay, click **Click to watch** once.

Install the web client from the browser’s app-install control where supported, or use **Add to Home Screen** in Safari on iOS. The client can then open in its own window. It still needs a reachable Afterglow server; this release has no hosted relay or standalone native client installer.

## Self-host on Linux

The service binds to loopback by default. Keep it there if running a reverse proxy on the same host. For private sharing, use a VPN or access-controlled gateway. For remote use, terminate TLS at your proxy and pass the public `Host` header unchanged. No `X-Forwarded-*` header is trusted.

```bash
./afterglow --listen 127.0.0.1:8080 --secure-cookies --max-upload-mib 1024
```

Example Caddyfile, with **your own DNS name and access controls**:

```caddyfile
watch.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

Set your proxy’s upload-size and request-time limits to match your needs, and avoid logging invitation query strings. In production, run with a dedicated non-root service account and a private, capacity-limited temporary directory. On Linux, set `TMPDIR` for the process to place film staging on that disk. Make the URL reachable to friends; loopback, an unrouted LAN IP, or the absence of a shared VPN will not work remotely.

Room and chat state are in memory. Media is staged in a private temporary directory and served to authenticated members using HTTP byte ranges. Rooms expire after two hours without room activity; rooms and media are not preserved across a restart. A crash or force kill can leave an orphan temporary directory, which the operator can clean after verifying the process is stopped. Default limit is 1 GiB per video, with eight rooms and sixteen participants per room; allow space for active and staging files. An invite is a bearer invitation; anyone who has it can join that room. Only share content you have permission to share. See [SECURITY.md](SECURITY.md).

## Playback and updates

- **Formats:** H.264/AAC MP4 is a good starting point; browser-supported VP8/VP9 WebM also works. This version does not transcode, downscale, integrate with DRM providers, or start a stream before the host upload is complete.
- **Synchronization:** The server publishes a single playback timestamp. Clients estimate the clock offset and correct drift, including after reconnects. Browser buffering, slow connections and autoplay rules can cause temporary differences; frame-perfect playback is not promised.
- **Updates:** The client’s **Updates** button checks the public GitHub release feed only when clicked. The client loads the new version the next time it opens after an administrator replaces and restarts the server binary. It does not silently download or run an executable. Restarting clears existing rooms.

## Build and test

```bash
go build -trimpath -o afterglow .
go test -race ./...
go vet ./...
```

Go 1.24 or newer is required for the source; the released binaries embed the interface and do not require Go or FFmpeg. Optional browser regression uses Playwright, Python/Pillow and FFmpeg for the synthetic test asset:

```bash
npm ci
npx playwright install chromium
python3 scripts/demo-frame.py /tmp/afterglow-demo.png
ffmpeg -loop 1 -framerate 24 -i /tmp/afterglow-demo.png -f lavfi -i 'sine=frequency=196:sample_rate=44100' \
  -t 25 -vf 'scale=960:540,format=yuv420p' -c:v libx264 -af 'volume=0.035' -c:a aac \
  -movflags +faststart /tmp/afterglow-demo.mp4
# Start ./afterglow --listen 127.0.0.1:18124 in a separate terminal first.
DEMO_VIDEO=/tmp/afterglow-demo.mp4 npm run test:browser
```

Set `SCREENSHOT_DIR` to capture screenshots during the test. The README images use the synthetic film, two test identities, and a masked room code. No public media or chat was used. See [the build plan](docs/PLAN.md).

MIT © 2026 Kavian PCX. Independent software, not affiliated with any streaming service.
