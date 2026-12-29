#!/bin/sh
# wait-ready.sh <tag> [since]: wait until the container running image <tag> is up, then
# watch it for 5 more minutes (the v3.1 OOM loop killed each boot ~4.5 min in).
#   READY       = a container that logged tag=<tag> at start (after <since>) has loaded the
#                 a3-guard plugin AFTER that start, and the public /readyz returns 200.
#   STABLE      = no out-of-memory event or process exit in that container for 5 minutes.
#   WRONG IMAGE = a container started after <since> but without tag=<tag>: Cloud Run
#                 started the previously imported image (seen when an instance that had
#                 stopped was deployed and then started). Exit 2; deploy.sh then redeploys.
# <since> defaults to now (UTC). Matching on the tag (entrypoint logs it, deploy.sh passes
# A3_IMAGE_TAG) means an older container can't be mistaken for the new one.
set -u
TAG="${1:?usage: sh wait-ready.sh <tag> [since-UTC-ISO]}"
SINCE="${2:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"
PROJECT_ID="${PROJECT_ID:-your-project-id}"
URL="https://a3-agent-124327174012.us-west1.run.app/readyz"

q() { # q <filter> -> newest matching timestamp (empty if none)
  gcloud logging read "$1" --project "$PROJECT_ID" --freshness=3h --order desc --limit 1 \
    --format='value(timestamp)' 2>/dev/null
}
bad_since() { # any OOM or process exit after $1?
  q "timestamp>\"$1\" AND (textPayload:\"Out-of-memory\" OR jsonPayload.event=\"process_exited\")"
}

echo "Waiting for a container with tag=$TAG started after $SINCE ..."
n=0
while :; do
  n=$((n + 1))
  CS="$(q "jsonPayload.event=\"container_start\" AND jsonPayload.message:\"tag=$TAG \" AND timestamp>=\"$SINCE\"")"
  if [ -z "$CS" ]; then
    OTHER="$(q "jsonPayload.event=\"container_start\" AND timestamp>=\"$SINCE\"")"
    if [ -n "$OTHER" ]; then
      echo "$(date +%T) WRONG IMAGE: a container started at $OTHER without tag=$TAG (old image)."
      exit 2
    fi
    if [ $n -gt 24 ]; then echo "$(date +%T) GAVE UP: no container start in 6 min. Paste this to Claude."; exit 3; fi
    echo "$(date +%T) new container not started yet"; sleep 15; continue
  fi
  B="$(bad_since "$CS")"
  if [ -n "$B" ]; then echo "$(date +%T) FAILED: container from $CS crashed/OOM at $B. Paste this to Claude."; exit 1; fi
  GL="$(q "jsonPayload.event=\"guard_loaded\" AND timestamp>\"$CS\"")"
  CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$URL")"
  if [ -n "$GL" ] && [ "$CODE" = 200 ]; then break; fi
  echo "$(date +%T) started $CS; plugins loaded: ${GL:-not yet}; readyz $CODE"
  sleep 15
done
echo "$(date +%T) READY (tag=$TAG, container started $CS). Watching 5 min for crashes; SSH in now."

i=0
while [ $i -lt 20 ]; do
  sleep 15; i=$((i + 1))
  B="$(bad_since "$CS")"
  if [ -n "$B" ]; then echo "$(date +%T) FAILED: OOM/exit at $B. Paste this to Claude."; exit 1; fi
  echo "$(date +%T) ok ($((i * 15)) s / 300 s)"
done
echo "$(date +%T) STABLE: no crash for 5 min."
