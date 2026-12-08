# Afterglow Watch for Android

Android 8 or later. This is a native launcher with the responsive Afterglow room displayed inside an embedded Android WebView, not an external browser. Using an operator you trust, you can paste the printed server address and optionally choose a name. Start the server separately; the APK is a client.

- Enter the HTTPS server origin, e.g. `https://watch.example.com`, with no room code or URL path in the address field. A server in Shared mode asks for a room code separately or lets you create a room. If testing across a private LAN, use the computer's own LAN IPv4 address with the chosen port and explicitly accept the unencrypted HTTP warning. `127.0.0.1` on your phone refers to the phone itself, not the Linux computer. Keep local HTTP on networks you trust.
- Tap **Copy URL** in the top bar to copy only the server address, even on local HTTP. Use the server WebView to select a film. Android’s document chooser grants read access only to the one selected document. This app does not need a storage, camera, or microphone permission.
- The APK does not bypass invalid TLS certificates, and does not provide any native JavaScript bridge. Do not connect to a server you don't trust.
- The **Preview** APK is an installable test build named **Afterglow Watch Preview**. Its package ID is separate from the stable app. The preview signing key is disposable by default, so APKs signed with different preview keys do not update in place. Do not remove any installed app unless you understand what local data and preferences it will erase.

## Build and test

On Linux with Java 17+, Android SDK, `zip`, and Bash:

```bash
sdkmanager 'platforms;android-35' 'build-tools;35.0.0'
bash android/build.sh preview "$PWD/dist"
```

The build runs JVM URL policy tests, cross-compiles with D8, aligns the APK, verifies signature and launcher metadata, and writes `dist/afterglow-client-v0.2.0-android-preview.apk`. It does not need Gradle or libraries from Maven after the Android SDK is installed.

With a booted emulator and Afterglow listening on host loopback port 18124:

```bash
bash android/smoke.sh dist/afterglow-client-v0.2.0-android-preview.apk 18124
```

For repeat preview upgrades, set `AFTERGLOW_ANDROID_PREVIEW_KEYSTORE` to an existing preview PKCS12 keystore (alias afterglowpreview, conventional preview password). Keep it out of the repo. For production, `bash android/build.sh release "$PWD/dist"` requires `AFTERGLOW_ANDROID_KEYSTORE`, `AFTERGLOW_ANDROID_KEY_ALIAS`, `AFTERGLOW_ANDROID_KEYSTORE_PASSWORD`, `AFTERGLOW_ANDROID_KEY_PASSWORD`, and the separately pinned `AFTERGLOW_ANDROID_CERT_SHA256`. Set these securely, never commit them. Only ship a production APK signed with the same maintainer-owned release certificate across updates.
