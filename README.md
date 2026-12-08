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

## Start a movie night

1. **Start the server.** Follow the [illustrated Linux setup](docs/linux-server.md), including the exact terminal commands and where to find the URL.
2. **Connect from the app.** In the native client paste the **Server URL** from the terminal (such as your real `https://watch.example.com`). Add an optional display name and click **Connect** to open the default room automatically. It needs no separate code. From a browser, open the URL directly and choose **Connect**.
3. **Invite your friends.** **Copy server URL** copies the address they paste into their client. Protect the server with a private network or access-controlled HTTPS gateway if you don't want arbitrary visitors. An optional private room still uses its own invite.
4. **Add a film and press Play.** The first attendee in the default room is its host. Wait while the file uploads and, if necessary, converts. Everyone in the room can play, pause, seek and chat.

`http://127.0.0.1:8080` works only on the computer running the server. Forwarding or VPN access and valid HTTPS are the operator's responsibility for remote viewers. No hosted relay is bundled.

![Native desktop client with custom window controls and Server URL entry](docs/desktop-connect.webp)

[Mobile room screenshot](docs/watch-mobile.webp) · [Browser lobby screenshot](docs/lobby.webp)

## Choose the server’s room mode

- **Direct** (default): paste the server address and enter its shared screening automatically. No room code.
- **Shared server** (multi-room): paste the same server address, then choose **Create room** or **Join with code**. Send a friend the server URL and the code for your room. Separate rooms do not share playback, chat, or uploads.

Set `--room-mode shared` when starting Linux, or add `--interactive` and type `more` in the running server's terminal to choose a mode. The menu will not switch modes while viewers are active. Changing room mode does not change the listening address, add a public hostname, or make the server accessible on the Internet. See [the step-by-step server guide](docs/linux-server.md#choose-a-room-mode).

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
