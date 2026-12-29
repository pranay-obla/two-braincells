#!/bin/sh
# deploy.sh: create or update the Cloud Run INSTANCE (not a Cloud Run service).
# Usage: sh deploy.sh <tag>                     e.g. sh deploy.sh v2.6
#        MAINTENANCE=1 sh deploy.sh <tag>       start without the gateway (admin work over SSH)
#        SKIP_BACKUP=1 sh deploy.sh <tag>       skip the pre-deploy backup (e.g. instance broken)
# Note: updating an instance restarts it (SIGTERM, then the entrypoint's final backup).
set -eu

PROJECT_ID="${PROJECT_ID:-your-project-id}"
REGION="us-west1"            # Cloud Run Instances are not offered in us-central1/us-east1/europe-west1
INSTANCE="a3-agent"
BUCKET="$PROJECT_ID-agent-state"
RUNTIME_SA="a3-agent@$PROJECT_ID.iam.gserviceaccount.com"
LAPTOP_TAILNET_IP="100.64.220.89"
TAG="${1:?usage: sh deploy.sh <tag>}"
IMAGE="$REGION-docker.pkg.dev/$PROJECT_ID/a3/agent:$TAG"

# ---- 1. Fresh backup of the RUNNING agent before replacing it ----
# A deploy restarts the container. Its own SIGTERM backup isn't reliable under CPU
# throttling, so ask it for a backup first: drop a trigger file on the bucket (the
# container checks every 5 s; the mount may take up to ~60 s to show it), then wait
# for its `backup_ok pre-deploy` log line.
instance_running() {
  gcloud beta run instances describe "$INSTANCE" --project "$PROJECT_ID" --region "$REGION" --format=json 2>/dev/null \
    | python3 -c 'import json,sys; c=[x for x in json.load(sys.stdin).get("status",{}).get("conditions",[]) if x.get("type")=="Running"]; print(c[0]["status"] if c else "Unknown")' 2>/dev/null
}
if [ "${SKIP_BACKUP:-0}" = "1" ]; then
  echo "Pre-deploy backup skipped (SKIP_BACKUP=1)"
elif [ "$(instance_running)" != "True" ]; then
  echo "Instance is not running; no live state to back up"
else
  T0="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "requested $T0" | gcloud storage cp - "gs://$BUCKET/control/backup-now" --quiet
  echo "Pre-deploy backup requested at $T0; waiting for the agent to confirm (up to 4 min)..."
  OK=""
  for i in $(seq 1 24); do
    sleep 10
    OK="$(gcloud logging read "jsonPayload.component=\"a3-entrypoint\" AND jsonPayload.event=\"backup_ok\" AND jsonPayload.message:\"pre-deploy\" AND timestamp>=\"$T0\"" \
      --project "$PROJECT_ID" --limit 1 --format='value(timestamp,jsonPayload.message)' 2>/dev/null)"
    [ -n "$OK" ] && break
  done
  if [ -n "$OK" ]; then
    echo "Backup confirmed: $OK"
  else
    printf 'No pre-deploy backup confirmed in 4 min. Deploy anyway (state since the last backup may be lost)? [y/N] '
    read -r ANSWER
    [ "$ANSWER" = "y" ] || { echo "Deploy cancelled."; exit 1; }
  fi
fi

