#!/usr/bin/env bash
# Prepare the published Lanowatch build. Caddy and firewall changes are always manual.
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: bash scripts/setup-server.sh [--download-only | --ssh-test | --public-ip]' \
    '  Default: enter a public HTTPS URL (DNS name or public IPv4).' \
    '  --download-only: install and verify the server, without prompting or starting it.' \
    '  --ssh-test: start a private loopback server without a domain or Caddy.' \
    '  --public-ip: configure a public IPv4 address with a trusted HTTPS certificate.'
}
mode=public
if (($# > 1)); then usage >&2; exit 2; fi
case "${1:-}" in
  '') ;;
  --download-only) mode=download-only ;;
  --ssh-test) mode=ssh-test ;;
  --public-ip) mode=public-ip ;;
  -h|--help) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac

if [[ $(uname -s) != Linux || $(uname -m) != x86_64 || $EUID -eq 0 ]]; then
  printf '%s\n' 'Run this as your normal SSH user on a Linux x86-64 VPS (not with sudo).' >&2
  exit 1
fi
for tool in curl awk sha256sum tar; do
  if ! command -v "$tool" >/dev/null; then
    printf 'Missing %s. On Debian/Ubuntu, run: sudo apt install -y curl ca-certificates tar coreutils gawk\n' "$tool" >&2
    exit 1
  fi
done

valid_port() {
  [[ $1 =~ ^[1-9][0-9]{0,4}$ ]] && (( $1 <= 65535 ))
}
parse_authority() {
  authority=${1,,}
  authority=${authority#https://}
  authority=${authority%/}
  hostname=${authority%%:*}
  public_port=443
  if [[ $authority == *:* ]]; then
    public_port=${authority#*:}
    valid_port "$public_port" || { printf '%s\n' 'Port must be between 1 and 65535.' >&2; exit 1; }
  fi
  if [[ $public_port == 443 ]]; then authority=$hostname; fi
  backend_port=${LANOWATCH_BACKEND_PORT:-8080}
  valid_port "$backend_port" || { printf '%s\n' 'LANOWATCH_BACKEND_PORT must be between 1 and 65535.' >&2; exit 1; }
}

valid_public_ipv4() {
  [[ $1 =~ ^(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})$ ]] || return 1
  local a=${BASH_REMATCH[1]} b=${BASH_REMATCH[2]} c=${BASH_REMATCH[3]} d=${BASH_REMATCH[4]}
  ((a > 0 && a < 224 && b <= 255 && c <= 255 && d <= 255)) || return 1
  ! ((a == 10 || a == 127 || (a == 100 && b >= 64 && b <= 127) ||
      (a == 169 && b == 254) || (a == 172 && b >= 16 && b <= 31) ||
      (a == 192 && b == 168) || (a == 192 && b == 0 && (c == 0 || c == 2)) ||
      (a == 198 && (b == 18 || b == 19 || (b == 51 && c == 100))) ||
      (a == 203 && b == 0 && c == 113)))
}
if [[ $mode != ssh-test && $mode != download-only ]]; then
  read -rp 'Public HTTPS URL for this VPS (example: https://watch.your-domain.tld/): ' entered
  parse_authority "$entered"
  if valid_public_ipv4 "$hostname"; then
    mode=public-ip
  else
    label='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
    normalized=${hostname,,}
    if [[ $mode == public-ip || ${#hostname} -gt 253 || ! $normalized =~ ^($label\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; then
      printf '%s\n' 'Enter an HTTPS origin for your public DNS name or IPv4 address (no credentials, path, or query).' >&2
      exit 1
    fi
    case "$normalized" in
      example.com|*.example.com|example.org|*.example.org|example.net|*.example.net|*.example|*.localhost|*.local|*.test|*.invalid)
        printf '%s\n' 'Use your own hostname, not a documentation placeholder or local name.' >&2
        exit 1 ;;
    esac
  fi
  public_url="https://$authority/"
fi

base=https://github.com/kavianpcx/lanowatch/releases/download/v0.3.3
archive=lanowatch-server-v0.3.3-linux-amd64.tar.gz
install_dir="$HOME/lanowatch-server-0.3.3"
binary="$install_dir/lanowatch"
# SHA-256 of ./lanowatch inside the official v0.3.3 archive above.
# Update these together when pinning a different server package.
binary_sha=9c61e47882f498fd8dd472fbe18f0bc9b925e299f3ad57024e40e4ed980d27fd
verify_binary() {
  local sum
  [[ -f $1 && ! -L $1 && -x $1 ]] || return 1
  sum=$(sha256sum < "$1") || return 1
  [[ ${sum%% *} == "$binary_sha" ]]
}
if [[ ! -e $binary && ! -L $binary ]]; then
  mkdir -p -- "$install_dir"
  temp=$(mktemp -d "$install_dir/.setup.XXXXXXXX")
  trap 'rm -rf -- "$temp"' EXIT
  (
    cd -- "$temp"
    curl --proto '=https' --proto-redir '=https' --retry 2 -fsSL -o "$archive" "$base/$archive"
    curl --proto '=https' --proto-redir '=https' --retry 2 -fsSL -o LANOWATCH-SHA256SUMS.txt "$base/LANOWATCH-SHA256SUMS.txt"
    awk -v file="$archive" '$2 == file { print }' LANOWATCH-SHA256SUMS.txt | sha256sum --strict -c -
    tar -xzf "$archive" -- ./lanowatch
    verify_binary ./lanowatch
  )
  # A concurrent setup may have created the file first; never overwrite it.
  ln -T -- "$temp/lanowatch" "$binary" 2>/dev/null || true
  rm -rf -- "$temp"
  trap - EXIT
fi
if ! verify_binary "$binary"; then
  printf 'Cannot verify %s; it was not overwritten. Back it up and run setup again.\n' "$binary" >&2
  exit 1
fi
printf 'Lanowatch %s is ready in %s.\n\n' "$("$binary" --version)" "$install_dir"
if [[ $mode == download-only ]]; then
  printf '%s\n' 'Download verified. Start setup with: bash scripts/setup-server.sh'
  exit 0
fi

if [[ $mode == ssh-test ]]; then
  printf '%s\n' 'Private SSH test: the server listens only on 127.0.0.1:18080 in the VPS.' \
    'On your own computer, open a second terminal and run (replace SSH_USER and VPS_IP):' \
    '  ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:18080:127.0.0.1:18080 SSH_USER@VPS_IP' \
    'Then paste http://127.0.0.1:18080 into Server address. Do not send that URL to other people.' \
    'Keep both terminals open during the test.'
  exec "$binary" --listen 127.0.0.1:18080 --public-url http://127.0.0.1:18080 --interactive
fi

# Verify HTTPS transport, not HTTP status: a proxy pointing to an offline
# Lanowatch commonly returns 502. Do not follow redirects or ignore bad TLS.
public_config() {
  curl --proto '=https' --connect-timeout 4 --max-time 8 --max-filesize 32768 -sS "${public_url}api/config"
}
if public_config >/dev/null 2>&1; then
  printf '%s\n' '1  Direct: one room, connect with the URL only (default)' \
    '2  Shared: create and join separate rooms with codes'
  read -rp 'Room mode [1/2, default 1]: ' option || option=''
  case "$option" in
    ''|1) room_mode=direct ;;
    2) room_mode=shared ;;
    *) printf '%s\n' 'Enter 1 for Direct or 2 for Shared.' >&2; exit 1 ;;
  esac
  # The foreground process keeps stdin for the `more` settings menu. This
  # bounded observer checks both ends after the listener opens.
  (
    for attempt in 1 2 3 4 5; do
      if local_config=$(curl --noproxy '*' --proto '=http' --connect-timeout 1 --max-time 2 --max-filesize 32768 -fsS \
          -H "Host: $authority" "http://127.0.0.1:$backend_port/api/config" 2>/dev/null) &&
        [[ $local_config == *'"roomMode":"'"$room_mode"'"'* && $local_config == *'"serverURL":"'"$public_url"'"'* ]]; then
        if remote_config=$(public_config 2>/dev/null) && [[ $remote_config == "$local_config" ]]; then
          printf 'HTTPS connection verified: %s\n' "$public_url"
          exit 0
        fi
        break
      fi
      sleep 1
    done
    printf '%s\n' 'Could not verify Lanowatch at that URL from the VPS. Test it from another network before sharing it.' \
      "If it does not open there, verify that your HTTPS proxy preserves Host and forwards to 127.0.0.1:$backend_port." >&2
  ) &
  exec "$binary" --listen "127.0.0.1:$backend_port" --public-url "$public_url" --secure-cookies --room-mode "$room_mode" --interactive
