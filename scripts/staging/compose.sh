#!/bin/sh
set -eu
: "${STAGING_ENV_FILE:?set absolute external Compose environment file}"
case "$STAGING_ENV_FILE" in /*) ;; *) echo 'Use an absolute STAGING_ENV_FILE' >&2; exit 1;; esac
# Deployment shells must not override the durable staging transport policy.
unset OTA_PILOT_ENABLED OTA_AUTO_PAUSED DEVICE_WSS_ENABLED ADMIN_SSE_ENABLED STAGING_CADDYFILE
root=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)
if [ -n "${STAGING_IMAGES_FILE:-}" ]; then set -- -f "$STAGING_IMAGES_FILE" "$@"; fi
exec docker compose --project-name "${STAGING_PROJECT_NAME:-locker-staging}" --env-file "$STAGING_ENV_FILE" -f "$root/infra/staging/compose.yml" "$@"
