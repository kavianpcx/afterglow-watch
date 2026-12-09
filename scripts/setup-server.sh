#!/usr/bin/env bash
# Prepare the published Lanowatch build. Caddy and firewall changes are always manual.
set -euo pipefail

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

printf '%s\n' 'Before continuing: point your hostname at this VPS and allow TCP 80/443.' \
  'Caddy or an existing HTTPS proxy is required. This script never changes packages, proxy files, or firewalls.'
read -rp 'Public hostname you control (no https://, port, or path): ' hostname
hostname=${hostname,,}
label='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
if [[ ${#hostname} -gt 253 || ! $hostname =~ ^($label\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; then
  printf '%s\n' 'Enter a public DNS name, not a URL, IP address, or single label.' >&2
  exit 1
fi
case "$hostname" in
  example.com|*.example.com|example.org|*.example.org|example.net|*.example.net|*.example|*.localhost|*.local|*.test|*.invalid)
    printf '%s\n' 'Use your own hostname, not a documentation placeholder or local name.' >&2
    exit 1 ;;
esac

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

cat <<EOF_PROXY
If you use Caddy, back up /etc/caddy/Caddyfile first (for example
sudo cp --backup=numbered /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak).
Run sudoedit /etc/caddy/Caddyfile and add this site without removing other sites.
If $hostname is already configured, edit that site instead of adding it twice:

$hostname {
    reverse_proxy 127.0.0.1:8080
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
