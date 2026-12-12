#!/usr/bin/env bash
# Optional managed HTTPS for a fresh Linux VPS. It never edits an existing proxy.
set -euo pipefail

readonly service_user=lanowatch-svc unit=lanowatch-managed-https.service
readonly install_dir=/opt/lanowatch-managed-0.3.3 state_dir=/var/lib/lanowatch-managed-https
readonly caddy_version=2.11.9
readonly caddy_archive_sha=5b8cb7faf8726a2028ad96a66e54e6e81e8f361bc6175e5d22bbd997cc5177fb
readonly lanowatch_sha=9c61e47882f498fd8dd472fbe18f0bc9b925e299f3ad57024e40e4ed980d27fd

die() { printf '%s\n' "$*" >&2; exit 1; }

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
  # A caller's explicit backend override is never changed. If the chosen
  # public port is the private default, move the default off that port.
  if [[ -z ${LANOWATCH_BACKEND_PORT:-} && $public_port == 8080 ]]; then backend_port=8081; fi
  valid_port "$backend_port" || die 'LANOWATCH_BACKEND_PORT must be between 1 and 65535.'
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

detect_public_ipv4() {
  # Kernel route lookup only: no packets or requests to an IP discovery site.
  local route candidate
  route=$(ip -4 route get 1.1.1.1 2>/dev/null) || return 1
  candidate=$(awk 'NR == 1 {for (i=1; i<NF; i++) if ($i=="src") {print $(i+1); exit}}' <<< "$route")
  valid_public_ipv4 "$candidate" || return 1
  printf '%s\n' "$candidate"
}

select_tls() {
  local prompt=${1:-no}
  static_tls=0
  if [[ $public_port != 443 && $prompt == yes ]]; then
    printf 'TCP %s uses an existing trusted HTTPS certificate; automatic issuance is not attempted.\n' "$public_port"
    if [[ -z ${LANOWATCH_TLS_CERT:-} ]]; then
      read -rp 'Trusted certificate full-chain PEM path: ' LANOWATCH_TLS_CERT || die 'No certificate path entered.'
    fi
    if [[ -z ${LANOWATCH_TLS_KEY:-} ]]; then
      read -rp 'Matching private-key PEM path (path only, not key contents): ' LANOWATCH_TLS_KEY || die 'No key path entered.'
    fi
  fi
  if [[ -n ${LANOWATCH_TLS_CERT:-} && -n ${LANOWATCH_TLS_KEY:-} ]]; then
    static_tls=1
  elif [[ $public_port != 443 || -n ${LANOWATCH_TLS_CERT:-} || -n ${LANOWATCH_TLS_KEY:-} ]]; then
    die 'Provide both a trusted certificate full-chain path and its matching private-key path (LANOWATCH_TLS_CERT and LANOWATCH_TLS_KEY).'
  fi
  [[ $backend_port != "$public_port" && ( $static_tls == 1 || $backend_port != 80 ) ]] ||
    die 'The private backend and public HTTPS proxy must use different ports.'
}

