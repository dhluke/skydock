#!/usr/bin/env bash
# SkyDock break-glass auth reset. Run ON the host that can reach the data directory (the API itself needs the key).
# Backs up (never deletes) <data>/auth.json, optionally installs a NEW key (hash only), restarts the portal to drop the
# cached key, and verifies. Never prints an old key or any hash. A new key is printed ONCE to stdout; all other output goes to stderr.
set -Eeuo pipefail
umask 077

usage() {
  cat >&2 <<'USAGE'
Usage: tools/reset-auth.sh [options]
  --data-dir DIR       directory holding auth.json (default: $DATA_DIR, else <repo>/data)
  --new-key            generate a new key, store only its SHA-256 hash, print the key ONCE to stdout
  --restart KIND:NAME  restart after the change: swarm:<service> | docker:<container> | systemd:<unit>
                       (or set PORTAL_RESTART_CMD to a command you trust; without either, the steps are printed)
  --url URL            portal base URL for the health check (default: http://127.0.0.1:${PORT:-8787})
  --dry-run            show what would happen, change nothing
  --yes                skip the confirmation prompt
  -h, --help           this help
Default mode removes the stored admin key (portal becomes OPEN until you re-enable auth in Settings). The Pico W device token (device.json) is never touched.
Refuses to run if SKYDOCK_API_KEY is set: unset it / change the service environment instead.
Exit codes: 0 ok, 1 error, 2 usage, 3 refused (env-managed key), 4 aborted, 5 restart/verify failed.
USAGE
}
say() { printf '%s\n' "$*" >&2; }
die() { say "ERROR: $1"; exit "${2:-1}"; }

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
DATA=${DATA_DIR:-$here/../data}; NEWKEY=0; DRY=0; YES=0; RESTART=''; URL=''
while [ $# -gt 0 ]; do
  case $1 in
    --data-dir) [ $# -ge 2 ] || { usage; exit 2; }; DATA=$2; shift 2;;
    --new-key) NEWKEY=1; shift;;
    --restart) [ $# -ge 2 ] || { usage; exit 2; }; RESTART=$2; shift 2;;
    --url) [ $# -ge 2 ] || { usage; exit 2; }; URL=$2; shift 2;;
    --dry-run) DRY=1; shift;;
    --yes|-y) YES=1; shift;;
    -h|--help) usage; exit 0;;
    *) usage; exit 2;;
  esac
done

# 1. env-managed key: the file is irrelevant, resetting it would do nothing
if [ -n "${SKYDOCK_API_KEY:-}" ]; then
  say "REFUSED: SKYDOCK_API_KEY is set in this environment, so the key comes from the environment, not auth.json."
  say "Unset it (or remove it from the service's environment / .env / stack file), restart the portal, then run this tool again."
  exit 3
fi

[ -d "$DATA" ] || die "data directory not found: $DATA (use --data-dir)" 2
DATA=$(cd -- "$DATA" && pwd -P)
[ -w "$DATA" ] || die "data directory is not writable by this user (try sudo): $DATA"
FILE=$DATA/auth.json
[ ! -L "$FILE" ] || die "auth.json is a symlink; refusing to touch it"
[ ! -e "$FILE" ] || [ -f "$FILE" ] || die "auth.json is not a regular file"

