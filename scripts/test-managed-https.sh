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
plan=$(printf '\n\n\n' | bash "$setup" --print-plan)
grep -Fx 'Address: https://8.8.4.4/' <<< "$plan"
grep -Fx 'Mode: direct' <<< "$plan"
grep -Fx 'Link hosts: off' <<< "$plan"
export MOCK_ROUTE_IP=10.1.2.3
! bash "$setup" --print-detected-ip >/dev/null 2>&1 || exit 1
! printf '\n2\n\n' | bash "$setup" --print-plan >/dev/null 2>&1 || exit 1
plan=$(printf 'watch.lanowatch.org\n2\nmedia.lanowatch.org,files.lanowatch.org\n' | bash "$setup" --print-plan)
grep -Fx 'Address: https://watch.lanowatch.org/' <<< "$plan"
grep -Fx 'Mode: shared' <<< "$plan"
grep -Fx 'Link hosts: media.lanowatch.org,files.lanowatch.org' <<< "$plan"
for invalid in '*.lanowatch.org' 'https://files.lanowatch.org' '127.0.0.1' 'files.lanowatch.org,' 'files.lanowatch.org:8443' 'server.home.arpa'; do
  ! printf '8.8.4.4\n1\n%s\n' "$invalid" | bash "$setup" --print-plan >/dev/null 2>&1 || exit 1
done
bash "$setup" --print-caddyfile 8.8.4.4 | grep -F 'profile shortlived'
bash "$setup" --print-caddyfile watch.lanowatch.org | grep -Fx 'https://watch.lanowatch.org {'
echo 'Managed setup checks passed.'
