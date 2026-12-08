# Build plan
1. Define the architecture: a small self-hosted server holds invite-only rooms, temporary media, chat and the authoritative playback clock. Guests stream the movie; only the host picks a local file.
2. Build the client: original dark cinema UI, responsive layouts, keyboard-friendly controls, invitation sharing, shared controls, local audio, upload feedback and emoji chat.
3. Validate the server protocol and real browser experience with two independent sessions; measure the observed playback offset rather than promising frame-perfect delivery.
4. Publish MIT source, real screenshots, binaries, SHA-256 checksums and deployment instructions. Clients get the new UI after the server is updated. Include an explicit check for releases without allowing webpages to replace executables.

Future work: optional transcoding, readiness barriers for slow connections, signed server update bundles, and native client wrappers for mobile/desktop. No hosted service or commercial-stream integration is required for this first version.
