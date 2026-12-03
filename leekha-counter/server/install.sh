#!/usr/bin/env bash
# Install / update the Leekha scoreboard on this server.
#   sudo bash leekha-counter/server/install.sh
# Options (env): DOMAIN=leekha.charbelnasr.com  PORT=3011  APP_DIR=/opt/leekha
# Safe to re-run: updates the app files, keeps saved games (APP_DIR/data).
set -euo pipefail

DOMAIN="${DOMAIN:-leekha.charbelnasr.com}"
PORT="${PORT:-3011}"
APP_DIR="${APP_DIR:-/opt/leekha}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
say(){ printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
die(){ printf '\n\033[1;31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root: sudo bash $0"
[ -f "$SRC/server.mjs" ] && [ -f "$SRC/../public/index.html" ] || die "run this from the leekha-counter/server folder of the repo"

say "Node.js"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  if command -v apt-get >/dev/null; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y nodejs
  else
    die "install Node.js 18+ and re-run"
  fi
fi
NODE_BIN="$(command -v node)"; echo "node $("$NODE_BIN" -v) at $NODE_BIN"

say "App files -> $APP_DIR"
id leekha >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin leekha
mkdir -p "$APP_DIR/public" "$APP_DIR/data"
install -m 0644 "$SRC/server.mjs" "$SRC/game.mjs" "$APP_DIR/"
cp -a "$SRC/../public/." "$APP_DIR/public/"
chown -R leekha:leekha "$APP_DIR/data"

say "systemd service (leekha, port $PORT)"
cat > /etc/systemd/system/leekha.service <<EOF
[Unit]
Description=Leekha scoreboard
After=network.target

[Service]
User=leekha
Environment=PORT=$PORT
Environment=HOST=127.0.0.1
Environment=DATA_DIR=$APP_DIR/data
ExecStart=$NODE_BIN $APP_DIR/server.mjs
Restart=always
RestartSec=2
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$APP_DIR/data

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable leekha >/dev/null 2>&1
systemctl restart leekha
for i in $(seq 1 20); do curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && break; sleep 0.5; done
curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null || { journalctl -u leekha -n 30 --no-pager; die "service did not start"; }
echo "service up on 127.0.0.1:$PORT"

say "Caddy site for $DOMAIN"
BLOCK="$DOMAIN {
	encode gzip
	reverse_proxy 127.0.0.1:$PORT
}"
CADDYFILE=/etc/caddy/Caddyfile
if [ -f "$CADDYFILE" ] && systemctl list-unit-files caddy.service >/dev/null 2>&1; then
  if grep -qE "^[[:space:]]*$DOMAIN[[:space:]]*\{" "$CADDYFILE"; then
    echo "$DOMAIN already in $CADDYFILE — leaving it as is"
  else
    cp "$CADDYFILE" "$CADDYFILE.bak.$(date +%s)"
    printf '\n%s\n' "$BLOCK" >> "$CADDYFILE"
    caddy validate --config "$CADDYFILE" --adapter caddyfile >/dev/null || { echo "Caddyfile invalid, restoring backup"; cp "$(ls -t $CADDYFILE.bak.* | head -1)" "$CADDYFILE"; die "caddy config check failed"; }
    systemctl reload caddy
    echo "added $DOMAIN to $CADDYFILE and reloaded Caddy"
  fi
else
  echo "Couldn't find a systemd Caddy with $CADDYFILE (Docker?). Add this to your Caddy config and reload:"
  echo; echo "$BLOCK"; echo
  echo "(if Caddy runs in Docker, use reverse_proxy host.docker.internal:$PORT or set HOST=0.0.0.0 in the service)"
fi

say "Done"
echo "Local check:  curl http://127.0.0.1:$PORT/healthz"
echo "Public URL:   https://$DOMAIN   (works once $DOMAIN's DNS points to this server)"
