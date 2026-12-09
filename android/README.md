# Lanowatch for Android

Android 8 or later. This is a native launcher with the responsive Lanowatch room displayed inside an embedded Android WebView, not an external browser. Using an operator you trust, you can paste the printed server address and optionally choose a name. Start the server separately; the APK is a client.

- Enter the HTTPS server origin, e.g. `https://watch.example.com`, with no room code or URL path in the address field. A server in Shared mode asks for a room code separately or lets you create a room. If testing across a private LAN, use the computer's own LAN IPv4 address with the chosen port and explicitly accept the unencrypted HTTP warning. `127.0.0.1` on your phone refers to the phone itself, not the Linux computer. Keep local HTTP on networks you trust.
- Tap **Copy URL** in the top bar to copy only the server address, even on local HTTP. Use the server WebView to select a film. Android’s document chooser grants read access only to the one selected document. This app does not need a storage, camera, or microphone permission.
- The APK does not bypass invalid TLS certificates, and does not provide any native JavaScript bridge. Do not connect to a server you don't trust.
- The **Preview** APK is an installable test build named **Lanowatch Preview**. Its package ID is separate from the stable app. The preview signing key is disposable by default, so APKs signed with different preview keys do not update in place. Do not remove any installed app unless you understand what local data and preferences it will erase.

## Build and test

On Linux with Java 17+, Android SDK, `zip`, and Bash:

```bash
sdkmanager 'platforms;android-35' 'build-tools;35.0.0'
bash android/build.sh preview "$PWD/dist"
```

The build runs JVM URL policy tests, cross-compiles with D8, aligns the APK, verifies signature and launcher metadata, and writes `dist/lanowatch-client-v0.2.0-android-preview.apk`. It does not need Gradle or libraries from Maven after the Android SDK is installed.

With a booted emulator and Lanowatch listening on host loopback port 18124:

```bash
bash android/smoke.sh dist/lanowatch-client-v0.2.0-android-preview.apk 18124
```

For repeat preview upgrades, set `AFTERGLOW_ANDROID_PREVIEW_KEYSTORE` to an existing preview PKCS12 keystore (alias afterglowpreview, conventional preview password). Keep it out of the repo. For production, `bash android/build.sh release "$PWD/dist"` requires `AFTERGLOW_ANDROID_KEYSTORE`, `AFTERGLOW_ANDROID_KEY_ALIAS`, `AFTERGLOW_ANDROID_KEYSTORE_PASSWORD`, `AFTERGLOW_ANDROID_KEY_PASSWORD`, and the separately pinned `AFTERGLOW_ANDROID_CERT_SHA256`. Set these securely, never commit them. Only ship a production APK signed with the same maintainer-owned release certificate across updates.

### Regression against the exact published preview

The v0.2.0 APK is compatible with a server supporting Direct and Shared modes; there is no need to uninstall or re-sign it to test the updated server. Run two **disposable** local server processes, one with `--room-mode direct --listen 127.0.0.1:18124` and one with `--room-mode shared --listen 127.0.0.1:18125`. Run the following against a booted emulator, not a physical device:

```bash
bash android/smoke-modes.sh afterglow-client-v0.2.0-android-preview.apk 18124 18125
```

The smoke uses the old Afterglow Watch preview APK and pins its published checksum, installs it unchanged, and checks both mode flows through the normal native launcher. An independent HTTP client uses the Android-visible Shared code to join and send chat, then a fresh Android profile joins the same room through the APK’s code-entry form. Optionally add an H.264/AAC MP4 generated from the project’s demo fixture as the fourth argument; with that file the smoke also checks the actual decoder and shared play/pause flow in Direct mode. The test clears only the Lanowatch preview data on the disposable emulator.
