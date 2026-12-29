#!/bin/sh
# entrypoint.sh: startup and supervision for the agent container.
#
# Order: isolation report -> check bucket mount -> Tailscale (userspace)
#        -> sidecar (Ollama forwarder + health) -> config -> restore state
#        -> gateway -> periodic backups -> clean shutdown with a final backup
#
# Every log line is JSON on stdout, so Cloud Logging keeps a timestamped record
# of each start, restore, backup, restart and shutdown (48-hour evidence).
#
# Tailscale startup adapted from https://tailscale.com/docs/install/cloud/cloudrun
# and the Cloud Run Instances reference setup: userspace networking, a
# private socket for a non-root user, and persistent node state on the bucket
# so the machine keeps its name across restarts.
#
# Persistence design: all OpenClaw state (SQLite databases, ChatGPT login, and the
# Markdown workspace at ~/.openclaw/workspace) lives on the container's local disk.
# Cloud Storage FUSE is unsafe for it: no file locking (SQLite), and in streaming-
# write mode it refuses to read a file that is still being written, which breaks
# OpenClaw's verified writes (v2 failed with "unexpected read call ... when
# streaming write is in progress"). So OpenClaw writes encrypted backup archives
# to a LOCAL folder, and this script copies finished files to the bucket with
# plain sequential `cp`. At boot the bucket copy is pulled back and the newest
# archive is restored before the gateway starts.

set -eu

TS_HOSTNAME="${TS_HOSTNAME:-a3-cloud-agent}"
TS_DIR="$HOME/.tailscale"
SOCK="$TS_DIR/tailscaled.sock"
BACKUP_LOCAL="$HOME/.openclaw-backups"          # OpenClaw's storage location (config)
BACKUP_REMOTE="$STATE_MOUNT/backups-root"        # durable copy on the bucket
BACKUP_NAMESPACE="a3-agent"
BACKUP_EVERY_SEC="${BACKUP_EVERY_SEC:-900}"   # 15 minutes
RESTART_EVERY_SEC="${RESTART_EVERY_SEC:-0}"   # planned clean restart; 0 = off
A3_MAINTENANCE="${A3_MAINTENANCE:-0}"         # 1 = start everything except the gateway
BACKUP_TRIGGER="$HOME/.a3-backup-now"         # `touch` this file (via SSH) for an immediate backup
DEPLOY_TRIGGER="$STATE_MOUNT/control/backup-now"  # deploy.sh drops this on the bucket before deploying
BACKUP_LOCK="$HOME/.a3-backup.lock"
GATEWAY_PID=""
SIDECAR_PID=""
TAILSCALED_PID=""
BACKUP_LOOP_PID=""
STARTED_AT="$(date +%s)"

