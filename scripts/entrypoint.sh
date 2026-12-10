#!/bin/sh
# Container entrypoint. Hosts such as Render mount the persistent disk owned by root, so the data
# directory is handed to the unprivileged `holdfast` user here; then everything runs as that user.
# No app code, and no secret, ever runs as root.
set -eu
DATA="${DATA_DIR:-/data}"
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA"
  chown -R holdfast:holdfast "$DATA"
  exec setpriv --reuid=holdfast --regid=holdfast --init-groups node /app/scripts/start-prod.mjs
fi
exec node /app/scripts/start-prod.mjs
