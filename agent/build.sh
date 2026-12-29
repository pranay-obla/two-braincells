#!/bin/sh
# build.sh: build the agent image in Cloud Build and push it to Artifact Registry.
# Usage: sh build.sh <tag>      e.g. sh build.sh v1
# Use a NEW tag for every changed build, so the running image is always traceable.
set -eu

PROJECT_ID="${PROJECT_ID:-your-project-id}"
REGION="us-west1"
TAG="${1:?usage: sh build.sh <tag>}"
IMAGE="$REGION-docker.pkg.dev/$PROJECT_ID/a3/agent:$TAG"

cd "$(dirname "$0")"
echo "Building $IMAGE"
# .gcloudignore limits the upload to the Dockerfile, scripts and config.
# e2-highcpu-8: the build runs `openclaw config patch`, whose model check has a fixed
# 120 s timeout; 8 vCPUs keep it well under that (about $0.08 per 5-minute build).
gcloud builds submit . --project "$PROJECT_ID" --region "$REGION" --tag "$IMAGE" \
  --machine-type=e2-highcpu-8
echo "Built: $IMAGE"