parse_host() {
  local label='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
  parse_authority "$1"
  host=$hostname
  is_ip=0
  if valid_public_ipv4 "$host"; then
    is_ip=1
    return
  fi
  [[ ${#host} -le 253 && $host =~ ^($label\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$ ]] ||
    die 'Enter your public IPv4 or real domain. No http://, path, or credentials.'
  case "$host" in
    example.com|*.example.com|example.org|*.example.org|example.net|*.example.net|*.example|*.localhost|*.local|*.test|*.invalid)
      die 'Use your own domain or public IPv4, not a local name or an example.' ;;
  esac
}

write_caddyfile() {
  printf '{\n\tadmin off\n\tskip_install_trust\n\tservers {\n\t\tprotocols h1 h2\n\t}\n'
  if ((is_ip)); then printf '\tdefault_sni %s\n' "$host"; fi
  if ((static_tls)); then printf '\tauto_https off\n'; fi
  printf '}\n\nhttps://%s {\n' "$authority"
  if ((static_tls)); then
    printf '\ttls "%s/tls.crt" "%s/tls.key"\n' "${runtime:-/run/lanowatch-cert}" "${runtime:-/run/lanowatch-cert}"
  elif ((is_ip)); then
    printf '\ttls {\n\t\tissuer acme {\n\t\t\tdir https://acme-v02.api.letsencrypt.org/directory\n\t\t\tprofile shortlived\n\t\t}\n\t}\n'
  fi
  printf '\treverse_proxy 127.0.0.1:%s\n}\n' "$backend_port"
}

prompt_setup() {
  local detected entered address port option label entry
  local -a entries
  detected=$(detect_public_ipv4) || detected=''
  if [[ -n $detected ]]; then
    read -rp "Public address [$detected; Enter to use it]: " entered || die 'No address entered.'
    entered=${entered:-$detected}
  else
    read -rp 'Public address (IPv4 from your VPS panel, or your domain): ' entered || die 'No address entered.'
  fi
  # Preserve existing host:port input; otherwise choose the port separately.
  address=${entered,,}
  address=${address#https://}
  address=${address%/}
  parse_host "$entered"
  if [[ $address != *:* ]]; then
    read -rp 'Public HTTPS TCP port [443; Enter for standard HTTPS]: ' port || die 'No port choice entered.'
    if [[ -n $port ]]; then
      valid_port "$port" || die 'Public HTTPS TCP port must be between 1 and 65535.'
      parse_host "$host:$port"
    fi
  fi
  select_tls yes
  public_url="https://$authority/"
  printf 'Connection URL: %s\n' "$public_url"
  printf '%s\n' '1  Direct: URL only; anyone who can reach it can join.' '2  Shared: separate rooms with invite codes.'
  read -rp 'Room mode [1/2, default 1]: ' option || option=''
  case "$option" in ''|1) room_mode=direct ;; 2) room_mode=shared ;; *) die 'Choose 1 or 2.' ;; esac

  printf '%s\n' 'Optional: allow direct video/subtitle links from exact hostnames you trust.'
  read -rp 'Trusted link hosts, comma-separated (Enter to skip): ' source_hosts || source_hosts=''
  if [[ -n $source_hosts ]]; then
    # Scope only: the server still validates DNS, TLS and every source.
    source_hosts=${source_hosts,,}
    if [[ $source_hosts == ,* || $source_hosts == *, || $source_hosts == *,,* ]]; then
      die 'Enter comma-separated hostnames with no empty entries.'
    fi
    IFS=, read -ra entries <<< "$source_hosts"
    label='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
    for entry in "${entries[@]}"; do
      [[ ${#entry} -le 253 && $entry =~ ^($label\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$ ]] ||
        die 'Enter exact DNS hostnames only, without https://, path, wildcard, or port.'
      case "$entry" in
        *.local|*.localhost|*.internal|*.home.arpa|*.onion|*.invalid)
          die 'Local hostnames are not allowed for link import.' ;;
      esac
    done
  fi
}

# Read-only config preview, also used to test the emitted Caddyfile.
if [[ ${1:-} == --print-caddyfile && $# -eq 2 ]]; then
  parse_host "$2"
  select_tls
  write_caddyfile
  exit
fi
if [[ ${1:-} == --print-detected-ip && $# -eq 1 ]]; then
  detect_public_ipv4 || die 'No public IPv4 was detected; enter it manually.'
  exit
fi
if [[ ${1:-} == --print-plan && $# -eq 1 ]]; then
  prompt_setup
  printf 'Address: %s\nMode: %s\nLink hosts: %s\nPrivate backend: 127.0.0.1:%s\n' "$public_url" "$room_mode" "${source_hosts:-off}" "$backend_port"
  exit
fi
if [[ ${1:-} == --help && $# -eq 1 ]]; then
  printf '%s\n' 'Usage: bash scripts/setup-managed-https.sh [--download-only]' \
    'Default: use TCP 80 and 443 to obtain a trusted certificate automatically.' \
    'Custom HTTPS: choose any available TCP port. Enter the trusted certificate and key paths when asked (or set LANOWATCH_TLS_CERT and LANOWATCH_TLS_KEY).' \
    'Optional: set LANOWATCH_BACKEND_PORT to a free private loopback port (default 8080, or 8081 when the public port is 8080).'
  exit
fi
mode=${1:-start}
[[ $# -le 1 && ( $mode == --download-only || $mode == start ) ]] || die 'Use --help for setup options.'
[[ $EUID -eq 0 && $(uname -s) == Linux && $(uname -m) == x86_64 ]] ||
  die 'Run this helper as root on a Linux x86-64 VPS.'
for tool in curl sha256sum tar flock; do
  command -v "$tool" >/dev/null || die "Missing $tool. On Debian/Ubuntu, install: apt install -y curl ca-certificates util-linux"
done
umask 022
[[ ! -L "$install_dir" ]] || die 'Refusing to use a symlinked installation directory.'
if [[ ! -e "$install_dir" ]]; then
  [[ $mode == --download-only ]] || die 'Run bash scripts/setup-managed-https.sh --download-only first.'
  install -d -m 755 "$install_dir"
fi
[[ -d "$install_dir" ]] || die 'Installation path is not a directory.'
[[ $(stat -c '%u:%a' "$install_dir") == 0:755 ]] || die 'Installation directory must be owned by root with mode 0755.'
exec 9>"$install_dir/.lock"
flock -n 9 || die 'A Lanowatch managed setup is already running.'

download() { curl --proto '=https' --proto-redir '=https' --retry 2 -fsSL --max-time 120 -o "$2" "$1"; }
check_hash() { [[ -f $1 && ! -L $1 ]] && printf '%s  %s\n' "$2" "$1" | sha256sum --strict -c --status; }
caddy_archive="caddy_${caddy_version}_linux_amd64.tar.gz"
if [[ $mode == --download-only ]]; then
  temp=$(mktemp -d "$install_dir/.download.XXXXXXXX")
  trap 'rm -rf -- "$temp"' EXIT
  if [[ ! -e "$install_dir/lanowatch" && ! -L "$install_dir/lanowatch" ]]; then
    download https://github.com/kavianpcx/lanowatch/releases/download/v0.3.3/lanowatch-server-v0.3.3-linux-amd64.tar.gz "$temp/lanowatch.tar.gz"
    tar -xOzf "$temp/lanowatch.tar.gz" ./lanowatch > "$temp/lanowatch"
    check_hash "$temp/lanowatch" "$lanowatch_sha" || die 'The Lanowatch binary did not match its pinned checksum.'
    install -m 755 "$temp/lanowatch" "$install_dir/lanowatch"
  fi
  if [[ ! -e "$install_dir/$caddy_archive" && ! -L "$install_dir/$caddy_archive" ]]; then
    download "https://github.com/caddyserver/caddy/releases/download/v$caddy_version/$caddy_archive" "$temp/$caddy_archive"
    check_hash "$temp/$caddy_archive" "$caddy_archive_sha" || die 'The Caddy download did not match its pinned checksum.'
    install -m 644 "$temp/$caddy_archive" "$install_dir/$caddy_archive"
  fi
  check_hash "$install_dir/lanowatch" "$lanowatch_sha" || die 'The installed Lanowatch binary could not be verified.'
  check_hash "$install_dir/$caddy_archive" "$caddy_archive_sha" || die 'The installed Caddy archive could not be verified.'
  printf 'Download verified. Start with: bash scripts/setup-managed-https.sh\n'
  exit
fi

check_hash "$install_dir/lanowatch" "$lanowatch_sha" &&
check_hash "$install_dir/$caddy_archive" "$caddy_archive_sha" ||
  die 'Run bash scripts/setup-managed-https.sh --download-only first. Existing files will not be overwritten.'
command -v ss >/dev/null || die 'Install iproute2 first: apt install -y iproute2'
[[ -d /run/systemd/system ]] || die 'Managed HTTPS needs systemd. Use setup-server.sh with your existing HTTPS proxy instead.'
prompt_setup

ports="sport = :$public_port or sport = :$backend_port"
if ((!static_tls)); then ports="$ports or sport = :80"; fi
listeners=$(ss -H -ltn "( $ports )") ||
  die 'Could not check whether the required ports are free.'
if systemctl is-active --quiet "$unit" || [[ -n $listeners ]]; then
  die "TCP port in use ($ports), or managed Lanowatch already running. Nothing was stopped."
fi
if ((static_tls)); then
  command -v openssl >/dev/null || die 'Install openssl to use an existing TLS certificate: apt install -y openssl'
  [[ -f $LANOWATCH_TLS_CERT && -r $LANOWATCH_TLS_CERT &&
     -f $LANOWATCH_TLS_KEY && -r $LANOWATCH_TLS_KEY ]] ||
    die 'TLS certificate and key must be readable files.'
  cert_identity=-verify_hostname
  if ((is_ip)); then cert_identity=-verify_ip; fi
  openssl verify -purpose sslserver "$cert_identity" "$host" \
    -untrusted "$LANOWATCH_TLS_CERT" -- "$LANOWATCH_TLS_CERT" >/dev/null 2>&1 ||
    die 'TLS certificate is not trusted for this hostname or IP. Supply its current full chain.'
  cert_pub=$(openssl x509 -in "$LANOWATCH_TLS_CERT" -pubkey -noout 2>/dev/null) &&
  key_pub=$(openssl pkey -in "$LANOWATCH_TLS_KEY" -passin pass: -pubout 2>/dev/null) &&
  [[ -n $cert_pub && $cert_pub == "$key_pub" ]] ||
    die 'TLS key does not match the certificate or is encrypted.'
fi

if ! getent passwd "$service_user" >/dev/null; then
  useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin "$service_user"
fi
IFS=: read -r _ _ uid _ _ account_home shell < <(getent passwd "$service_user")
[[ $uid != 0 && $account_home == /nonexistent && $shell == /usr/sbin/nologin ]] ||
  die "Refusing to use an unrelated account named $service_user."

runtime=$(mktemp -d /run/lanowatch-managed.XXXXXXXX)
started=0
observer=''
cleanup() {
  if [[ -n $observer ]]; then kill "$observer" 2>/dev/null || true; fi
  if ((started)); then systemctl stop "$unit" || true; fi
  rm -rf -- "$runtime"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP
chmod 755 "$runtime"
tar -xOzf "$install_dir/$caddy_archive" caddy > "$runtime/caddy"
chmod 755 "$runtime/caddy"
if ((static_tls)); then
  install -m 0640 -g "$service_user" -T -- "$LANOWATCH_TLS_CERT" "$runtime/tls.crt"
  install -m 0640 -g "$service_user" -T -- "$LANOWATCH_TLS_KEY" "$runtime/tls.key"
fi
write_caddyfile > "$runtime/Caddyfile"
systemd-run --quiet --unit="$unit" --property=Type=exec --property="User=$service_user" \
  --property="Group=$service_user" --property=AmbientCapabilities=CAP_NET_BIND_SERVICE \
  --property=CapabilityBoundingSet=CAP_NET_BIND_SERVICE --property=NoNewPrivileges=yes \
  --property=PrivateTmp=yes --property=ProtectSystem=strict --property=ProtectHome=yes \
  --property=StateDirectory=lanowatch-managed-https --property=StateDirectoryMode=0700 \
  --setenv="XDG_DATA_HOME=$state_dir/data" --setenv="XDG_CONFIG_HOME=$state_dir/config" \
  "$runtime/caddy" run --config "$runtime/Caddyfile" --adapter caddyfile
started=1
if ((static_tls)); then
  printf 'Checking the supplied HTTPS certificate on TCP %s.\n' "$public_port"
else
  printf '%s\n' 'Waiting for a trusted HTTPS certificate. The VPS must accept TCP 80 and 443.'
fi
proxy_config() {
  curl --noproxy '*' --proto '=https' --connect-to "$host:$public_port:127.0.0.1:$public_port" \
    --connect-timeout 2 --max-time 3 --max-filesize 32768 -sS "$@" "${public_url}api/config"
}
ready=0
for ((attempt=0; attempt<36; attempt++)); do
  systemctl is-active --quiet "$unit" || break
  # The proxy may return 502 until Lanowatch starts; curl must still verify its TLS certificate.
  if proxy_config -o /dev/null 2>/dev/null; then
    ready=1
    break
  fi
  sleep 2
done
if ((!ready)); then
  printf '%s\n' 'Could not verify an HTTPS certificate. Lanowatch was not started. Check the selected TCP port, TLS certificate, DNS (if using a name), and proxy logs:' >&2
  printf '  journalctl -u %s -n 35 --no-pager\n' "$unit" >&2
  exit 1
fi

printf '%s\n' 'HTTPS certificate verified. Starting Lanowatch. Keep this terminal open; type more for room settings.'
(
  for ((attempt=0; attempt<12; attempt++)); do
    if config=$(proxy_config -f 2>/dev/null) &&
        [[ $config == *'"roomMode":"'"$room_mode"'"'* && $config == *'"serverURL":"'"$public_url"'"'* ]]; then
      printf 'Lanowatch verified through HTTPS on this VPS. Test %s from another device before sharing.\n' "$public_url"
      exit 0
    fi
    sleep 1
  done
  printf '%s\n' 'Could not verify the Lanowatch response through HTTPS. Check the server output before sharing the URL.' >&2
) &
observer=$!

runuser -u "$service_user" -- "$install_dir/lanowatch" --listen "127.0.0.1:$backend_port" \
  --public-url "$public_url" --secure-cookies --room-mode "$room_mode" --video-source-hosts "$source_hosts" --interactive
