#!/usr/bin/env bash
# Read-only setup checks; no privileges, network calls, or VPS required.
set -euo pipefail
cd "$(dirname "$0")"
setup=./setup-managed-https.sh
fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT
cat > "$fixture/ip" <<'STUB'
#!/usr/bin/env bash
printf '1.1.1.1 via 10.1.2.1 dev eth0 src %s uid 0\n    cache\n' "$MOCK_ROUTE_IP"
STUB
chmod +x "$fixture/ip"
export PATH="$fixture:$PATH" MOCK_ROUTE_IP=8.8.4.4
[[ $(bash "$setup" --print-detected-ip) == 8.8.4.4 ]]
plan=$(printf '\n\n\n\n' | bash "$setup" --print-plan)
grep -Fx 'Address: https://8.8.4.4/' <<< "$plan"
grep -Fx 'Mode: direct' <<< "$plan"
grep -Fx 'Link hosts: off' <<< "$plan"
export MOCK_ROUTE_IP=10.1.2.3
! bash "$setup" --print-detected-ip >/dev/null 2>&1 || exit 1
! printf '\n2\n\n' | bash "$setup" --print-plan >/dev/null 2>&1 || exit 1
plan=$(printf 'watch.lanowatch.org\n\n2\nmedia.lanowatch.org,files.lanowatch.org\n' | bash "$setup" --print-plan)
grep -Fx 'Address: https://watch.lanowatch.org/' <<< "$plan"
grep -Fx 'Mode: shared' <<< "$plan"
grep -Fx 'Link hosts: media.lanowatch.org,files.lanowatch.org' <<< "$plan"
for invalid in '*.lanowatch.org' 'https://files.lanowatch.org' '127.0.0.1' 'files.lanowatch.org,' 'files.lanowatch.org:8443' 'server.home.arpa'; do
  ! printf '8.8.4.4\n\n1\n%s\n' "$invalid" | bash "$setup" --print-plan >/dev/null 2>&1 || exit 1
done
bash "$setup" --print-caddyfile 8.8.4.4 | grep -F 'profile shortlived'
bash "$setup" --print-caddyfile watch.lanowatch.org | grep -Fx 'https://watch.lanowatch.org {'
if bash "$setup" --print-caddyfile watch.lanowatch.org:8443 >/dev/null 2>&1; then exit 1; fi
if LANOWATCH_TLS_CERT=cert bash "$setup" --print-caddyfile watch.lanowatch.org:8443 >/dev/null 2>&1; then exit 1; fi
(
  export LANOWATCH_TLS_CERT=cert LANOWATCH_TLS_KEY=key LANOWATCH_BACKEND_PORT=18080
  custom=$(bash "$setup" --print-caddyfile https://Watch.Lanowatch.org:8443/)
  grep -Fx 'https://watch.lanowatch.org:8443 {' <<< "$custom"
  grep -F 'auto_https off' <<< "$custom"
  grep -F 'tls "/run/lanowatch-cert/tls.crt" "/run/lanowatch-cert/tls.key"' <<< "$custom"
  grep -F 'reverse_proxy 127.0.0.1:18080' <<< "$custom"
  ! grep -F 'issuer acme' <<< "$custom" || exit 1
  plan=$(printf '8.8.4.4:8443\n2\n\n' | bash "$setup" --print-plan)
  grep -Fx 'Address: https://8.8.4.4:8443/' <<< "$plan"
  grep -Fx 'Mode: shared' <<< "$plan"
  for invalid in 0 08443 65536 8443:443 8443/foo '8443?q' 18080; do
    if bash "$setup" --print-caddyfile "watch.lanowatch.org:$invalid" >/dev/null 2>&1; then exit 1; fi
  done
)
# Same flow as the README: choose a port and provide cert/key interactively.
plan=$(printf 'watch.lanowatch.org\n19443\n/pem/full chain.pem\n/pem/private key.pem\n2\n\n' |
  env -u LANOWATCH_TLS_CERT -u LANOWATCH_TLS_KEY bash "$setup" --print-plan)
grep -Fx 'Address: https://watch.lanowatch.org:19443/' <<< "$plan"
grep -Fx 'Mode: shared' <<< "$plan"
grep -Fx 'Private backend: 127.0.0.1:8080' <<< "$plan"
! grep -F '/pem/' <<< "$plan" || exit 1
plan=$(printf '8.8.4.4\n8080\ncert\nkey\n1\n\n' |
  env -u LANOWATCH_TLS_CERT -u LANOWATCH_TLS_KEY -u LANOWATCH_BACKEND_PORT bash "$setup" --print-plan)
grep -Fx 'Address: https://8.8.4.4:8080/' <<< "$plan"
grep -Fx 'Private backend: 127.0.0.1:8081' <<< "$plan"
if printf '8.8.4.4\n19443\ncert\n' |
  env -u LANOWATCH_TLS_CERT -u LANOWATCH_TLS_KEY bash "$setup" --print-plan >/dev/null 2>&1; then exit 1; fi
for invalid in 0 009443 65536 '9443/path' '9443?query'; do
  if printf '8.8.4.4\n%s\n' "$invalid" | bash "$setup" --print-plan >/dev/null 2>&1; then exit 1; fi
done
if printf 'https://https://8.8.4.4\n\n\n\n' | bash "$setup" --print-plan >/dev/null 2>&1; then exit 1; fi
echo 'Managed setup checks passed.'