case $RESTART in
  '') ;;
  swarm:*|docker:*|systemd:*) [[ ${RESTART#*:} =~ ^[A-Za-z0-9][A-Za-z0-9_.@-]*$ ]] || die "invalid name in --restart" 2;;
  *) die "--restart must be swarm:NAME, docker:NAME or systemd:NAME" 2;;
esac
URL=${URL:-http://127.0.0.1:${PORT:-8787}}
[[ $URL =~ ^https?://[][A-Za-z0-9._:-]+/?$ ]] || die "invalid --url" 2
URL=${URL%/}
if [ $NEWKEY = 1 ]; then
  for c in sha256sum base64 mktemp; do command -v "$c" >/dev/null || die "$c not found"; done
fi

TS=$(date +%Y%m%dT%H%M%S)
BACKUP=$FILE.pre-reset-$TS
n=0; while [ -e "$BACKUP" ] || [ -L "$BACKUP" ]; do n=$((n+1)); BACKUP=$FILE.pre-reset-$TS-$n; done
HAVE=0; [ -f "$FILE" ] && HAVE=1

say "Data dir : $DATA"
if [ $HAVE = 1 ]; then say "Action   : back up auth.json -> $(basename "$BACKUP") and remove the active key"; else say "Action   : no auth.json present (portal is already open or key is env-managed in the service)"; fi
[ $NEWKEY = 1 ] && say "           then install a NEW key (hash only) and print it once"
if [ -n "${PORTAL_RESTART_CMD:-}" ]; then say "Restart  : custom PORTAL_RESTART_CMD"; elif [ -n "$RESTART" ]; then say "Restart  : $RESTART"; else say "Restart  : not automatic (steps printed at the end)"; fi
if [ $DRY = 1 ]; then say "DRY RUN: nothing changed."; exit 0; fi
if [ $HAVE = 0 ] && [ $NEWKEY = 0 ]; then say "Nothing to reset."; exit 0; fi

if [ $YES != 1 ]; then
  { : </dev/tty; } 2>/dev/null || die "no terminal for confirmation; re-run with --yes" 4
  printf 'Type RESET to continue: ' >&2; read -r ans </dev/tty || ans=''
  [ "$ans" = RESET ] || { say "Aborted."; exit 4; }
fi

# re-check after the interactive wait (closes a prompt-window race)
[ ! -L "$FILE" ] || die "auth.json is a symlink; refusing to touch it"
[ ! -e "$FILE" ] || [ -f "$FILE" ] || die "auth.json is not a regular file"
HAVE=0; [ -f "$FILE" ] && HAVE=1
while [ -e "$BACKUP" ] || [ -L "$BACKUP" ]; do n=$((n+1)); BACKUP=$FILE.pre-reset-$TS-$n; done

# 2. stage the new file FIRST (so a failure leaves the old auth.json untouched), back up, then swap
TMP=''; unset KEY HASH; KEY=''
cleanup() { if [ -n "${TMP:-}" ] && [ -e "$TMP" ]; then rm -f -- "$TMP"; fi; }
trap cleanup EXIT
OWNER=$(stat -c %u:%g -- "$([ $HAVE = 1 ] && echo "$FILE" || echo "$DATA")" 2>/dev/null || true)   # the portal user must be able to read it
if [ $NEWKEY = 1 ]; then
  KEY=$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n')
  [ ${#KEY} -ge 16 ] || die "key generation failed"
  HASH=$(printf '%s' "$KEY" | sha256sum | cut -d' ' -f1)
  TMP=$(mktemp "$DATA/.auth.json.XXXXXX")
  printf '{"hash":"%s","at":"%s"}' "$HASH" "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" >"$TMP"
  unset HASH; chmod 600 -- "$TMP"
  if [ -n "$OWNER" ] && [ "$OWNER" != "$(id -u):$(id -g)" ]; then
    chown "$OWNER" -- "$TMP" || die "cannot give the new auth.json to the portal user ($OWNER): re-run as root/sudo"
  fi
fi
if [ $HAVE = 1 ]; then
  mv -T -- "$FILE" "$BACKUP"; [ ! -L "$BACKUP" ] && chmod 600 -- "$BACKUP"
  say "Backed up to $BACKUP (contains the old key hash: keep private)."
fi
if [ $NEWKEY = 1 ]; then mv -T -- "$TMP" "$FILE"; TMP=''; fi
# secret-free audit line (same file the portal writes); device.json (the Pico W device token) is deliberately NOT touched
AUD=$DATA/auth-audit.log
if [ ! -L "$AUD" ] && { [ ! -e "$AUD" ] || [ -f "$AUD" ]; }; then
  new=0; [ -e "$AUD" ] || new=1
  printf '{"t":"%s","event":"reset","src":"local","reason":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" "$([ $NEWKEY = 1 ] && echo script-new-key || echo script-clear)" >>"$AUD" 2>/dev/null || say "note: could not write the audit log"
  if [ $new = 1 ] && [ -n "$OWNER" ] && [ "$OWNER" != "$(id -u):$(id -g)" ]; then chown -h "$OWNER" -- "$AUD" 2>/dev/null || true; fi
fi

# 3. restart so the cached key is dropped
restart_ok=0; rc=0
if [ -n "${PORTAL_RESTART_CMD:-}" ]; then
  say "Restarting (PORTAL_RESTART_CMD)..."; bash -c "$PORTAL_RESTART_CMD" >&2 && restart_ok=1 || { say "Restart command failed."; rc=5; }
elif [ -n "$RESTART" ]; then
  name=${RESTART#*:}; say "Restarting $RESTART ..."
  case $RESTART in
    swarm:*)   docker service update --force -- "$name" >&2 && restart_ok=1;;
    docker:*)  docker restart -- "$name" >&2 && restart_ok=1;;
    systemd:*) systemctl restart -- "$name" >&2 && restart_ok=1;;
  esac || { say "Restart failed."; rc=5; }
else
  say "RESTART REQUIRED (auth is cached in memory), one of:"
  say "  docker service update --force <service>   |  docker restart <container>  |  systemctl restart <unit>"
fi

# 4. verify
if [ $restart_ok = 1 ]; then
  get() { if command -v curl >/dev/null; then curl -gfsS -m 5 "$URL$1" 2>/dev/null; else wget -q -T 5 -O - "$URL$1" 2>/dev/null; fi; }
  up=0; for _ in $(seq 1 30); do get /api/health >/dev/null && { up=1; break; }; sleep 2; done
  if [ $up = 0 ]; then say "Portal did not answer /api/health at $URL within 60 s."; rc=5
  else
    st=$(get /api/auth/status || true)
    if [ $NEWKEY = 1 ]; then
      case $st in *'"required":true'*) say "Verified: auth is ON with the new key.";; *) say "WARNING: auth does not look enabled (is the service using a different data dir?)"; rc=5;; esac
    else
      case $st in *'"required":false'*) say "Verified: auth is OFF.";; *) say "WARNING: portal still requires a key. Check SKYDOCK_API_KEY in the service environment and the data dir."; rc=5;; esac
    fi
  fi
fi

if [ $NEWKEY = 1 ]; then
  say ""; say "NEW API KEY (shown once, store it in a password manager; sign in with it, do not paste it in tickets or chat):"
  printf '%s\n' "$KEY"; unset KEY
  say "A Pico W paired on v1.0.1+ keeps its own device token and needs nothing. A Pico paired on an older version still holds the OLD admin key:"
  say "hold BOOTSEL ~3 s on it, then Settings -> Re-pair Pico W (see Troubleshooting)."
else
  say ""; say "!! The portal is OPEN to anyone on the network until you enable auth again."
  say "   Do it now: Settings -> API auth -> Enable + Generate Key. A Pico W paired on v1.0.1+ is unaffected (its device token is kept);"
  say "   an older pairing needs BOOTSEL held ~3 s first so the Pico can receive its new token."
fi
exit $rc
