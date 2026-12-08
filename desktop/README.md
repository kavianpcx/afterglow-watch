# Afterglow desktop client

This Electron app opens its own resizable window with custom close, minimize,
maximize and restore buttons. Paste the server's printed `CONNECT URL`, enter
an optional display name and press **Connect**. The app enters the shared
screening directly. To switch addresses, use the button next to the server
address in the title bar. Take care to use a server you trust.

On Windows, the Setup EXE installs per user. In a portable Windows ZIP, keep
`Afterglow.exe` and the adjacent runtime files together. For Linux, extract the
entire desktop bundle and run `./Afterglow` from its extracted directory. The
desktop executable is a **client**; run the separately released Go server if
you're hosting. Build scripts support x64.

The app accepts Internet servers over HTTPS and explicit local/private IPv4
or localhost addresses over HTTP. It doesn't accept invalid TLS certificates,
credentials embedded in URLs, or external popup windows. The local title bar
and the server-rendered room run in separate renderers. Only the local bar has
a minimal Electron bridge for window actions and address entry. The app
doesn't give server websites access to that bridge, native Node APIs, or
unrestricted device permissions.

## Development

Requires Node.js 24 (minimum 22.12) and npm:

```sh
npm ci
npm test
npm run start
npm run package:linux
```

On Windows use `npm run package:win`. The output paths are
`out/Afterglow-linux-x64/Afterglow` and
`out/Afterglow-win32-x64/Afterglow.exe`. Package the full directory, not the
launcher alone. The Windows NSIS installer is built from the Windows folder
using the definition under `../installer/`.

The native smoke uses a real v0.2.0 server; point `AG_TEST_SERVER` to an
isolated loopback server and `AG_TEST_DESKTOP` to the absolute path of the
packaged or installed executable. Run `npm run test:native` from this
directory. Linux tests require a graphical display, or Xvfb with a window
manager such as Openbox; for a bare Xvfb run use `AG_TEST_NO_WM=1` to skip
maximization, restoration and minimization only.
