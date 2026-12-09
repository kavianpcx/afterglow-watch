#!/usr/bin/env bash
# Prepare the published Lanowatch build. Caddy and firewall changes are always manual.
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: bash scripts/setup-server.sh [--ssh-test | --public-ip]' \
    '  Default: configure a public DNS hostname with HTTPS.' \
    '  --ssh-test: start a private loopback server without a domain or Caddy.' \
    '  --public-ip: configure a public IPv4 address with a trusted HTTPS certificate.'
}
mode=domain
if (($# > 1)); then usage >&2; exit 2; fi
case "${1:-}" in
  '') ;;
  --ssh-test) mode=ssh-test ;;
  --public-ip) mode=public-ip ;;
  -h|--help) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac

if [[ $(uname -s) != Linux || $(uname -m) != x86_64 || $EUID -eq 0 ]]; then
  printf '%s\n' 'Run this as your normal SSH user on a Linux x86-64 VPS (not with sudo).' >&2
  exit 1
fi
for tool in curl awk sha256sum tar cmp; do
  if ! command -v "$tool" >/dev/null; then
    printf 'Missing %s. On Debian/Ubuntu, run: sudo apt install -y curl ca-certificates tar coreutils diffutils gawk\n' "$tool" >&2
    exit 1
  fi
done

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
if [[ $mode == public-ip ]]; then
  printf '%s\n' 'Public IP mode requires a Caddy version that supports public IP certificates (2.11 or newer) and inbound TCP 80/443.' \
    'This script never changes packages, proxy files, or firewalls.'
  read -rp 'Public IPv4 address of this VPS (no scheme, port, or path): ' hostname
  if ! valid_public_ipv4 "$hostname"; then
    printf '%s\n' 'Enter the public IPv4 address assigned to your VPS, not a local address or full URL.' >&2
    exit 1
  fi
elif [[ $mode == domain ]]; then
  printf '%s\n' 'Before continuing: point your hostname at this VPS and allow TCP 80/443.' \
    'Caddy or an existing HTTPS proxy is required. This script never changes packages, proxy files, or firewalls.'
  read -rp 'Public hostname you control (no https://, port, or path): ' hostname
  hostname=${hostname,,}
  label='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
  if [[ ${#hostname} -gt 253 || ! $hostname =~ ^($label\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; then
    printf '%s\n' 'Enter a public DNS name (or use --public-ip for a public IPv4 address).' >&2
    exit 1
  fi
  case "$hostname" in
    example.com|*.example.com|example.org|*.example.org|example.net|*.example.net|*.example|*.localhost|*.local|*.test|*.invalid)
      printf '%s\n' 'Use your own hostname, not a documentation placeholder or local name.' >&2
      exit 1 ;;
  esac
fi

base=https://github.com/kavianpcx/lanowatch/releases/download/v0.3.0
archive=lanowatch-server-v0.3.0-linux-amd64.tar.gz
install_dir="$HOME/lanowatch-server"
mkdir -p -- "$install_dir"
temp=$(mktemp -d "$install_dir/.setup.XXXXXXXX")
trap 'rm -rf -- "$temp"' EXIT
(
  cd -- "$temp"
  curl --proto '=https' --proto-redir '=https' --retry 2 -fsSL -o "$archive" "$base/$archive"
  curl --proto '=https' --proto-redir '=https' --retry 2 -fsSL -o LANOWATCH-SHA256SUMS.txt "$base/LANOWATCH-SHA256SUMS.txt"
  awk -v file="$archive" '$2 == file { print }' LANOWATCH-SHA256SUMS.txt | sha256sum --strict -c -
  tar -xzf "$archive" -- ./lanowatch
  [[ -f lanowatch && ! -L lanowatch && -x lanowatch ]]
)
binary="$install_dir/lanowatch"
# Publish only if the destination does not exist. Don't overwrite a previous installation.
if ! ln -T -- "$temp/lanowatch" "$binary" 2>/dev/null; then
  if [[ ! -f $binary || -L $binary ]] || ! cmp -s -- "$temp/lanowatch" "$binary"; then
    printf 'Cannot install at %s without replacing an existing entry; back it up and update manually.\n' "$binary" >&2
    exit 1
  fi
fi
rm -rf -- "$temp"
trap - EXIT
printf 'Lanowatch %s is ready in %s.\n\n' "$("$binary" --version)" "$install_dir"

if [[ $mode == ssh-test ]]; then
  printf '%s\n' 'Private SSH test: the server listens only on 127.0.0.1:18080 in the VPS.' \
    'On your own computer, open a second terminal and run (replace SSH_USER and VPS_IP):' \
    '  ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:18080:127.0.0.1:18080 SSH_USER@VPS_IP' \
    'Then paste http://127.0.0.1:18080 into Server address. Do not send that URL to other people.' \
    'Keep both terminals open during the test.'
  exec "$binary" --listen 127.0.0.1:18080 --public-url http://127.0.0.1:18080 --interactive
fi

ip_tls=''
if [[ $mode == public-ip ]]; then
  ip_tls=$'    tls {\n        issuer acme {\n            dir https://acme-v02.api.letsencrypt.org/directory\n            profile shortlived\n        }\n    }\n'
  printf '%s\n' 'Use a publicly trusted certificate for the IP. Do not bypass certificate warnings.' \
    'For a standalone Caddy that cannot select an IP certificate for clients without SNI,' \
    "set default_sni $hostname in Caddy's existing global options block."
fi
cat <<EOF_PROXY
If you use Caddy, back up /etc/caddy/Caddyfile first (for example
sudo cp --backup=numbered /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak).
Run sudoedit /etc/caddy/Caddyfile and add this site without removing other sites.
If $hostname is already configured, edit that site instead of adding it twice:

$hostname {
${ip_tls}    reverse_proxy 127.0.0.1:8080
}

Validate and reload it:
  sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
  sudo systemctl enable --now caddy
  sudo systemctl reload caddy

For another HTTPS proxy, preserve Host and forward to 127.0.0.1:8080.
Do not expose port 8080. Open the public HTTPS address from another device
before sharing it. Type more then 2 in the running server for Shared room codes.
EOF_PROXY

read -rp 'Is your HTTPS proxy configured? Start Lanowatch in this terminal [y/N]: ' start || start=n
if [[ $start != [Yy] && $start != [Yy][Ee][Ss] ]]; then
  printf 'Server not started. To start after configuring HTTPS, run:\n'
  printf '  %q --listen 127.0.0.1:8080 --public-url %q --secure-cookies --interactive\n' "$binary" "https://$hostname"
  exit 0
fi
exec "$binary" --listen 127.0.0.1:8080 --public-url "https://$hostname" --secure-cookies --interactive
