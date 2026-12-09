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

### Quick test on a VPS with just an IP

This starts the released server on a Linux x86-64 VPS without DNS, Caddy, or a new open port. The client reaches it through your existing SSH connection. Use a normal SSH user with Git and curl installed. If you only have a `root` login on a **fresh Ubuntu/Debian VPS**, paste this first:

```bash
apt update && apt install -y git curl ca-certificates && adduser --disabled-password --gecos "" lanowatch && su - lanowatch
```

**On the VPS**, paste this as the non-root user and leave the terminal open:

```bash
git clone --depth=1 https://github.com/kavianpcx/lanowatch.git && cd lanowatch && bash scripts/setup-server.sh --ssh-test
```

If you already cloned it, run `cd ~/lanowatch && git pull --ff-only && bash scripts/setup-server.sh --ssh-test` instead.

**On your own computer**, open a second terminal and run this with the username you normally SSH with and your VPS IP:

```bash
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:18080:127.0.0.1:18080 SSH_USER@VPS_IP
```

Keep that terminal open, then paste **`http://127.0.0.1:18080`** into **Server address** in Lanowatch. The address uses your private SSH tunnel; other viewers can't use that address without their own tunnel. Don't share your VPS login or expose port 18080.

### Two different homes: both clients connect to the same VPS

For a link friends can open directly, use a publicly reachable **HTTPS** address. A domain is the simplest option. Point an **A record** such as `watch` to the VPS's public IPv4 address. Use AAAA only if IPv6 reaches your VPS. Allow inbound **TCP 80 and 443**, and keep the app's internal port **8080** private.

**Use a domain:** [Install Caddy](https://caddyserver.com/docs/install) if the VPS doesn't already have an HTTPS proxy. As a normal user on the VPS, paste:

```bash
git clone --depth=1 https://github.com/kavianpcx/lanowatch.git && cd lanowatch && bash scripts/setup-server.sh
```

**Use a public IPv4 address instead:** With [Caddy 2.11 or newer](https://caddyserver.com/docs/install) and TCP 80/443 reachable, run `bash scripts/setup-server.sh --public-ip` from the checkout. Enter the bare IPv4 address. The helper prints a Caddy block requesting a [short-lived, publicly trusted IP certificate](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability). The URL you share is `https://YOUR_VPS_IP`, not `http://YOUR_VPS_IP:8080`. Verify it without bypassing certificate warnings.

In either public mode, apply the printed proxy block and answer `y` in the helper. With just one SSH terminal, answer `n`, configure Caddy, then paste the exact start command it prints. The helper doesn't edit proxy, DNS, or firewall settings. Copy only the address after **`CONNECT URL:`** into **Server address** on both clients. Open the HTTPS address in a browser from outside the VPS before sharing.

> HTTPS encrypts the connection; it doesn't restrict who can reach the server. Direct mode has no room code. For a test with friends only, restrict access to the intended viewers at your gateway or use a trusted VPN. If LANORA's Docker Caddy already serves this VPS, don't start a second Caddy on 80/443.

<details>
<summary>Prefer to set up the server yourself? Full manual steps</summary>

1. **SSH into your VPS.** Replace the username and IP with the ones from your provider:

   ```bash
   ssh YOUR_USER@YOUR_VPS_IP
   ```

2. **Install the prerequisites and verify the server download.** [Install Caddy](https://caddyserver.com/docs/install) if the VPS doesn't already have it. Run the following on the VPS:

   ```bash
   sudo apt update
   sudo apt install -y curl ca-certificates
   (
     set -euo pipefail
     mkdir -p "$HOME/lanowatch-server"
     cd "$HOME/lanowatch-server"
     base=https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0
     archive=lanowatch-server-v0.3.0-linux-amd64.tar.gz
     curl -fL -o "$archive" "$base/$archive"
     curl -fL -o LANOWATCH-SHA256SUMS.txt "$base/LANOWATCH-SHA256SUMS.txt"
     awk -v file="$archive" '$2 == file { print }' LANOWATCH-SHA256SUMS.txt | sha256sum --strict -c -
     tar -xzf "$archive"
     ./lanowatch --version
   )
   ```

3. **Route HTTPS to Lanowatch.** Run `sudoedit /etc/caddy/Caddyfile` and add this block without deleting other sites. Replace `watch.example.com` with your actual hostname.

   ```caddyfile
   watch.example.com {
       reverse_proxy 127.0.0.1:8080
   }
   ```

   ```bash
   sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
   sudo systemctl enable --now caddy
   sudo systemctl reload caddy
   ```

4. **Start the server.** Replace `watch.example.com` here too. Leave the SSH terminal open for this first test.

   ```bash
   cd "$HOME/lanowatch-server"
   ./lanowatch --listen 127.0.0.1:8080 --public-url https://watch.example.com --secure-cookies --interactive
   ```

   **Copy only the address after `CONNECT URL:`** (such as `https://watch.example.com/`, but use your own host). Paste that exact address into **Server address** on both clients. Never enter `127.0.0.1` or `localhost` on a remote client. Before sending the URL, open it in a browser from outside the VPS.

</details>

![Actual Linux terminal from a temporary public HTTPS test with the hostname redacted. Copy the address on the CONNECT URL line.](docs/screenshots/public-linux-console.webp)

**Leave Direct on, or enable Shared.** Direct needs no code. For separate, coded watch parties, type `more` then `2` in the server terminal. Type `more` then `1` to return to Direct. This works only when no rooms are active. To start in Shared each time, add `--room-mode shared`. Both modes use the same URL; Shared doesn't change who can reach the server.

**On the same Wi-Fi?** [Use the server's private LAN address](docs/linux-server.md#on-a-trusted-wi-fi-network-without-a-domain); no VPS or domain is needed. **Only for invited friends?** Restrict access at your gateway or use a trusted VPN. The server URL is not a password. For proxy errors, FFmpeg or long-running deployment, see the [Linux server guide](docs/linux-server.md).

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
