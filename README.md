# Lanowatch

**Watch a movie with friends in different homes.** One person runs a Lanowatch server. Everyone opens the same server address. Add a film once, then stream it with shared Play, Pause, and seeking. There is no hosted Lanowatch service or account required.

![Lanowatch's screening room with a synthetic demo film and guest chat](docs/watch-room.webp)

## Install

| Device | Download |
| --- | --- |
| Windows x64 | [Setup EXE](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/Lanowatch-Setup-v0.2.1-windows-amd64.exe) · Optional desktop shortcut during setup |
| Linux x86-64 | [Desktop client archive](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.1/lanowatch-client-v0.3.1-linux-amd64.tar.gz) · Extract and run `Lanowatch-linux-x64/Lanowatch` |
| Mac with Apple silicon | [Lanowatch.app preview ZIP](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/lanowatch-macos-arm64-preview.zip) · Extract and open the app |
| Android | [Preview APK](https://github.com/kavianpcx/lanowatch/releases/download/v0.2.0/afterglow-client-v0.2.0-android-preview.apk) · Opens as **Afterglow Watch Preview** |
| Browser | Open the host's server address directly. No download. |
| Linux VPS (x86-64) | [Server archive](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.2/lanowatch-server-v0.3.2-linux-amd64.tar.gz) · Use the server steps below |

[Server v0.3.2 release](https://github.com/kavianpcx/lanowatch/releases/tag/v0.3.2) · [Server SHA-256](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.2/LANOWATCH-SHA256SUMS.txt) · [Linux desktop v0.3.1 SHA-256](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.1/LANOWATCH-SHA256SUMS.txt) · [Windows and Mac SHA-256](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/LANOWATCH-DESKTOP-SHA256SUMS.txt)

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

On a Debian/Ubuntu x86-64 VPS with systemd, allow inbound TCP **80 and 443**. Run these commands in the VPS terminal as root. If another app already listens on 80, 443 or 8080, use the [existing-proxy instructions](docs/linux-server.md#3-give-friends-a-reachable-https-address) instead of starting a second proxy.

**1. Download once. This does not start the server.**

```bash
apt update && apt install -y git curl ca-certificates iproute2 util-linux && {
  if [ -d "$HOME/lanowatch-managed/.git" ]; then
    git -C "$HOME/lanowatch-managed" fetch origin main &&
    git -C "$HOME/lanowatch-managed" merge --ff-only FETCH_HEAD
  else
    git clone --depth=1 https://github.com/kavianpcx/lanowatch.git "$HOME/lanowatch-managed"
  fi
} && cd "$HOME/lanowatch-managed" && bash scripts/setup-managed-https.sh --download-only
```

**2. Start the server. Use only this command after downloading.**

```bash
cd "$HOME/lanowatch-managed" && bash scripts/setup-managed-https.sh
```

- If your public IP is detected, press **Enter** to accept it. Otherwise, type the public IP shown in your VPS panel.
- The script shows the HTTPS address, then asks for the mode. Press **1** for **Direct** (no code) or **2** for **Shared** (Create room / Join room). Press Enter to skip **Trusted link hosts** if you only want file uploads.
- Once the server starts, copy the full URL after **`CONNECT URL:`** into **Server address** in the Lanowatch **client**, then press **Connect**. In Shared mode, create a room or enter its code separately. Keep the VPS terminal open. Test the HTTPS address from another device before sharing it.

<details>
<summary>Upgrade an existing server or roll back</summary>

Run the download command above first. It installs 0.3.2 separately and does not overwrite or stop 0.3.0 or 0.3.1. Existing clients can keep the same server address. Wait until everyone leaves, stop the old terminal session with **Ctrl+C**, then run the start command above. Rooms and chat do not transfer when restarting the server.

To return to 0.3.1, stop the new session and run these two commands in Bash:

```bash
git -C "$HOME/lanowatch-managed" fetch --depth=1 origin 990359fab8e9b9a845d25c582d7b7972980fd6e4
bash <(git -C "$HOME/lanowatch-managed" show FETCH_HEAD:scripts/setup-managed-https.sh)
```

This uses the prior helper with its original pinned checksum. It requires the already-downloaded 0.3.1 installation.

</details>

To restart, stop the running server with Ctrl+C in its terminal, then use step 2. Restarting clears active rooms and chat. The managed setup keeps its downloaded binaries, service account and certificate files on the VPS. For a test without a public listener or system changes, use the [private SSH test](docs/linux-server.md#private-ssh-test) instead.

## Room permissions

- **Direct:** everyone who can reach the server can join and add films and shared subtitles. Use Direct only on a server restricted to people you trust.
- **Shared:** select **Create room** or enter a code under **Join room**. Copy the invitation code beside **Copy server URL**. Guests start as Observers and can watch, chat and use their own subtitles. In **Who’s here?**, the host can use **⋯** beside a guest to allow or revoke video and room subtitles, or remove that session. Removal is not a permanent ban; anyone who still has the room code can rejoin as an Observer.

## Use film links and subtitles

- **Film:** choose a file, or paste into **Add video by link** a direct HTTPS video link from a trusted host enabled on the server. No login, download page, or redirect. Lanowatch prepares one copy on the server and streams it to the room.
- **Subtitles:** once a film is ready, use **Subtitle file** for SRT or WebVTT, or choose **Subtitle link** and paste a direct HTTPS link from an enabled host. A file can go with a film link, and a subtitle link can go with a film upload. Other viewers can pick **Room** under CC.
- **Personal settings:** each viewer can change caption color, size, and timing without affecting anyone else. Burned-in subtitles are part of the picture and can't be changed. If a link option is missing, check **Link hosts** on the server; for older clients, try the host's address in a browser.

See [playback and subtitles](docs/playback.md) and [configuring trusted link hosts](docs/linux-server.md#allow-direct-video-links-optional).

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
