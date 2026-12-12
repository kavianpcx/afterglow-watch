# Linux server setup (Ubuntu/Debian, x86-64)

**Watching from two different homes?** Start with the [main README's VPS and HTTPS steps](../README.md#host-on-linux). Both clients enter the same publicly reachable HTTPS address printed by the server, not `localhost`.

You only set up the server on **one** computer. Friends install a client and paste that server's address into it. They do not need a copy of the film or the server binary. Only Shared mode requires a room code.

## 1. Download and unpack

For the guided VPS install, use the [two commands in the README](../README.md#host-on-linux). These leave the Lanowatch binary, Caddy archive, service account and certificate state on the VPS. If you already have a proxy, or just want a private test, use the appropriate manual path below instead.

For the manual examples, download the Linux **server** archive and its **Server SHA-256** file from the [release links](../README.md#install). Save both files to the same folder and run:

```bash
sha256sum --strict -c LANOWATCH-SHA256SUMS.txt
mkdir -p "$HOME/lanowatch-server"
tar -xzf lanowatch-server-v0.3.3-linux-amd64.tar.gz -C "$HOME/lanowatch-server"
cd "$HOME/lanowatch-server"
./lanowatch --version
```

Continue only if the checksum reports `OK` and the executable reports `0.3.3`. This is the Linux server package, not the Windows or Linux desktop client. If migrating an existing systemd service from the old `afterglow` filename, update its `ExecStart` to point to the extracted `lanowatch`. Clients can keep the same server URL.

### Private SSH test

On the VPS, skip the managed root install. From the extracted folder above, run a temporary server as an ordinary user:

```bash
./lanowatch --listen 127.0.0.1:18080 --public-url http://127.0.0.1:18080 --interactive
```

Keep it running. On the computer with the Lanowatch client, open a second terminal and replace `SSH_USER` and `VPS_IP` with your own SSH login and VPS address:

```bash
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:18080:127.0.0.1:18080 SSH_USER@VPS_IP
```

Paste **`http://127.0.0.1:18080`** into **Server address** and choose **Connect**. Type `more` on the VPS to switch modes after everyone leaves, or restart with `--room-mode shared`. Stop both processes with Ctrl+C when finished. No public Lanowatch port, system service or certificate is needed; this is a private test for a client with SSH access, not an address to send to guests.

## 2. Optional: try it on the server computer only

```bash
sudo apt update
sudo apt install ffmpeg
./lanowatch --listen 127.0.0.1:8080 --ffmpeg ffmpeg
```

Leave this terminal open. Paste `http://127.0.0.1:8080` into the client **on the same computer**. A friend on a different computer cannot use that address: it always means their own computer. Leave off `--ffmpeg ffmpeg` if you only need browser-compatible MP4/WebM files.

For remote viewers, copy the real HTTPS URL printed by the [public server setup](../README.md#host-on-linux), not the local example above.

## 3. Give friends a reachable HTTPS address

1. Point a DNS name you control to the server or put the server behind your organization's HTTPS/VPN gateway. Substitute your real hostname every time instead of `watch.example.com`.
2. Run an HTTPS proxy, for example [Caddy](https://caddyserver.com/docs/install), whose public hostname resolves to your server. Configure it to preserve the incoming `Host` as shown here:

   ```caddyfile
   watch.example.com {
       reverse_proxy 127.0.0.1:8080
   }
   ```

3. Start Lanowatch with the same hostname:

   ```bash
   ./lanowatch --listen 127.0.0.1:8080 \
     --public-url https://watch.example.com --secure-cookies --ffmpeg ffmpeg
   ```

4. Verify `https://watch.example.com` opens from another device. Copy that HTTPS URL into the client on each device. Keep the Go port private and only expose the TLS gateway. For longer uploads, configure reasonable body-size and time limits and sufficient quota-sized temporary disk space. Run both services without unnecessary privileges, keep FFmpeg patched, and use an HTTPS gateway with access rules or a VPN for trusted viewers.
5. The URL is an address, **not an access token**. Anyone who can reach the address may enter the default room unless access is restricted at the network/gateway. For separate invitation-code rooms, select Shared mode on the server.

No server is hosted for you. The software doesn't purchase a domain, set up DNS, or open firewall ports. Do not copy any loopback or example address to remote viewers.

### On a trusted Wi-Fi network without a domain

Find the Linux machine’s private IPv4 address with `hostname -I`. If it is `192.168.1.20`, for example:

```bash
./lanowatch --listen 0.0.0.0:8080 --public-url http://192.168.1.20:8080 --ffmpeg ffmpeg
```

Replace the example IP with yours. The server and both clients must be on the same trusted network so the clients can reach the server's private IP. Use the actual LAN address, not `127.0.0.1`. If `hostname -I` lists multiple addresses, use the IPv4 address of the interface connected to that network (not a container or VPN address). Allow TCP 8080 only from the trusted local network. Do not forward this cleartext port to the Internet.

1. On a second device, open the printed URL in a browser first. If it doesn't open, check the IP, the Linux firewall, and whether guest Wi-Fi isolates devices.
2. In the native client, paste exactly that URL, including `http://`, and select **Connect**. In the default Direct mode the screening room opens without a code.
3. Connect from another client with the same URL. Send a chat message to confirm both arrived in the same room.

## 4. In the client, in order

1. Install the Windows Setup EXE, extract and run the Linux client, or install the Android preview APK on an authorized device. The browser remains an alternative.
2. Open **Lanowatch** and paste the printed **Server URL**. Optionally enter a display name. Hit **Connect**. In Direct mode, the native app enters automatically with no code; in Shared mode, it shows **Create room** and **Join room**. The browser asks you to select **Join watch party** in Direct mode.
3. In Direct, anyone in the room can choose or drop a film. In Shared, the host or a contributor with media access can do it. Wait for **Video ready**, then press Play. If a browser or device blocks autoplay, tap the local play prompt.
4. Use **Copy server URL** to share the address of the server you're connected to. The server URL does not include a room code. In Shared, send the separate code as well.
5. Everyone can pause and seek for the room. Volume and mute are local; use the chat field, emoji menu and player as usual.

## Choose a room mode

**Direct** is the normal mode. Paste the printed URL in the client. Nobody needs a code, and every viewer can add video and room subtitles. Use Direct only for people you trust.

**Shared** is for multiple separate watch parties on one server. Before starting on Linux, you can select it with `--room-mode shared`:

```bash
./lanowatch --listen 127.0.0.1:8080 --room-mode shared --ffmpeg ffmpeg
```

Or launch the foreground server with its terminal menu available:

```bash
./lanowatch --listen 127.0.0.1:8080 --interactive --ffmpeg ffmpeg
```

Type `more` at the console and press Enter. Press **2** then Enter for **Shared** or **1** then Enter for **Direct**. A mode change is only allowed when there are no active rooms. The console prints the current mode and repeats the `CONNECT URL`; changing the mode does not alter that address. In a systemd service, omit `--interactive` and set `--room-mode` explicitly.

![Linux terminal showing the server room-mode menu and unchanged connection URL](linux-room-mode.webp)

In the native client, paste that URL and click **Connect**. On a shared server:

1. The host chooses **Create room** and copies the generated room code.
2. The host gives the friend both the **server URL** and the **room code**.
3. The friend enters the same server URL in their client, pastes the code, and chooses **Join room**. The code only applies to that server.
4. Playback, video and chat stay in that room. **Copy server URL** copies only the address; **Copy room code** copies the code shown next to it. Guests join as Observers. Under **Who’s here?**, the host can use **⋯** to allow or revoke video and room subtitle access or remove a guest’s current session.

“Shared” is not a public-access setting. People still need network access to the server, and an HTTPS proxy or trusted VPN is recommended. The room code is a secret for that room, not a server account.

## Allow direct video links (optional)

Video and subtitle link import are off by default. An operator can add exact hosts that they trust to serve files. This is separate from Direct/Shared room mode and does **not** make a server public. Keep your existing launch flags and append, for example:

```bash
--video-source-hosts media.your-domain.tld,files.your-domain.tld
```

Replace the example names with hosts you actually control or trust. Use only the hostnames, not `https://`, a path, wildcard, or port. Restart Lanowatch to apply the setting. The link needs to return the video itself or a UTF-8 SRT/WebVTT file over HTTPS without a redirect, login or browser cookie. Private/local addresses are not supported. The same respective size limits as uploads apply (512 KB for a shared subtitle). The server stores a temporary copy and can use disk space and outbound Internet bandwidth; viewers stream the prepared result from Lanowatch.

Before inviting friends, connect from a second device using the [printed HTTPS URL](../README.md#host-on-linux), try a small video link from one approved host, and verify Play/Pause on both devices. If uploads work but links don't, confirm the exact host is allowed and try a direct URL without a redirect. See the [player walkthrough](playback.md#watch-a-video-from-a-link).

## Formats and limits

Browser-compatible MP4/WebM can pass through without conversion. With [FFmpeg](https://ffmpeg.org/ffmpeg-formats.html) enabled, the server can convert selected additional video containers, subject to the installed decoders and input limits. It uses H.264/AAC MP4 for playback, not live conversion while the upload is still in progress. Corrupt files, encrypted or DRM-protected media, missing decoders and arbitrary file types are not supported. Conversion can take a while and consume server CPU and temporary disk.

This is single-server, in-memory room state. Stop the foreground server with Ctrl+C. Restarting it clears active rooms and chat. Check available disk space and test with a short file before a movie night.

## Troubleshoot a connection from another home

Open your own HTTPS hostname in a browser on the device that can't connect. You can also run this from outside the VPS, replacing the example host:

```bash
curl -fsS https://watch.example.com/api/config
```

- **DNS or certificate error:** Check the A/AAAA records and all inbound TCP 80/443 rules. On the VPS, run `sudo journalctl -u caddy -n 40 --no-pager` for certificate, proxy, and reachability errors.
- **HTTPS 502:** Check that Lanowatch is still running and listening on the same address Caddy proxies, normally `127.0.0.1:8080`.
- **Room code rejected:** Connect both clients to the exact same server URL; ask the host to copy the code from the active room. In Direct mode there is no code.
- **Video plays on one device only:** Try a short browser-compatible MP4/WebM and check the other player's autoplay prompt. Confirm playback from both devices before adding a full-length film.

## Keep the server running after SSH disconnects

Once the foreground test works, stop it with Ctrl+C. On Ubuntu/Debian with systemd, install a per-user service to run it without an open terminal. Run as the same non-root Linux user who unpacked the server. Replace `watch.example.com` with the hostname that already passed the HTTPS test.

```bash
mkdir -p "$HOME/.config/systemd/user"
cat > "$HOME/.config/systemd/user/lanowatch.service" <<'UNIT'
[Unit]
Description=Lanowatch watch-party server

[Service]
WorkingDirectory=%h/lanowatch-server
ExecStart=%h/lanowatch-server/lanowatch --listen 127.0.0.1:8080 --public-url https://watch.example.com --secure-cookies --room-mode direct
Restart=on-failure

[Install]
WantedBy=default.target
UNIT
sudo loginctl enable-linger "$USER"
systemctl --user daemon-reload
systemctl --user enable --now lanowatch
journalctl --user -u lanowatch -n 30 --no-pager
```

Copy the address after `CONNECT URL:` from that log. The service has no terminal for the `more` menu. To switch permanently, edit the unit to use `--room-mode shared`, then run `systemctl --user daemon-reload` and `systemctl --user restart lanowatch`. Restarting clears rooms and chat. If you use FFmpeg or approved link hosts, add the same tested flags to `ExecStart`. Use `systemctl --user disable --now lanowatch` to stop and disable this service.


## Upgrade or roll back the guided install

Download the new server without stopping the existing one:

```bash
git -C "$HOME/lanowatch-managed" fetch origin main && \
git -C "$HOME/lanowatch-managed" merge --ff-only FETCH_HEAD && \
bash "$HOME/lanowatch-managed/scripts/setup-managed-https.sh" --download-only
```

When the room is empty, stop the old server with **Ctrl+C** and run the [Start command](../README.md#host-on-linux). Existing clients keep the server URL. Active rooms and chat do not survive a server restart.

To return to 0.3.2, stop 0.3.3 and run these commands in Bash. This requires the previously downloaded 0.3.2 binary and keeps its original checksum checks:

```bash
git -C "$HOME/lanowatch-managed" fetch --depth=1 origin d0c7083ebbce1e95361c1100f400e5ff17a0866f
bash <(git -C "$HOME/lanowatch-managed" show FETCH_HEAD:scripts/setup-managed-https.sh)
```


### Custom HTTPS port with a certificate

Use the same [two commands in the README](../README.md#host-on-linux). Enter your
hostname or public IPv4, choose a free TCP port, and supply the full-chain PEM
and matching private-key PEM paths when prompted. The certificate must already
be trusted for that domain or IP. This mode does not request or renew a
certificate and does not use ports 80 or 443 unless you specifically selected
one of them. Restart the managed server after renewing its certificate.
Alternatively, set `LANOWATCH_TLS_CERT` and `LANOWATCH_TLS_KEY` before starting;
`host:port` input is also accepted.

For instance, on public TCP **9443** the client URL is
`https://watch.your-domain.tld:9443/`. Always copy the exact **`CONNECT URL`**.
Allow inbound TCP on the chosen port only. The backend listens on loopback,
normally 8080 (8081 when the chosen public port is 8080); do not open it to the
internet. If needed, set `LANOWATCH_BACKEND_PORT` to a free, different port.
If you do not have a certificate, use the standard automatic HTTPS mode on
80/443 or an existing trusted HTTPS proxy. Do not ignore certificate warnings.

### Custom HTTPS port with an existing proxy

Point your trusted HTTPS proxy at a private loopback port and preserve the Host
header, including the public port. On the VPS, as the normal SSH user, run:

```bash
LANOWATCH_BACKEND_PORT=18080 bash scripts/setup-server.sh
```

Enter the full HTTPS address with your public port, e.g.
`https://watch.your-domain.tld:9443/`. Allow that public port in your VPS
firewall and never expose the private backend port. The proxy must already have
a valid certificate for the domain or public IP.
