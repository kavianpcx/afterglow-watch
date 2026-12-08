# Deployment and security

- The default bind is loopback-only. For remote use, run behind HTTPS, configure the proxy as described in the README and use secure cookies. This is a private-by-invitation project, not an anonymous public upload service. Put a VPN or access-controlled gateway in front of an Internet deployment.
- Keep invite URLs within the intended group. A room code is a bearer invitation, not an account or identity check. Never expose the temporary server media directory.
- Only share media you own or have permission to share. Streaming is not DRM; a participant can still capture the stream.
- Do not share browser storage, debug dumps, private URLs or reproduced chat. Report a suspected security issue through GitHub’s private vulnerability reporting if available; otherwise contact the maintainer privately.
