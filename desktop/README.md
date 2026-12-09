# Lanowatch desktop client

This Electron app opens its own resizable window with custom close, minimize,
maximize and restore buttons. Paste the server's printed `CONNECT URL`, enter
an optional display name and press **Connect**. The app enters the shared
screening directly. To switch addresses, use the button next to the server
address in the title bar. Take care to use a server you trust.

On Windows, the Setup EXE installs per user. In a portable Windows ZIP, keep
`Afterglow.exe` and the adjacent runtime files together. For Linux, extract the
entire desktop bundle and run `./Lanowatch` from its extracted directory. The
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
`out/Lanowatch-linux-x64/Lanowatch` and
`out/Lanowatch-win32-x64/Afterglow.exe`. The Windows executable keeps its existing filename for upgrade compatibility. Package the full directory, not the
launcher alone. The Windows NSIS installer is built from the Windows folder
using the definition under `../installer/`.

The native smoke uses a real v0.2.0 server; point `AG_TEST_SERVER` to an
isolated loopback server and `AG_TEST_DESKTOP` to the absolute path of the
packaged or installed executable. Run `npm run test:native` from this
directory. Linux tests require a graphical display, or Xvfb with a window
manager such as Openbox; for a bare Xvfb run use `AG_TEST_NO_WM=1` to skip
maximization, restoration and minimization only.

## macOS preview

Build on a Mac with Node.js 24 and Xcode command-line tools. Running
`npm run package:mac` builds an Apple silicon app in
`out/Lanowatch-darwin-arm64/Lanowatch.app`. For Intel, use
`npm run package:mac:intel` (outputs `out/Lanowatch-darwin-x64/Lanowatch.app`);
test it on an Intel Mac before distributing. The native application uses
the standard macOS app and edit menus, and closes its window without
quitting when you press the custom close button. Selecting its Dock icon
again reopens the launcher.

The preview is ad hoc signed, not Developer ID signed or notarized. The
macOS release policy can block opening a downloaded copy; the build makes
no notarization claim and does not change those protections.

To exercise the exact macOS bundle, point `AG_TEST_DESKTOP` to
`Lanowatch.app/Contents/MacOS/Lanowatch` and run the same native smoke.
For all platforms, optionally set `AG_TEST_SHARED_SERVER` to a separate
loopback server using `--room-mode shared`. The smoke then verifies
explicit room creation and visible room-code controls, in addition to
checking no-code entry on the Direct instance.
