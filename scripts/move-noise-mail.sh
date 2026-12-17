#!/usr/bin/env bash
set -euo pipefail
ROOT="${TICKETING_ROOT:-/var/www/yoc-ticketing}"
cd "$ROOT"
export GMAIL_APP_PASSWORD_FILE="${GMAIL_APP_PASSWORD_FILE:-$ROOT/.secrets/gmail-app-password}"
exec /usr/bin/python3 "$ROOT/scripts/move-noise-mail.py"
