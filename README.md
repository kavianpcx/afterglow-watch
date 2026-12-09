# Lanowatch

Watch the same film from different homes. A viewer uploads a video or adds an approved direct HTTPS link, and everyone streams from one Lanowatch server with shared Play, Pause, and seeking. Lanowatch is open source under the [MIT License](LICENSE).

## Start here: who does what?

- **If you're joining:** [install or open a client](#install). Ask your host for the server URL. You never need to set up a server.
- **If you're hosting on the same Wi-Fi:** [try it on your private network first](docs/linux-server.md#on-a-trusted-wi-fi-network-without-a-domain). Run the server on one Linux machine and open it from a second device. No public deployment is needed.
- **If you're hosting from separate homes:** [set up one Linux VPS with HTTPS](#two-different-homes-both-clients-connect-to-the-same-vps). Send everyone the HTTPS address printed after `CONNECT URL:`.

| What you see after **Connect** | What to do |
| --- | --- |
| The screening room opens immediately | **Direct** (default). You're in. Your friend pastes the same URL and connects. No room buttons or code. |
| **Create room** and **Join room** appear | **Shared**. The first viewer creates the room and shares the code separately. The second viewer connects to the same URL, enters that code, then selects **Join room**. |

The client detects the mode from the server. **Shared** adds room codes; it does not put the server on the Internet.

![Lanowatch’s screening room, with the original synthetic demo film and a live guest chat](docs/watch-room.webp)

<details>
<summary>More app screenshots: joining and synchronized playback</summary>

**Shared mode on desktop**

![Create room or enter a code on the Shared join screen](docs/screenshots/shared.webp)

**A synchronized test clip**

![Desktop playback during a two-viewer sync test](docs/screenshots/playback.webp)

**The same room on a phone-sized screen**

<img src="docs/screenshots/mobile.webp" alt="The same video playing in a second session with a phone-sized viewport" width="390">

These screenshots were captured from the running app with a synthetic clip. The loopback address `127.0.0.1` shown in these app screenshots is for testing only.

</details>

## Install

Lanowatch was previously named Afterglow Watch. Some historical screenshots and the legacy Android preview still show the old name. The older clients can still join a Lanowatch server.

