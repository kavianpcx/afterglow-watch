# Afterglow Watch

**Press play, together.** Afterglow is an English, open-source watch-party room for friends, with a self-hosted server and a dark cinema UI. The host provides the film and guests stream it. Play, pause, and seeking sync for everyone; local audio and emoji chat stay easy to reach.

![Afterglow’s screening room, with the original synthetic demo film and a live guest chat](docs/watch-room.webp)

## Install

| What you need | Download |
| --- | --- |
| Linux x86-64 **server** | [Server archive](https://github.com/kavianpcx/afterglow-watch/releases/download/v0.2.1/afterglow-server-v0.2.1-linux-amd64.tar.gz) |
| Windows x64 **client** | [Setup EXE](https://github.com/kavianpcx/afterglow-watch/releases/download/windows-setup-v0.2.1/Afterglow-Setup-v0.2.1-windows-amd64.exe) |
| Linux x86-64 **client** | [Client archive](https://github.com/kavianpcx/afterglow-watch/releases/download/v0.2.0/afterglow-client-v0.2.0-linux-amd64.tar.gz) |
| Android **client preview** | [Preview APK](https://github.com/kavianpcx/afterglow-watch/releases/download/v0.2.0/afterglow-client-v0.2.0-android-preview.apk) |
| Web **client** | Open your own server URL in a supported browser |

Verify the SHA-256 from the [Linux server release](https://github.com/kavianpcx/afterglow-watch/releases/tag/v0.2.1), [Windows Setup release](https://github.com/kavianpcx/afterglow-watch/releases/tag/windows-setup-v0.2.1), or [Linux/Android client release](https://github.com/kavianpcx/afterglow-watch/releases/tag/v0.2.0). In Windows Setup, leave **Create a desktop shortcut** selected if you want a Desktop icon. **Afterglow Watch** is also added to the Start menu; the installer remembers your Desktop choice. The installer is unsigned, so use the verified GitHub download. The Android preview is for testing, not a Play Store or permanently signed release. A future APK with a different signature cannot replace it in place. Do not disable Android's security protections globally.

## Linux server setup (step by step)

### Two different homes: both clients connect to the same VPS

`Your computer → https://watch.your-domain.tld ← Your friend's computer`

Only the Linux VPS runs the server. You and your friend each run a client. **Neither person enters the other person's IP address or `localhost`.** The HTTPS address below is the default setup for this scenario.

### 1. Prepare the address and download the Linux server

Use an Ubuntu/Debian x86-64 VPS. Point a DNS name you control to its public IP, for example `watch.your-domain.tld`. Replace that example with your real hostname in every command. Allow HTTPS to the reverse proxy; if using Caddy's public certificates, allow TCP 80 and 443 as required. Do not expose port 8080 to the Internet.

Run these in the VPS terminal. They download the **server** archive, verify it, and extract the executable:

```bash
sudo apt update
sudo apt install -y curl ca-certificates
(
  set -euo pipefail
  mkdir -p "$HOME/afterglow-server"
  cd "$HOME/afterglow-server"
  base=https://github.com/kavianpcx/afterglow-watch/releases/download/v0.2.1
  archive=afterglow-server-v0.2.1-linux-amd64.tar.gz
  curl --fail --location --retry 2 --output "$archive" "$base/$archive"
  curl --fail --location --retry 2 --output SHA256SUMS.txt "$base/SHA256SUMS.txt"
  awk -v file="$archive" '$2 == file { print }' SHA256SUMS.txt | sha256sum --strict --check -
  tar -xzf "$archive"
  ./afterglow --version
)
```

### 2. Serve HTTPS from the VPS

[Install Caddy](https://caddyserver.com/docs/install) on the VPS if it doesn't already have an HTTPS reverse proxy. Add this site block to its configuration (normally `/etc/caddy/Caddyfile`), preserving any existing sites:

```caddyfile
watch.your-domain.tld {
    reverse_proxy 127.0.0.1:8080
}
```

Validate and load the configuration:

```bash
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
```

Port 8080 here is **the private leg from Caddy to Afterglow on the same VPS**. Caddy serves the public HTTPS address. If using a different proxy, it must preserve the original public `Host` header and allow uploads and byte-range responses.

### 3. Start Afterglow and copy the public address

On the VPS, stop any previous Afterglow process with Ctrl+C, then run:

```bash
cd "$HOME/afterglow-server"
./afterglow --listen 127.0.0.1:8080   --public-url https://watch.your-domain.tld --secure-cookies --interactive
```

Keep it running. The terminal prints `CONNECT URL: https://watch.your-domain.tld/`. Copy **only** the HTTPS part, with your real hostname. Before inviting anyone, open the exact address on a device off the VPS network (for example, on mobile data). If the Afterglow page does not load there, check DNS, your HTTPS proxy and VPS firewall before troubleshooting the app or room codes. The address itself is not a password; restrict access at the network/gateway if the server is intended only for friends.

### 4. Choose Direct or Shared

- **Direct** (default): both people use the same HTTPS address; no room code.
- **Shared**: in the running server's terminal, type `more`, press Enter, type `2`, then press Enter. The URL stays the same. In the client the host creates a room and sends the friend the server URL **and** the separate room code.
- The menu does not interrupt an active room. To start in Shared mode every time, add `--room-mode shared` to the launch command. For terminal status type `show`. Changing modes does not change Internet reachability.

![Afterglow’s terminal mode menu and the unchanged CONNECT URL](docs/linux-room-mode.webp)

## Connect the client (step by step)

1. **On both computers**, open Afterglow Watch, paste the exact printed HTTPS URL into **Server address**, and press **Connect**. A display name is optional. The browser client also works at that same address.
2. **Direct** goes into the same screening room (the browser client asks you to join). In **Shared**, the host chooses **Create room** and copies the code. The friend puts the URL in **Server address** first, then enters the code in **Room code** and chooses **Join room**.
3. **Only the host needs the movie file.** On the host computer, choose **Choose video** or drag a file into the player. Wait for the upload, and for conversion if enabled. A guest will see the title and player load in the same room.
4. **Press Play.** Guests stream from the VPS; they don't need to download the movie beforehand or save a separate file. Play, Pause, **Back 10 seconds**, **Forward 10 seconds**, and scrubbing change the timeline for everyone. Volume is local. Slow connections may briefly buffer before catching up.

If a guest doesn't see the video, check that both clients used the same server and, in Shared mode, the same room code. If a browser blocks automatic video playback, the guest can press **Click to watch** once.

![Native desktop client with custom window controls and Server URL entry](docs/desktop-connect.webp)

[Mobile room screenshot](docs/watch-mobile.webp) · [Browser lobby screenshot](docs/lobby.webp)

## Optional: local testing or more file formats

- **Only on the VPS itself:** `./afterglow --listen 127.0.0.1:8080 --interactive` prints `http://127.0.0.1:8080/`. This is a local check, not an address that works for your friend. See the [LAN alternative](docs/linux-server.md#on-a-trusted-wi-fi-network-without-a-domain) only if both devices are on the same trusted network.
- **More formats:** Install FFmpeg on the VPS (`sudo apt install -y ffmpeg`) and add `--ffmpeg ffmpeg` to your server launch command. Only restart when no one is watching.

![Linux terminal showing an example local-only CONNECT URL](docs/linux-server.webp)

## Supported media

A compatible H.264/AAC MP4 or VP8/VP9 WebM can stream as-is. [The FFmpeg setup](docs/linux-server.md#formats-and-limits) adds common formats such as MKV, MOV, AVI, MPEG, WMV, FLV and more, depending on the installed decoder. No approval is implied for DRM content, arbitrary file types or every codec in a named container. The host must have permission to share the video. Streaming is not copy protection.

Playback follows one server timeline, with drift correction and reconnect. Temporary differences can occur when a viewer buffers. Media is staged in a private temporary directory and rooms do not survive a server restart. See [SECURITY.md](SECURITY.md).

## Build and test

```bash
go build -trimpath -o afterglow .
go test -race ./...
go vet ./...
```

Go 1.24 or newer is required for server source. Released binaries embed the interface. Server FFmpeg is optional for browser-compatible formats. For automated browser verification, run the exact workflow under [GitHub Actions](https://github.com/kavianpcx/afterglow-watch/actions) or see [scripts/browser-test.cjs](scripts/browser-test.cjs); native builds have their own source directories.

MIT © 2026 Kavian PCX. Independent software, not affiliated with any streaming service.
