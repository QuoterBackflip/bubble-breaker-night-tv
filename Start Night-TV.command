#!/bin/zsh
set -u

APP_DIR="${0:A:h}"
STREAM_URL="http://127.0.0.1:4173"

cd "$APP_DIR" || {
  echo "Night-TV-Ordner wurde nicht gefunden: $APP_DIR"
  read -k 1 "?Taste drücken zum Schließen …"
  exit 1
}

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20 oder neuer wird benötigt. Installiere Node.js und starte diese Datei erneut."
  read -k 1 "?Taste drücken zum Schließen …"
  exit 1
fi

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [[ "$NODE_MAJOR" -lt 20 ]]; then
  echo "Gefunden wurde Node.js $NODE_MAJOR. Night-TV benötigt Version 20 oder neuer."
  read -k 1 "?Taste drücken zum Schließen …"
  exit 1
fi

node server.mjs &
SERVER_PID=$!
cleanup() {
  kill "$SERVER_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

READY=0
for attempt in {1..30}; do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    wait "$SERVER_PID"
    echo "Night-TV konnte nicht starten. Prüfe, ob Port 4173 bereits belegt ist."
    read -k 1 "?Taste drücken zum Schließen …"
    exit 1
  fi
  if curl --silent --fail "$STREAM_URL" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 1
done

if [[ "$READY" != 1 ]]; then
  echo "Night-TV antwortet nicht unter $STREAM_URL."
  read -k 1 "?Taste drücken zum Schließen …"
  exit 1
fi

open "$STREAM_URL"
echo "Night-TV läuft unter $STREAM_URL. Dieses Fenster offen lassen; zum Beenden Ctrl+C drücken."
wait "$SERVER_PID"
