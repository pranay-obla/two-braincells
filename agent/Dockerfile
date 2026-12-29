# Two Braincells: OpenClaw personal assistant for Cloud Run Instances.
# Built remotely with Cloud Build (see build.sh); never contains secrets.

# Stage 1: official Tailscale binaries only.
# Adapted from https://tailscale.com/docs/install/cloud/cloudrun to copy the
# binaries into our own runtime image.
FROM tailscale/tailscale:stable AS tailscale

# Stage 2: runtime. Node 24.22.1 matches OpenClaw 2026.10.9's engine
# requirement.
FROM node:24.22.1-bookworm-slim

ARG OPENCLAW_VERSION=2026.10.9

# Minimal OS tools: TLS roots, tini (signal forwarding / zombie reaping),
# curl for health checks in the entrypoint.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates tini curl \
 && rm -rf /var/lib/apt/lists/*

COPY --from=tailscale /usr/local/bin/tailscaled /usr/local/bin/tailscaled
COPY --from=tailscale /usr/local/bin/tailscale  /usr/local/bin/tailscale

# gog (gogcli): Gmail + Google Calendar CLI used by OpenClaw's bundled gog skill
# for email and calendar. Pinned release, verified against its published SHA-256.
ARG GOG_VERSION=0.48.0
ARG GOG_SHA256=8809d2f4fe95a0299b1a2a5c6bc912c4aba4b90a7b5e2c1f5cf11b9945a50004
RUN curl -fsSL -o /tmp/gog.tgz "https://github.com/openclaw/gogcli/releases/download/v${GOG_VERSION}/gogcli_${GOG_VERSION}_linux_amd64.tar.gz" \
 && echo "${GOG_SHA256}  /tmp/gog.tgz" | sha256sum -c - \
 && tar -xzf /tmp/gog.tgz -C /usr/local/bin ./gog \
 && chmod 0755 /usr/local/bin/gog && rm /tmp/gog.tgz

# Pinned OpenClaw, installed as root into the global prefix (read-only for the
# runtime user).
RUN npm install -g "openclaw@${OPENCLAW_VERSION}" --allow-scripts=openclaw \
 && npm cache clean --force

# App files are owned by root and only readable by the agent user, so a
# compromised agent cannot rewrite its own startup code. Writable paths are
# limited to the agent's home and the Tailscale socket directory.
COPY entrypoint.sh sidecar.mjs /app/
COPY config /app/config
# Our own router plugin (loaded from this path via plugins.load.paths) and the
# workspace files the entrypoint installs at boot (see entrypoint.sh).
COPY plugins /app/plugins
COPY workspace /app/workspace-seed
# The only commands the agent may execute (exec allowlist): Gmail/Calendar wrappers.
COPY bin /app/bin
RUN chmod 0555 /app/entrypoint.sh /app/bin/a3-mail-list /app/bin/a3-mail-read /app/bin/a3-mail-draft \
      /app/bin/a3-mail-send /app/bin/a3-cal-events /app/bin/a3-alerts /app/bin/a3-cron-sync \
 && chmod -R a+rX /app \
 && mkdir -p /var/run/tailscale /home/node/.openclaw /home/node/.tailscale \
 && chown node:node /var/run/tailscale /home/node/.openclaw /home/node/.tailscale

# Run everything as the unprivileged `node` user (uid 1000) from the base image.
USER node
WORKDIR /home/node
ENV HOME=/home/node \
    NODE_ENV=production \
    OPENCLAW_STATE_DIR=/home/node/.openclaw \
    STATE_MOUNT=/mnt/agent-state \
    GATEWAY_PORT=18789 \
    PORT=8080 \
    PATH=/app/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    GOG_HOME=/home/node/.openclaw/gog \
    GOG_KEYRING_BACKEND=file \
    DBUS_SESSION_BUS_ADDRESS=disabled:
# GOG_HOME sits inside the OpenClaw state dir, so the Gmail/Calendar refresh token
# (encrypted by gog with GOG_KEYRING_PASSWORD) is included in the encrypted backups.

# Official plugins that ship separately from core, pinned to the same release:
#   discord: the Discord channel (v1 logged "no channel plugin is installed")
#   (codex was installed through v2.4; removed in v2.5 because ChatGPT models now run
#    on OpenClaw's own runtime, see agents.defaults.models in the config)
# Baked into the image because state backups do not include plugin code.
RUN openclaw plugins install "npm:@openclaw/discord@${OPENCLAW_VERSION}" --pin \
 && npm cache clean --force

# Apply the agent config at BUILD time, not at boot. With the codex plugin installed,
# `config patch` checks each new model name by loading the model registries, which
# has a fixed 120 s timeout. On Cloud Run's 1 vCPU that timed out and v2 crash-looped
# ("prepared model runtime publication (model registries) timed out").
# The patch stores env-var NAMES for secrets (SecretRefs), never their values.
# Then re-index plugins so the saved registry matches the plugins.allow list.
RUN openclaw config patch --file /app/config/openclaw.patch.json5 \
 && openclaw plugins registry --refresh

EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "--", "/app/entrypoint.sh"]
