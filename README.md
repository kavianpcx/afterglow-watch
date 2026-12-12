# Lanowatch

**Watch a movie with friends from different homes.** One person runs the server. Everyone opens the same address. Play, pause and seeking stay in sync.

![Lanowatch screening room](docs/watch-room.webp)

## Host on Linux

Run as root on a Debian/Ubuntu x86-64 VPS with systemd. The start command asks which public HTTPS port to use. For automatic HTTPS, allow inbound TCP **80 and 443**. If you already have a trusted certificate and key, you can choose a different port and allow **only that TCP port**. Keep the private backend port off the firewall.

**1. Download once**

```bash
apt update && apt install -y git curl ca-certificates iproute2 util-linux openssl && \
git clone --depth=1 https://github.com/kavianpcx/lanowatch.git "$HOME/lanowatch-managed" && \
bash "$HOME/lanowatch-managed/scripts/setup-managed-https.sh" --download-only
```

**2. Start the server**

```bash
bash "$HOME/lanowatch-managed/scripts/setup-managed-https.sh"
```

1. Accept the detected public IP or enter your public IP or domain.
2. At **Public HTTPS TCP port**, press **Enter** for 443 or type your own free port. For a different port, enter the paths to the trusted certificate and matching private key when asked.
3. Choose **1 — Direct** (one room, no code; trusted users only) or **2 — Shared** (rooms with codes). Press **Enter** to skip link imports.
4. Leave the terminal open. Paste the entire **`CONNECT URL`** into **Server address** in the client, including the port if one is shown.

[Custom ports](docs/linux-server.md#custom-https-port-with-a-certificate) · [Existing proxies, upgrades and background service](docs/linux-server.md)

## Join and watch

1. Open a client below, paste the **`CONNECT URL`** into **Server address**, then select **Connect**. Or open the same URL in your browser.
2. **Direct:** No code. In a browser, select **Join watch party**. **Shared:** One person selects **Create room**; others select **Join room** and enter the room code separately.
3. Choose or drop a video, wait for **Video ready**, then press Play. Friends stream the movie without keeping a separate copy. In Shared, only the host and allowed contributors can add videos for the room.

## Install

| Device | Download |
| --- | --- |
| Windows x64 | [Setup EXE](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/Lanowatch-Setup-v0.2.1-windows-amd64.exe) · Optional desktop shortcut during setup |
| Linux x86-64 | [Desktop client archive](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.1/lanowatch-client-v0.3.1-linux-amd64.tar.gz) · Extract and run `Lanowatch-linux-x64/Lanowatch` |
| Mac with Apple silicon | [Lanowatch.app preview ZIP](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/lanowatch-macos-arm64-preview.zip) · Extract and open the app |
| Android | [Preview APK](https://github.com/kavianpcx/lanowatch/releases/download/v0.2.0/afterglow-client-v0.2.0-android-preview.apk) · Opens as **Afterglow Watch Preview** |
| iPhone, iPad and browser | Open the host’s HTTPS address. No download. |
| Linux VPS (x86-64) | [Server archive](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.3/lanowatch-server-v0.3.3-linux-amd64.tar.gz) · See [Host on Linux](#host-on-linux) |

On **iPhone or iPad**, open the room URL in Safari. To keep it on your Home Screen, use **Share → Add to Home Screen** and enable **Open as Web App** if offered. [Apple’s instructions](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/27/ios/27)

<details>
<summary>Checksums and preview notes</summary>

[Server v0.3.3 release](https://github.com/kavianpcx/lanowatch/releases/tag/v0.3.3) · [Server SHA-256](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.3/LANOWATCH-SHA256SUMS.txt) · [Linux desktop v0.3.1 SHA-256](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.1/LANOWATCH-SHA256SUMS.txt) · [Windows and Mac SHA-256](https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0/LANOWATCH-DESKTOP-SHA256SUMS.txt)

The Windows installer is not Authenticode-signed. The macOS preview is Apple silicon only and is not notarized. The Android preview still uses its original signing identity and opens as **Afterglow Watch Preview**. If your device blocks a preview, use the browser.

</details>

[Playback, links and subtitles](docs/playback.md) · [MIT License](LICENSE) © 2026 Kavian PCX