# ---- 2. Deploy ----
# Settings, and why:
#   cpu 4 / memory 4Gi  memory: OpenClaw peaked above 1 GiB in testing and is killed at the
#                       limit. 2 GiB OOM-looped (v3.1, 9:00 AM Nov 14: briefing + alert job ran at
#                       once, then every boot's catch-up run OOMed ~4.5 min in). cpu: Instances use SHARED CPU: a guaranteed baseline of 6.25% per
#                       configured vCPU plus a burst balance (max 500 s) that refills only when
#                       idle. 1 vCPU (v2.2): 11-min cold start, 337 s heartbeat stall. 2 vCPU
#                       (v2.4): boot spent the burst, then cpuCoreRatio 0.146 and a 6-min reply.
#                       4 vCPU doubles the baseline (0.25 cores) and burst speed.
#   restart-policy      always: the container is restarted after any exit, including planned restarts
#   secrets             read from Secret Manager at start; nothing secret is in the image.
#                       gog: OAuth client JSON (stored into GOG_HOME at boot, then unset) and the
#                       password that encrypts gog's token file
#   volume              the private state bucket, owned by uid/gid 1000 (the `node` user), with
#                       owner-only file modes; --clear-volumes stops redeploys stacking old mounts
#   public              the HTTPS URL serves only /healthz, /readyz and /local (no chat, no data);
#                       the OpenClaw dashboard is reachable only over Tailscale
T_DEPLOY="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
gcloud beta run instances deploy "$INSTANCE" \
  --project "$PROJECT_ID" \
  --region "$REGION" \
  --image "$IMAGE" \
  --service-account "$RUNTIME_SA" \
  --cpu 4 \
  --memory 4Gi \
  --port 8080 \
  --restart-policy always \
  --public \
  --set-env-vars "OLLAMA_TAILNET_HOST=$LAPTOP_TAILNET_IP,LOCAL_MODEL=gemma4-a3:e4b,A3_MAINTENANCE=${MAINTENANCE:-0},GOG_ACCOUNT=braincell.one.a3@gmail.com,A3_IMAGE_TAG=$TAG,A3_DEPLOY_NONCE=$(date +%s)" \
  --set-secrets "DISCORD_BOT_TOKEN=discord-bot-token:latest,TAILSCALE_AUTHKEY=tailscale-authkey:latest,OPENCLAW_STORAGE_PASSPHRASE=openclaw-storage-passphrase:latest,GOG_OAUTH_CLIENT_JSON=gog-oauth-client:latest,GOG_KEYRING_PASSWORD=gog-keyring-password:latest" \
  --clear-volumes \
  --clear-volume-mounts \
  --add-volume "name=state,type=cloud-storage,bucket=$BUCKET,mount-options=uid=1000;gid=1000;file-mode=600;dir-mode=700" \
  --add-volume-mount "volume=state,mount-path=/mnt/agent-state" \
  --startup-probe "httpGet.path=/healthz,httpGet.port=8080,initialDelaySeconds=10,periodSeconds=10,timeoutSeconds=5,failureThreshold=30"

# A deploy does not start an instance that is stopped (after a crash loop, seen with v2.2,
# or after `instances stop`): start it. gcloud's start can report "could not be started:
# Instance stopped" when it polls too early, so ignore its exit code, check the real
# state and retry (3 attempts).
if [ "$(instance_running)" != "True" ]; then
  n=0
  while [ $n -lt 3 ]; do
    n=$((n + 1))
    echo "Instance is not running; start attempt $n/3"
    gcloud beta run instances start "$INSTANCE" --project "$PROJECT_ID" --region "$REGION" \
      || echo "(start reported an error; checking the real state)"
    sleep 15
    [ "$(instance_running)" = "True" ] && break
    sleep 15
  done
  [ "$(instance_running)" = "True" ] || { echo "COULD NOT START the instance after 3 attempts. Paste this to Claude."; exit 1; }
fi

# ---- 3. Verify that the container now running is THIS image ----
# Seen with v3.2 and v3.3: when a STOPPED instance is deployed and then started, Cloud Run
# starts the previously imported image. Deploying to a RUNNING instance has always loaded
# the new image (v2.x, v3, v3.1). So: wait-ready.sh matches the tag the entrypoint logs at
# start and exits 2 on a wrong image; in that case deploy once more, now that the instance
# is running (A3_DEPLOY_NONCE makes it a new spec, so Cloud Run really replaces it).
if [ "${MAINTENANCE:-0}" = "1" ]; then
  echo "Maintenance mode: gateway not started, skipping the readiness wait."
  exit 0
fi
cd "$(dirname "$0")"
rc=0; sh wait-ready.sh "$TAG" "$T_DEPLOY" || rc=$?
if [ "$rc" = 2 ] && [ "${A3_REDEPLOY:-0}" != "1" ]; then
  echo "Old image is running. Deploying $TAG again onto the running instance (pass 2 of 2) ..."
  A3_REDEPLOY=1 exec sh deploy.sh "$TAG"
fi
[ "$rc" = 2 ] && echo "Still the wrong image after the second deploy. Paste this to Claude."
exit "$rc"