log() { # log <event> [message]
  printf '{"severity":"INFO","component":"a3-entrypoint","event":"%s","message":"%s","ts":"%s"}\n' \
    "$1" "${2:-}" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
warn() {
  printf '{"severity":"WARNING","component":"a3-entrypoint","event":"%s","message":"%s","ts":"%s"}\n' \
    "$1" "${2:-}" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
fail() {
  printf '{"severity":"ERROR","component":"a3-entrypoint","event":"%s","message":"%s","ts":"%s"}\n' \
    "$1" "${2:-}" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  exit 1
}

log container_start "tag=${A3_IMAGE_TAG:-unknown} openclaw $(openclaw --version 2>/dev/null | head -1 | tr -d '"')"

# ---------- 1. Isolation report (security audit evidence) ----------
# Shows who we run as and which Linux capabilities the process holds.
# Effective capabilities should be 0000000000000000 (none).
CAP_EFF="$(awk '/^CapEff/ {print $2}' /proc/self/status)"
NO_NEW_PRIVS="$(awk '/^NoNewPrivs/ {print $2}' /proc/self/status)"
SECCOMP="$(awk '/^Seccomp:/ {print $2}' /proc/self/status)"
log isolation_report "user=$(id -un) uid=$(id -u) gid=$(id -g) capEff=$CAP_EFF noNewPrivs=$NO_NEW_PRIVS seccomp=$SECCOMP app_writable=$( [ -w /app ] && echo yes || echo no ) root_fs_writable=$( [ -w /usr/local/bin ] && echo yes || echo no )"

# ---------- 2. Persistent storage (Cloud Storage bucket mount) ----------
[ -d "$STATE_MOUNT" ] || fail mount_missing "$STATE_MOUNT does not exist; is the bucket volume mounted?"
PROBE="$STATE_MOUNT/.write-probe-$$"
( : > "$PROBE" && rm -f "$PROBE" ) 2>/dev/null || fail mount_not_writable "$STATE_MOUNT is not writable by $(id -un)"
mkdir -p "$STATE_MOUNT/tailscale" "$STATE_MOUNT/logs" "$STATE_MOUNT/control" "$BACKUP_REMOTE" "$BACKUP_LOCAL"
log mount_ok "$STATE_MOUNT writable; perms $(stat -c '%U:%G %a' "$STATE_MOUNT")"
[ -n "${OPENCLAW_STORAGE_PASSPHRASE:-}" ] || fail backup_no_passphrase "OPENCLAW_STORAGE_PASSPHRASE is not set"

# ---------- 3. Tailscale (userspace networking, no TUN device on Cloud Run) ----------
[ -n "${TAILSCALE_AUTHKEY:-}" ] || fail tailscale_no_key "TAILSCALE_AUTHKEY is not set"
mkdir -p "$TS_DIR"
tailscaled \
  --tun=userspace-networking \
  --socks5-server=127.0.0.1:1055 \
  --state="$STATE_MOUNT/tailscale/tailscaled.state" \
  --socket="$SOCK" &
TAILSCALED_PID=$!

# `tailscale status` fails until logged in, so wait for the daemon's socket
# to answer `status --json` instead (it reports NeedsLogin before `up`).
i=0
until tailscale --socket="$SOCK" status --json >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -lt 30 ] || break; sleep 1
done
tailscale --socket="$SOCK" up --authkey="$TAILSCALE_AUTHKEY" --hostname="$TS_HOSTNAME" \
  || fail tailscale_up_failed "tailscale up failed"
# The auth key is no longer needed; keep it out of every child process.
unset TAILSCALE_AUTHKEY
log tailscale_up "ip=$(tailscale --socket="$SOCK" ip -4 2>/dev/null | head -1) hostname=$TS_HOSTNAME"

# OpenClaw's Tailscale Serve integration calls the CLI on the default socket.
ln -sf "$SOCK" /var/run/tailscale/tailscaled.sock

# ---------- 4. Sidecar: Ollama forwarder + Cloud Run health endpoint ----------
node /app/sidecar.mjs &
SIDECAR_PID=$!

# ---------- 5. Restore the newest saved state ----------
# The config (openclaw.json) was applied when the image was built (see Dockerfile),
# so the image is the single source of truth for settings. The workspace uses
# OpenClaw's default, ~/.openclaw/workspace, so archives include it.

# push_backups: mirror the local backup folder to the bucket. Writes are plain
# sequential copies (no read-back); files gone locally (pruned by --keep-daily)
# are removed from the bucket too.
push_backups() {
  ( cd "$BACKUP_LOCAL" && find . -type f ) | while IFS= read -r f; do
    if ! cmp -s "$BACKUP_LOCAL/$f" "$BACKUP_REMOTE/$f" 2>/dev/null; then
      mkdir -p "$(dirname "$BACKUP_REMOTE/$f")" && cp "$BACKUP_LOCAL/$f" "$BACKUP_REMOTE/$f" || return 1
    fi
  done || return 1
  ( cd "$BACKUP_REMOTE" && find . -type f ) | while IFS= read -r f; do
    [ -f "$BACKUP_LOCAL/$f" ] || rm -f "$BACKUP_REMOTE/$f"
  done
}

# Pull the bucket copy to local disk (reading finished files from the mount is fine).
cp -R "$BACKUP_REMOTE/." "$BACKUP_LOCAL/" || fail backup_pull_failed "could not copy backups from the bucket"

# Initialise the backup location once (writes openclaw-storage.json, then copies it up).
if [ ! -f "$BACKUP_LOCAL/openclaw-storage.json" ]; then
  openclaw storage init agentstate >/dev/null || fail storage_init_failed "openclaw storage init failed"
  push_backups || fail storage_push_failed "could not copy the storage descriptor to the bucket"
  log storage_initialized "local $BACKUP_LOCAL, mirrored to $BACKUP_REMOTE"
fi

restore_state() {
  if ! ls "$BACKUP_LOCAL/backups/$BACKUP_NAMESPACE/"*.tar.gz >/dev/null 2>&1; then
    log restore_skipped "no saved state yet (first boot)"
    return 0
  fi
  STAGE="$(mktemp -d)"
  if ! openclaw backup restore --from agentstate --namespace "$BACKUP_NAMESPACE" latest --target "$STAGE" >/dev/null 2>&1; then
    warn restore_failed "could not restore the newest archive; starting with fresh state"
    rm -rf "$STAGE"; return 0
  fi
  # Archives store paths under payload/posix/<absolute path>.
  ARCHIVE_DIR="$(ls -d "$STAGE"/*-openclaw-backup 2>/dev/null | head -1)"
  SRC="$ARCHIVE_DIR/payload/posix$OPENCLAW_STATE_DIR"
  if [ -d "$SRC" ]; then
    # Keep this image's config: restore credentials, sessions, databases and the
    # workspace, not settings.
    rm -f "$SRC"/openclaw.json "$SRC"/openclaw.json.*
    cp -a "$SRC/." "$OPENCLAW_STATE_DIR/"
    log restore_ok "restored $(basename "$ARCHIVE_DIR")"
  else
    warn restore_failed "archive has no state directory at $OPENCLAW_STATE_DIR"
  fi
  rm -rf "$STAGE"
}
restore_state

# ---------- 5b. Workspace files ----------
# Personality and rules are config-as-code (image wins every boot); learned files are
# seeded once and then owned by the agent's single memory writer (see AGENTS.md).
WS="$OPENCLAW_STATE_DIR/workspace"
mkdir -p "$WS"
for f in SOUL.md IDENTITY.md AGENTS.md; do
  cp "/app/workspace-seed/$f" "$WS/$f"
done
for f in USER.md MEMORY.md; do
  # Seed if missing, or replace OpenClaw's untouched default template (no "Two Braincells" marker).
  if [ ! -f "$WS/$f" ] || ! grep -q "Two Braincells" "$WS/$f"; then
    [ -f "$WS/$f" ] && cp "$WS/$f" "$WS/$f.default-template.bak"
    cp "/app/workspace-seed/$f" "$WS/$f"
  fi
done
# Skills are image-managed too (instructions for the a3-* wrappers and weather).
mkdir -p "$WS/skills"
cp -R /app/workspace-seed/skills/. "$WS/skills/"
# The first-run "bootstrap ritual" asks setup questions; our identity files replace it.
rm -f "$WS/BOOTSTRAP.md"
log workspace_ready "SOUL/IDENTITY/AGENTS from image; USER/MEMORY preserved or seeded"

# ---------- 5c. gog (Gmail + Calendar) OAuth client ----------
# The client JSON arrives from Secret Manager as an env var; store it in gog's data dir
# (inside the backed-up state dir), then remove it from this process's environment.
if [ -n "${GOG_OAUTH_CLIENT_JSON:-}" ]; then
  GOG_TMP="$(umask 077; mktemp)"
  printf '%s' "$GOG_OAUTH_CLIENT_JSON" > "$GOG_TMP"
  if gog auth credentials set "$GOG_TMP" >/dev/null 2>&1; then
    log gog_client_ready "OAuth client stored in GOG_HOME"
  else
    warn gog_client_failed "gog auth credentials set failed"
  fi
  rm -f "$GOG_TMP"
fi
unset GOG_OAUTH_CLIENT_JSON

# ---------- 5d. Exec allowlist (host approvals document) ----------
# Applied before the gateway starts, so the agent never runs with a stale policy.
if openclaw approvals set --file /app/config/exec-approvals.json5 >/dev/null 2>&1; then
  log exec_policy_applied "allowlist: /app/bin/a3-* wrappers only"
else
  fail exec_policy_failed "could not apply exec approvals; refusing to start with an unknown policy"
fi

# ---------- 6. Backups ----------
# Each archive holds config, credentials (including the ChatGPT login), the SQLite
# databases and the workspace, encrypted with the passphrase from Secret Manager.
# Backups run at low CPU priority (nice 10): on 1 vCPU a full-priority backup
# starved the gateway and Discord dropped its connection (v2.2, 23:49:34).
# A lock directory keeps the scheduled loop and a manual trigger from overlapping.
backup_now() { # backup_now <reason>
  if ! mkdir "$BACKUP_LOCK" 2>/dev/null; then
    warn backup_skipped "$1: another backup is running"; return 0
  fi
  B_START="$(date +%s)"
  if nice -n 10 openclaw backup create --to agentstate --namespace "$BACKUP_NAMESPACE" \
       --keep-daily 3 >/dev/null 2>&1 && push_backups; then
    log backup_ok "$1 ($(( $(date +%s) - B_START ))s)"
  else
    warn backup_failed "$1"
  fi
  rmdir "$BACKUP_LOCK" 2>/dev/null || true
}
backup_loop() {
  while sleep "$BACKUP_EVERY_SEC"; do backup_now scheduled; done
}

# ---------- 7. Shutdown handling ----------
shutdown() { # shutdown <reason>
  log shutdown_start "$1"
  [ -n "$BACKUP_LOOP_PID" ] && kill "$BACKUP_LOOP_PID" 2>/dev/null || true
  rmdir "$BACKUP_LOCK" 2>/dev/null || true
  backup_now "final ($1)"
  [ -n "$GATEWAY_PID" ] && kill -TERM "$GATEWAY_PID" 2>/dev/null && wait "$GATEWAY_PID" 2>/dev/null || true
  [ -n "$SIDECAR_PID" ] && kill -TERM "$SIDECAR_PID" 2>/dev/null || true
  [ -n "$TAILSCALED_PID" ] && kill -TERM "$TAILSCALED_PID" 2>/dev/null || true
  log shutdown_done "clean stop"
}
trap 'shutdown SIGTERM; exit 0' TERM INT

# ---------- 8. Gateway (skipped in maintenance mode) ----------
# Maintenance mode (A3_MAINTENANCE=1) runs Tailscale, the sidecar and backups but
# not the gateway, so admin CLI work over SSH (e.g. the ChatGPT sign-in) doesn't
# fight the gateway for OpenClaw's plugin-lifecycle lock (v2.2 sign-in stalled
# for 20+ minutes on that lock).
if [ "$A3_MAINTENANCE" = "1" ]; then
  log maintenance_mode "gateway NOT started; touch $BACKUP_TRIGGER to back up now"
else
  openclaw gateway run --port "$GATEWAY_PORT" --bind loopback &
  GATEWAY_PID=$!
  log gateway_started "pid=$GATEWAY_PID"
fi
backup_loop &
BACKUP_LOOP_PID=$!

gateway_alive() { [ "$A3_MAINTENANCE" = "1" ] || kill -0 "$GATEWAY_PID" 2>/dev/null; }

# Supervise: if any core process dies, exit non-zero so Cloud Run restarts the
# container. With RESTART_EVERY_SEC set, also do a planned clean restart
# (final backup, then exit 0; restart policy `always` starts it again).
while gateway_alive \
   && kill -0 "$SIDECAR_PID" 2>/dev/null \
   && kill -0 "$TAILSCALED_PID" 2>/dev/null; do
  if [ -f "$BACKUP_TRIGGER" ]; then
    rm -f "$BACKUP_TRIGGER"
    backup_now manual
  fi
  # Pre-deploy backup requested by deploy.sh through the bucket (it can't reach this
  # container directly). The SIGTERM backup alone isn't reliable: a throttled container
  # was killed before finishing it (v2.4, 2026-11-14).
  if [ -f "$DEPLOY_TRIGGER" ]; then
    rm -f "$DEPLOY_TRIGGER"
    backup_now pre-deploy
  fi
  if [ "$RESTART_EVERY_SEC" -gt 0 ] && [ $(( $(date +%s) - STARTED_AT )) -ge "$RESTART_EVERY_SEC" ]; then
    shutdown "planned restart after ${RESTART_EVERY_SEC}s"
    exit 0
  fi
  sleep 5
done
fail process_exited "gateway=$(gateway_alive && echo up || echo down) sidecar=$(kill -0 "$SIDECAR_PID" 2>/dev/null && echo up || echo down) tailscaled=$(kill -0 "$TAILSCALED_PID" 2>/dev/null && echo up || echo down)"
