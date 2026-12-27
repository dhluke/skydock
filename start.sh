#!/usr/bin/env bash
# Usage: ./start.sh [LAN-IP] [PORT]   (default 127.0.0.1:8787). API auth is optional: set SKYDOCK_API_KEY or enable it in Settings.
# Local dev helper. For Docker/Swarm see CONFIGURATION_AND_RUN.md.
cd "$(dirname "$0")" && HOST="${1:-127.0.0.1}" PORT="${2:-${PORT:-8787}}" exec node server.js
