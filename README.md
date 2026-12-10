# Lanowatch

**Watch a movie with friends in different homes.** One person runs a Lanowatch server. Everyone opens the same server address. Add a film once, then stream it with shared Play, Pause, and seeking. There is no hosted Lanowatch service or account required.

![Lanowatch's screening room with a synthetic demo film and guest chat](docs/watch-room.webp)

## Install

| Device | Download |
| --- | --- |
| Windows x64 | [Setup EXE](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/Lanowatch-Setup-v0.2.1-windows-amd64.exe) · Optional desktop shortcut during setup |
| Linux x86-64 | [Desktop client archive](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/lanowatch-client-v0.3.0-linux-amd64.tar.gz) · Extract and run `Lanowatch-linux-x64/Lanowatch` |
| Mac with Apple silicon | [Lanowatch.app preview ZIP](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/lanowatch-macos-arm64-preview.zip) · Extract and open the app |
| Android | [Preview APK](https://github.com/kavianpcx/lanowatch/releases/download/v0.2.0/afterglow-client-v0.2.0-android-preview.apk) · Opens as **Afterglow Watch Preview** |
| Browser | Open the host's server address directly. No download. |
| Linux VPS (x86-64) | [Server archive](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/lanowatch-server-v0.3.0-linux-amd64.tar.gz) · Use the server steps below |

[All release files](https://github.com/kavianpcx/lanowatch/releases/tag/v0.3.0) · [Server and Linux client SHA-256](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/LANOWATCH-SHA256SUMS.txt) · [Windows and Mac SHA-256](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/LANOWATCH-DESKTOP-SHA256SUMS.txt)

<details>
<summary>Preview, signing and existing installations</summary>

Lanowatch was previously named Afterglow Watch. Existing clients can keep the same server address. The Windows Setup EXE isn't Authenticode-signed. The Mac preview is Apple silicon only and isn't Developer ID signed or notarized. If macOS blocks it, use the browser client. The unchanged Android APK is a preview, not a Play Store build. An APK signed with a different certificate cannot replace it in place. See the [original Android release](https://github.com/kavianpcx/lanowatch/releases/tag/v0.2.0).

</details>

## Join and watch

1. **Ask your host for the server URL.** Open Lanowatch, paste the URL in **Server address**, enter a name if you like, and choose **Connect**. Or open the same URL in a browser. Guests do not install the Linux server.
2. **Follow the screen that opens.**
   - **Direct** (default): The app enters the room with just that URL. In a browser, select **Join watch party**. There is no room code.
   - **Shared:** One viewer selects **Create room** and shares the code. Friends connect to the **same server URL**, enter the code in **Room code**, and select **Join room**. Don't add the code to the server URL.
3. **Send a chat message to check you're together.** One viewer drops a video on the player or chooses **Choose video**. After **Video ready**, anyone can press Play. The server streams the film to everyone else, so guests don't need to save a copy. Play, Pause, and ±10-second jumps are shared; volume and subtitle preferences are personal. If autoplay is blocked, click the player's local play prompt.

![Lanowatch desktop app showing the Server address field](docs/desktop-connect.webp)

## Host on Linux

### Two different homes: both clients connect to the same VPS

Use a normal, non-root account on a **Linux x86-64 VPS** with Git and curl. Set up [Caddy](https://caddyserver.com/docs/install) or an existing HTTPS proxy. If you use a domain, point its A record at the VPS. For a public IPv4 address with no domain, use Caddy 2.11+ and a [trusted IP certificate](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability). Allow TCP **80/443**; leave port **8080** private.

<details>
<summary>Only have a root login on a fresh Debian/Ubuntu VPS?</summary>

```bash
apt update && apt install -y git curl ca-certificates && adduser --disabled-password --gecos "" lanowatch && su - lanowatch
```

</details>

**1. Download on the VPS**

```bash
git clone --depth=1 https://github.com/kavianpcx/lanowatch.git "$HOME/lanowatch" && cd "$HOME/lanowatch" && bash scripts/setup-server.sh --download-only
```

Already cloned? Use `cd ~/lanowatch && git pull --ff-only && bash scripts/setup-server.sh --download-only`.

**2. Start the server**

```bash
cd "$HOME/lanowatch" && bash scripts/setup-server.sh
```

- **Public HTTPS URL:** enter your full address, such as `https://watch.your-domain.tld` or `https://YOUR_VPS_IP`. Replace the example with your actual address. HTTPS uses port 443 by default.
- **Room mode:** press **Enter** or **1** for **Direct** (no code), or **2** for **Shared** (create a room and give friends its code).
- When you see **`CONNECT URL:`**, copy the address after it into **Server address** in both clients and select **Connect**. In Shared mode, create or join a room after connecting. Keep the VPS terminal open. To see the mode options again, type `more` in the running server's terminal.

![Linux terminal from a temporary public HTTPS test with the hostname redacted. Copy the address on the CONNECT URL line.](docs/screenshots/public-linux-console.webp)

If HTTPS isn't ready, the helper prints the Caddy block to apply. It doesn't edit your proxy or firewall. Apply that block and rerun step 2. See the [Linux server guide](docs/linux-server.md) for SSH, private LAN, certificate and proxy troubleshooting, and running in the background.

> Direct has no room code; an HTTPS URL is not a password. Restrict access if only invited friends should reach the server. If LANORA's Docker Caddy already serves this VPS, reuse one HTTPS proxy instead of starting another on 80/443.

## Watch a video from a link

If the operator has [allowed the source host](docs/linux-server.md#allow-direct-video-links-optional), choose **Add video by link** and paste a direct HTTPS link to the video. The server prepares it for everyone just like an upload. See [playback and subtitles](docs/playback.md) for all options.

## More guides

- [Playback, queue, direct video links and subtitles](docs/playback.md)
- [Verification and test limits](docs/testing.md) · [Security notes](SECURITY.md)

<details>
<summary>More app and server screenshots</summary>

![Shared mode with Create room and Join room](docs/screenshots/shared.webp)
![Desktop playback during a two-viewer sync test](docs/screenshots/playback.webp)
<img src="docs/screenshots/mobile.webp" alt="Playback on a phone-sized screen" width="390">
<img src="docs/mobile-shared.webp" alt="Shared room launcher on a phone-sized screen" width="320">

![Linux server console printing CONNECT URL](docs/linux-server.webp)
![Linux console room-mode menu](docs/linux-room-mode.webp)

The playback screenshots use synthetic media and local test addresses. The redacted public HTTPS address above was temporary; it isn't a server you can join.

</details>

[MIT License](LICENSE) © 2026 Kavian PCX. Independent software, not affiliated with any streaming service.
