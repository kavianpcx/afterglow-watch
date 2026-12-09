# Deployment and security

- The default bind is loopback-only. For remote use, run behind HTTPS, configure the proxy as described in the [Linux setup](docs/linux-server.md) and enable secure cookies. This is not an anonymous public upload service. Use a VPN or access-controlled gateway.
- The direct **server URL** is not a secret. Anyone who can reach an enabled direct room can connect. A separate private-room invitation code is a bearer invitation, not a user account or identity check. Never expose the temporary server media directory.
- Enable FFmpeg only when you need additional codecs. Keep the installed version patched, keep untrusted uploads out of the service, and run in a low-privilege environment with bounded private disk and CPU. Do not give the service broad filesystem permissions.
- Direct video and subtitle link import are off unless the operator configures `--video-source-hosts`. Allow only exact HTTPS origins that you trust to serve files; do not allow arbitrary third-party hosts. Keep outbound access restricted where possible, and never paste URLs containing credentials or secrets you are not allowed to share. The server fetches eligible links and serves the prepared video from its own origin.
- Only share media you own or have permission to share. Streaming is not DRM; a participant can still capture the stream.
- Do not share browser storage, debug dumps, private URLs or reproduced chat. Report suspected security issues through GitHub’s private vulnerability reporting if available; otherwise contact the maintainer privately.

Shared subtitle files are optional and tied to the current film in that room. They are stored temporarily in memory. Selecting a subtitle file in CC stays local unless the viewer explicitly chooses **Share with room**. A viewer can also choose to import a direct link from a server-approved host. A linked track is shared in the room without disclosing its source URL.
