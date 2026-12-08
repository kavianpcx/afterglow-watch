# Afterglow Watch

**Press play, together.** Afterglow is an English, open-source watch-party room for friends, with a self-hosted server and a dark cinema UI. The host provides the film and guests stream it. Play, pause, and seeking sync for everyone; local audio and emoji chat stay easy to reach.

![Afterglow’s screening room, with the original synthetic demo film and a live guest chat](docs/watch-room.webp)

## Install

| What you need | Download |
| --- | --- |
| Linux x86-64 **server** | [Server archive](https://github.com/kavianpcx/afterglow-watch/releases/download/v0.2.0/afterglow-server-v0.2.0-linux-amd64.tar.gz) |
| Windows x64 **client** | [Setup EXE](https://github.com/kavianpcx/afterglow-watch/releases/download/v0.2.0/Afterglow-Setup-v0.2.0-windows-amd64.exe) |
| Linux x86-64 **client** | [Client archive](https://github.com/kavianpcx/afterglow-watch/releases/download/v0.2.0/afterglow-client-v0.2.0-linux-amd64.tar.gz) |
| Android **client preview** | [Preview APK](https://github.com/kavianpcx/afterglow-watch/releases/download/v0.2.0/afterglow-client-v0.2.0-android-preview.apk) |
| Web **client** | Open your own server URL in a supported browser |

Verify downloads against the [release SHA-256 checksums](https://github.com/kavianpcx/afterglow-watch/releases/tag/v0.2.0). The Windows installer is unsigned; verify the checksum rather than treating an installer from a mirror as equivalent. The Android preview is for testing, not a Play Store or permanently signed release. A future APK with a different signature cannot replace it in place. Do not disable Android's security protections globally.

## Linux server setup (step by step)

Use one **Ubuntu/Debian x86-64** machine to run the server. Your friends need the client, not the server archive. Start with a local test before sharing the address.

### 1. Download, verify, and extract the server

Install the download tools if you don't already have them:

```bash
sudo apt update
sudo apt install -y curl ca-certificates
```

Copy this block as-is. It downloads the **server** archive from the v0.2.0 release, checks its SHA-256, and prints `0.2.0` if the executable is ready:

```bash
(
  set -euo pipefail
  mkdir -p "$HOME/afterglow-server"
  cd "$HOME/afterglow-server"
  base=https://github.com/kavianpcx/afterglow-watch/releases/download/v0.2.0
  archive=afterglow-server-v0.2.0-linux-amd64.tar.gz
  curl --fail --location --retry 2 --output "$archive" "$base/$archive"
  curl --fail --location --retry 2 --output SHA256SUMS.txt "$base/SHA256SUMS.txt"
  awk -v file="$archive" '$2 == file { print }' SHA256SUMS.txt | sha256sum --strict --check -
  tar -xzf "$archive"
  ./afterglow --version
)
```

### 2. Run a local test

```bash
cd "$HOME/afterglow-server"
./afterglow --listen 127.0.0.1:8080 --interactive
```

Leave the server running. In the terminal, look for `CONNECT URL: http://127.0.0.1:8080/`. Paste **only the URL after `CONNECT URL:`** into the client and click **Connect**, or open it in your browser and choose **Join watch party**. Test this on **the same computer**. `127.0.0.1` never points a friend’s device at your server. To shut the server down, press **Ctrl+C**; restarting clears temporary rooms.

![Linux terminal output showing the exact CONNECT URL line](docs/linux-server.webp)

### 3. Choose how other devices will reach it

**Same trusted Wi-Fi or LAN:** Stop the local test with **Ctrl+C**. Run `hostname -I` on the server, find its private IPv4 address, and replace `192.168.1.20` below with your actual IP. Start the server again:

```bash
cd "$HOME/afterglow-server"
LAN_IP=192.168.1.20   # Replace this with your server's private IPv4 address.
./afterglow --listen "$LAN_IP:8080" --public-url "http://$LAN_IP:8080" --interactive
```

On the other device, paste the new `CONNECT URL`. Both devices must be on the trusted network and the server firewall must allow TCP 8080 **from that network only**. Do not forward this cleartext port to the Internet.

**Friends outside your network:** Use a reachable HTTPS address (or a trusted VPN). For the HTTPS route:

1. Point a DNS name you control at the server. Replace `watch.example.com` below with that real name. Ensure only the web proxy is reachable from outside; keep Afterglow’s port 8080 private.
2. [Install Caddy](https://caddyserver.com/docs/install) if you don't already have an HTTPS reverse proxy. Add this site block to its configuration (normally `/etc/caddy/Caddyfile`), keeping any existing sites, then validate and reload Caddy:

   ```caddyfile
   watch.example.com {
       reverse_proxy 127.0.0.1:8080
   }
   ```

   ```bash
   sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
   sudo systemctl reload caddy
   ```

3. Stop any previous Afterglow process with **Ctrl+C**, then start it with the same HTTPS name:

   ```bash
   cd "$HOME/afterglow-server"
   ./afterglow --listen 127.0.0.1:8080 --public-url https://watch.example.com --secure-cookies --interactive
   ```

4. Test the printed HTTPS URL from another network before sending it to friends. It is an **address, not a password**. Use an access-controlled HTTPS gateway or VPN if you want to limit who can reach the server. Afterglow does not set up your DNS, firewall, or proxy for you.

### 4. Choose Direct or Shared, then invite

- **Direct** (the default): everyone pastes the same URL. There's no room code; the first viewer is the host.
- **Shared** (separate rooms): type `more` into the Afterglow terminal, press Enter, then type `2` and press Enter. Connect with the printed URL, choose **Create room**, and send your friend **both** the server URL and the generated code. They connect to the same URL, enter the code, and choose **Join room**.

The menu only switches modes when no rooms are active. To start in Shared mode every time, add `--room-mode shared` to your launch command. Changing mode does not change the URL or expose the server to the Internet.

![Afterglow’s terminal mode menu and the unchanged CONNECT URL](docs/linux-room-mode.webp)

### 5. Optional: enable more video formats

For browser-compatible MP4/WebM files, no extra server software is required. For formats such as MKV, MOV, or AVI, install FFmpeg (`sudo apt install -y ffmpeg`), then add `--ffmpeg ffmpeg` to the launch command you used above. Restart after the current watch party is over.

[Full illustrated Linux guide and deployment notes](docs/linux-server.md)

## Connect the client (step by step)

1. **Start Afterglow on Linux first.** Leave its terminal open and find the line that says `CONNECT URL:`.
2. **Copy only the address.** For example, from `CONNECT URL: https://watch.example.com/`, copy `https://watch.example.com/`. Use the real address printed by **your** server, including its scheme and any port. Do not copy the command, the label `CONNECT URL:`, a password, or a room code into the address box.
3. **Open the Afterglow Watch client on the device you will watch from.** On Windows, search for **Afterglow Watch** in Start or use its Desktop shortcut if installed. Paste the address into **Server address**, optionally enter a display name, then click **Connect**. In the browser version, open the same address.
4. **Follow the room mode on that server.** In **Direct**, the native client enters the same screening room automatically; the web client shows **Join watch party**. In **Shared**, the host chooses **Create room** and shares the room code **as well as** the server URL. The friend puts the URL in **Server address** first, then enters the code in **Room code** and chooses **Join room**.
5. The host chooses or drops a video, waits for it to be ready, and presses **Play**. Guests stream the video from the server. Play, pause, and seeking sync; volume stays local.

| What the server prints | What to enter in the client | Where it works |
| --- | --- | --- |
| `CONNECT URL: http://127.0.0.1:8080/` | `http://127.0.0.1:8080/` | Only on the computer running the server |
| `CONNECT URL: http://192.168.1.20:8080/` | `http://192.168.1.20:8080/` | On the same trusted LAN, using the server’s actual private IP |
| `CONNECT URL: https://watch.example.com/` | Your actual `https://…/` address | On a different network, once your DNS, HTTPS proxy and access rules are working |

**Renting a Linux server?** The first address the app prints with its default options is local to the rented machine, not your home computer. Follow [the HTTPS instructions above](#3-choose-how-other-devices-will-reach-it) and start Afterglow with `--public-url https://YOUR-DOMAIN`. Use that printed HTTPS address in your client. Before sending it to friends, open the same URL on a device on a different network. If the Afterglow page does not load there, fix the server reachability, DNS or TLS first; entering a room code will not resolve a connection failure.

![Native desktop client with custom window controls and Server URL entry](docs/desktop-connect.webp)

[Mobile room screenshot](docs/watch-mobile.webp) · [Browser lobby screenshot](docs/lobby.webp)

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