fi

printf '%s\n' 'Trusted HTTPS is not reachable from this VPS yet. Lanowatch was not started.' \
  'If a proxy is already set up, check its certificate and test the address from another network.' \
  'This script never edits proxy files or firewalls.'

if [[ $public_port != 443 ]]; then
  printf 'Configure HTTPS on TCP %s with a trusted certificate for %s; preserve Host and forward to 127.0.0.1:%s.\n' "$public_port" "$hostname" "$backend_port"
  printf '%s\n' 'Alternatively, use setup-managed-https.sh with LANOWATCH_TLS_CERT and LANOWATCH_TLS_KEY.'
  exit 1
fi
ip_tls=''
if [[ $mode == public-ip ]]; then
  ip_tls=$'    tls {\n        issuer acme {\n            dir https://acme-v02.api.letsencrypt.org/directory\n            profile shortlived\n        }\n    }\n'
  printf '%s\n' 'For a public IPv4 certificate use Caddy 2.11 or newer. Do not bypass certificate warnings.' \
    'For a standalone Caddy that cannot select an IP certificate for clients without SNI,' \
    "set default_sni $hostname in Caddy's existing global options block."
fi
cat <<EOF_PROXY
For host-installed Caddy, back up /etc/caddy/Caddyfile first (for example
sudo cp --backup=numbered /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak).
Run sudoedit /etc/caddy/Caddyfile and add this site without removing other sites.
If $hostname is already configured, edit that site instead of adding it twice:

$hostname {
${ip_tls}    reverse_proxy 127.0.0.1:$backend_port
}

Validate and reload it:
  sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
  sudo systemctl enable --now caddy
  sudo systemctl reload caddy

For another HTTPS proxy, preserve Host and forward to Lanowatch on its private
interface. A proxy in a container cannot reach a host process at 127.0.0.1.
Do not start a second proxy on ports already in use or expose the private backend port.
Rerun this setup after HTTPS is ready. A 502 before Lanowatch starts is normal.
EOF_PROXY
printf '%s\n' 'If your HTTPS proxy is reachable from outside but not from this VPS,' \
  'start the loopback server manually and verify the HTTPS address from another network:'
printf '  %q --listen 127.0.0.1:%s --public-url %q --secure-cookies --room-mode direct --interactive\n' "$binary" "$backend_port" "$public_url"
exit 1