| What you need | Download |
| --- | --- |
| Linux x86-64 **server** | [Server archive v0.3.0](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/lanowatch-server-v0.3.0-linux-amd64.tar.gz) |
| Windows x64 **client** | [Setup EXE with Desktop shortcut](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/Lanowatch-Setup-v0.2.1-windows-amd64.exe) |
| Linux x86-64 **client** | [Desktop client archive](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/lanowatch-client-v0.3.0-linux-amd64.tar.gz) |
| Apple silicon Mac **client preview** | [Lanowatch.app ZIP](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/lanowatch-macos-arm64-preview.zip) |
| Android **client preview** | [Preview APK](https://github.com/kavianpcx/lanowatch/releases/download/v0.2.0/afterglow-client-v0.2.0-android-preview.apk) |
| Web **client** | Open your host's Lanowatch URL in a supported browser |

The Linux server is a standalone binary; FFmpeg is an optional system package, not included. The [v0.3.0 SHA-256 checksums](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/LANOWATCH-SHA256SUMS.txt) verify the server and desktop archives. The [Windows and macOS checksums](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/LANOWATCH-DESKTOP-SHA256SUMS.txt) verify the branded desktop downloads. The [legacy Android preview](https://github.com/kavianpcx/lanowatch/releases/tag/v0.2.0) is unchanged because the rebrand test APK has a different signing certificate. Existing Windows, Linux, macOS and Android installations load the updated player when connecting to the new server.

## Connect the client (step by step)

1. **Open the app.** Windows: run Setup, leave **Create a desktop shortcut** checked if you want the icon, then open **Lanowatch**. Linux: extract the **client** archive and run `Lanowatch-linux-x64/Lanowatch`. Mac: extract the Apple silicon ZIP and open **Lanowatch.app**. Android: use the existing preview APK, labeled **Afterglow Watch Preview**. You can also use your browser at the same address.
2. **Paste the address from your host.** If the server terminal says `CONNECT URL: https://watch.example.com/`, copy only the actual HTTPS address after the label. Paste it in **Server address**, optionally enter your name, and choose **Connect**. Do not enter a room code in this box. The domain in the example is not a real Lanowatch server.
3. **Follow what the server offers:**
   - **Direct** (default): the native app enters the screening room automatically. The browser has a **Join watch party** action. There is no **Create room**, **Join room**, or code field.
   - **Shared:** the app offers **Create room** or **Join room**. The host chooses **Create room** and sends the guest two separate things: the **server URL** and the **room code**. The guest connects to the same URL, pastes the code in **Room code**, then chooses **Join room**.
4. **Confirm you're together.** Send a short chat message from one device and check that it appears on the other. If **Connect** fails, first open the same URL in a browser on the device that can't connect. If Shared mode opens but the code fails, confirm that both devices used the same server URL and ask the host to copy the code from the active room again.
5. **Only the host needs the film.** In the room, the host chooses **Choose video** or drops a video on the player. Wait for the upload and any conversion; then press Play. Guests stream the film inside Lanowatch without saving a separate copy. Play, Pause, scrubbing, and ±10-second jumps move everyone; volume stays local. On devices that block autoplay, tap **Click to watch** once.

![Lanowatch desktop launcher with custom window controls and Server URL entry](docs/desktop-connect.webp)

<details>
<summary>What Shared mode looks like on a small phone</summary>

<img src="docs/mobile-shared.webp" alt="Shared mode on a 320-pixel screen, with Create room and Join room visible together" width="320">

</details>

The Windows setup is not Authenticode-signed. The Mac ZIP is an ad hoc-signed preview for Apple silicon; it is **not** Developer ID signed or notarized. macOS may block a downloaded copy; if it does, use the browser client. Intel Mac builds are not included. The Android preview is not a Play Store build; a future APK with a different signature cannot replace it in place.

## Linux server setup (step by step)

### Two different homes: both clients connect to the same VPS

`Your client → https://watch.your-domain.tld ← Your friend's client`

Only one Linux machine (your rented VPS) runs the server. Both clients use the same HTTPS address. On the VPS, Caddy talks to Lanowatch on loopback; **neither home enters `127.0.0.1` or `localhost`**.

1. **Point your domain at the VPS and sign in.** In your DNS panel, create an **A** record for the hostname you want (for example, `watch`) pointing at the VPS's public IPv4 address. Add an AAAA record only if IPv6 actually reaches the VPS. In your VPS firewall, allow inbound TCP **80** and **443** for Caddy and keep **8080** closed to the Internet. Connect to the VPS from your computer:

   ```bash
   ssh YOUR_USER@YOUR_VPS_IP
   ```

   Replace both placeholders. On the VPS, `uname -m` should print `x86_64` for the server download below. Use your actual DNS name everywhere you see `watch.your-domain.tld`; that's an example, not a hosted Lanowatch server.
2. **Download and verify the server on the VPS.**

   ```bash
   sudo apt update
   sudo apt install -y curl ca-certificates
   (
     set -euo pipefail
     mkdir -p "$HOME/lanowatch-server"
     cd "$HOME/lanowatch-server"
     base=https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0
     archive=lanowatch-server-v0.3.0-linux-amd64.tar.gz
     curl --fail --location --retry 2 --output "$archive" "$base/$archive"
     curl --fail --location --retry 2 --output LANOWATCH-SHA256SUMS.txt "$base/LANOWATCH-SHA256SUMS.txt"
     awk -v file="$archive" '$2 == file { print }' LANOWATCH-SHA256SUMS.txt | sha256sum --strict --check -
     tar -xzf "$archive"
     ./lanowatch --version
   )
   ```

3. **Set up HTTPS.** [Install Caddy](https://caddyserver.com/docs/install) on the VPS (or use an existing HTTPS proxy that preserves the public Host). Edit the config with `sudoedit /etc/caddy/Caddyfile`; add this site block without removing your other sites:

   ```caddyfile
   watch.your-domain.tld {
       reverse_proxy 127.0.0.1:8080
   }
   ```

   Validate and load it:

   ```bash
   sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
   sudo systemctl enable --now caddy
   sudo systemctl reload caddy
   ```

4. **Start Lanowatch.** Copy the printed HTTPS address **after** `CONNECT URL:`. Keep the terminal open for this first test.

   ```bash
   cd "$HOME/lanowatch-server"
   ./lanowatch --listen 127.0.0.1:8080 \
     --public-url https://watch.your-domain.tld --secure-cookies --interactive
   ```

   ![Historical Linux terminal output: the server prints CONNECT URL and Direct mode; the hostname shown is for documentation only](docs/linux-server.webp)

5. **Check from another network.** On your own computer (not in the VPS SSH session), use a browser or run this after substituting your real domain:

   ```bash
   curl -fsS https://watch.your-domain.tld/api/config
   ```

   If the page or API doesn't load, check your A/AAAA records and ports 80/443. On the VPS, `sudo journalctl -u caddy -n 40 --no-pager` shows certificate and proxy errors. An HTTPS **502** usually means Caddy can't reach Lanowatch. A room code won't fix an HTTPS connection error. The URL is not a password; restrict access separately if the service is only for friends.

6. **Play a short video with a friend.** Both of you open the app and paste the printed **CONNECT URL**. If the server is in Shared mode, create a room and give your friend its code separately. Send a chat message to confirm you're together. Upload a small MP4 or WebM, wait for **Video ready**, then test Play, Pause and ±10-second jumps from each client. Neither client enters the VPS's internal address or needs a separate video download.

### Switch the server to Shared mode

Direct is the default. In the running terminal, type `more` and press Enter. Type `2` and press Enter for **Shared**, or `1` for **Direct**. A change is blocked while any room is active. The same address is printed again. To start in Shared mode every time, add `--room-mode shared` to the launch command. Changing mode does not turn a private server into a publicly reachable one.

![Linux terminal showing the more menu, choosing Shared, and the same HTTPS CONNECT URL](docs/linux-room-mode.webp)

### What a real public HTTPS test looks like

![Ubuntu terminal during a temporary public HTTPS test. The CONNECT URL has its hostname redacted and room mode is Shared.](docs/screenshots/public-linux-console.webp)

This was a real, temporary public HTTPS address, not `localhost`. The two independent browser sessions streamed a synthetic clip and verified shared Play, Pause, seeking and 10-second jumps. The largest sampled difference in the [recorded run](https://github.com/kavianpcx/lanowatch/actions/runs/48282093091) was 21 ms. It is not a permanent demo server or a promise of that latency on other networks.

[More server details, trusted LAN mode, and troubleshooting](docs/linux-server.md).

## Watch a video from a link

1. Connect to the server and enter the room as usual. In the player, use **Choose video** or drag a file in as before. To use a link instead, open **Add video by link**, paste a direct HTTPS link to a video file and select **Load video link**.
2. Wait for Lanowatch to prepare the video. Everyone can see who added it and its progress. A percentage appears when the file size is known. The server receives the host's upload or fetches the linked file; viewers stream the prepared result without downloading a separate file. Once it's ready, anyone in the room can press Play to begin synced playback.
3. If a video is already in the player, a file or link added by another viewer is a **proposal**. The current video keeps playing. Its uploader can choose **Queue next** to save one proposal without interrupting playback, choose **Replace and play** to start the new film immediately, or decline it. When the current film ends, an approved next video loads for the room and waits for someone to press Play. **Load queued video** switches early if you don't want to wait. Fullscreen shows a brief corner notification instead of the full proposal controls. The person who proposed the new film can cancel it. The current uploader can also remove the current video.
4. If the link option is unavailable, the operator needs to [allow the source host on the server](docs/linux-server.md#allow-direct-video-links-optional). Use the file picker for videos that require a login, redirect through a download page, or are hosted on a domain the operator hasn't approved.

Only share files that you have permission to share. A direct, supported file on an approved host is required; this isn't a browser for arbitrary sites or streaming services.

### Subtitles are personal

Select **CC** beside fullscreen to choose an available track, turn captions off, or open a local UTF-8 `.srt` or `.vtt` file. Size, color, timing offset and subtitle speed are saved on your device. Offset and speed affect local and room subtitle files, not the film or other viewers. A file stays on your device until you explicitly select **Share with room**.

Any room member can share a subtitle file of up to 512 KB for the current film. Under **CC**, either open the local file and choose **Share with room**, or open **Add subtitle by link**, paste a direct HTTPS SRT/WebVTT link from a server-approved host, and choose **Import for room**. You can mix a video upload or video link with either subtitle option. Other viewers choose the new **Room** track under **CC**, or leave it off. The server fetches linked subtitles; it never sends the original link to other viewers. Shared tracks are temporary and belong to that film. Burned-in subtitles are part of the picture and can't be changed. Selectable embedded tracks only appear if the browser can read them; Lanowatch doesn't extract every embedded format or find subtitles on websites.

## Video formats and testing

A compatible H.264/AAC MP4 or VP8/VP9 WebM can stream as-is. On the server, install FFmpeg (`sudo apt install -y ffmpeg`) and add `--ffmpeg ffmpeg` to the launch command for common additional formats. Supported codecs depend on the FFmpeg install. DRM-protected media isn't supported. Only share videos you have the right to share.

The server keeps rooms and chat in memory; a restart clears them. There may be brief playback differences while a guest buffers. See [SECURITY.md](SECURITY.md).

Run `go test -race ./...` and `go vet ./...`. The [verification workflow](.github/workflows/verify.yml) covers Linux, Windows and Android. The unchanged macOS preview was tested in the [v0.2.2 verification run](https://github.com/kavianpcx/lanowatch/actions/runs/48181663749). The automated HTTPS test uses distinct simulated routes through Caddy, not separate real Internet providers. The terminal screenshots illustrate what to copy; they don't establish public reachability. To test through an actual Caddy reverse proxy on your own machine, use `CHROMIUM=/path/to/chrome python3 scripts/caddy-e2e.py --server /path/to/lanowatch --caddy /path/to/caddy` after `npm ci`. The test uses an isolated temporary certificate and never exposes a public port. For the media queue scenario, build the test fixture with `go test -c -o /tmp/lanowatch-fixture .` and use `--fixture-server /tmp/lanowatch-fixture --viewers 3` in place of `--server /path/to/lanowatch`. The external source in that scenario is a synthetic fixture; the real link policy is also covered by server tests.

MIT © 2026 Kavian PCX. Independent software, not affiliated with any streaming service.
