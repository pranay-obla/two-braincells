# The agent, file by file

Everything in this folder ends up in one container image. `build.sh` uploads it to Cloud Build, `deploy.sh` runs it as a Cloud Run Instance, and inside the container `entrypoint.sh` starts and supervises the rest. The [main README](../README.md) explains the design; this page explains where each part of it lives.

## Image and lifecycle

`Dockerfile` builds the image in two stages. The first stage only supplies the official Tailscale binaries. The second starts from `node:24.22.1-bookworm-slim`, installs `ca-certificates`, `tini` and `curl`, copies in `tailscaled` and `tailscale`, downloads gog 0.48.0 and checks it against its published SHA-256, installs OpenClaw 2026.10.9 globally and the matching Discord plugin, and copies this folder's code to `/app`. Application files stay owned by root and read-only for the runtime user `node` (uid 1000). The last step applies `config/openclaw.patch.json5` at build time and refreshes the plugin registry, because applying the config at boot timed out on a small instance. The entrypoint runs under `tini`, which forwards signals and reaps zombie processes.

`entrypoint.sh` is the container's main process. In order, it logs the image tag and an isolation report, checks the bucket mount, starts Tailscale in userspace mode, starts the sidecar, pulls backups from the bucket and restores the newest one, installs the persona files and skills, stores the Google OAuth client, applies the exec allowlist (refusing to start if that fails), starts the OpenClaw gateway on loopback, and then supervises everything every 5 seconds. It also runs the 15-minute backup loop, watches for manual and pre-deploy backup triggers, and handles SIGTERM with a final backup. With `A3_MAINTENANCE=1` it skips the gateway, which leaves the CLI free for sign-ins over SSH. `RESTART_EVERY_SEC` enables planned restarts and is off by default.

`sidecar.mjs` does two jobs with only Node's standard library. It forwards TCP connections from `127.0.0.1:11435` through tailscaled's SOCKS5 proxy to Ollama on the laptop, because OpenClaw's Ollama provider can't use a proxy itself. It never reads or logs what it forwards. It also runs the public health server on port 8080: `/healthz` and `/health` for liveness, `/readyz` for gateway readiness, and `/local`, which reports whether the laptop's Gemma answered the last probe. The probe runs every 60 seconds and counts the laptop as up only if Ollama lists the `gemma4-a3:e4b` model.

`build.sh` submits this folder to Cloud Build on an `e2-highcpu-8` machine and tags the image in Artifact Registry. `.gcloudignore` limits that upload to the Dockerfile, scripts, `config/`, `plugins/`, `workspace/` and `bin/`, so nothing else on disk is ever sent.

`deploy.sh` asks the running agent for a backup through a trigger file on the bucket and waits for the `backup_ok pre-deploy` log line, then deploys the instance with 4 vCPU, 4 GiB, restart policy Always, the secrets from Secret Manager, the bucket mount and a startup probe. If the instance was stopped, it starts it, retrying up to three times. Finally it runs `wait-ready.sh`, and if the wrong image came up it deploys once more onto the running instance. The comment block in the middle of the file records why each setting has the value it has.

`wait-ready.sh` polls Cloud Logging until a container that logged this exact image tag has loaded the guard plugin and `/readyz` returns 200, then watches for five more minutes for an out-of-memory kill or a process exit. It exits with code 2 when an older image started, which tells `deploy.sh` to redeploy.

## Plugins

Both plugins are written against OpenClaw's public plugin SDK, and each keeps its decision logic in a separate file with no OpenClaw imports, so it can be tested with plain Node.

`plugins/a3-router/` decides where each turn runs. `router-core.js` holds the regular expressions and the ordered rules, `index.js` wires them into five hooks (`before_model_resolve` to decide and override the model, `before_prompt_build` to strip tools from local and held turns, `before_agent_run` to block held turns before any model reads them, `before_agent_reply` as a last guard on the channel path, and `model_call_ended` to log outcomes and start a cooldown after a real 429), and `test-router.mjs` checks 23 routing cases plus the local note. Decisions are cached for 15 minutes per run.

`plugins/a3-guard/` controls shell commands. `guard-core.js` blocks environment overrides, raw `gog` calls and shell operators around a send, blocks every send from a scheduled job, and marks a well-formed `a3-mail-send <draftId>` for approval. `index.js` runs that check in `before_tool_call` on `exec` with priority 100, previews the draft's recipients with `a3-mail-send --describe`, refuses anything off the allowlist, and otherwise returns an approval request with a 10-minute timeout and only Allow once and Deny. `test-guard.mjs` checks 13 cases.

Each plugin also has an `openclaw.plugin.json` manifest and a `package.json`.

## Commands the agent may run (`bin/`)

`a3-lib.mjs` is shared by every wrapper. It runs `gog` with an argument array and no shell, adds `--account`, `--no-input` and `--color never` to every call, loads gog's settings from the container's own environment, reads the recipient allowlist, parses flags strictly (any unknown option is an error), and writes audit lines under component `a3-mail`. Test overrides such as a fake `gog` only work outside the container.

| File | Purpose |
|---|---|
| `a3-mail-list` | List messages from a Gmail query, by default unread inbox mail from the last 7 days |
| `a3-mail-read` | Read one message, wrapped in untrusted-content markers |
| `a3-mail-draft` | Save a draft to allowlisted recipients only; never sends |
| `a3-mail-send` | Send a draft after approval, or `--describe` it without sending; re-checks the allowlist itself |
| `a3-cal-events` | List calendar events in Pacific time for today, tomorrow, the week or a window |
| `a3-alerts` | Read-only check for urgent mail, meetings within 60 minutes and deadlines within 3 days |
| `a3-cron-sync` | Admin script, run over SSH, that registers the three scheduled jobs. It is not on the agent's allowlist |
| `package.json` | Marks the folder as ES modules |

## Configuration (`config/`)

`openclaw.patch.json5` holds every OpenClaw setting, with comments explaining each choice: the gateway on loopback behind Tailscale Serve, Discord limited to one user and one server with approval cards sent to that user's DM, plugin approvals routed to Discord, the Ollama provider pointed at the sidecar with a 32K context and a 30-minute keep-alive, the cloud model chain and a pinned utility model, the heartbeat and memory flush turned off, an exclusive plugin allowlist (`openai`, `ollama`, `discord`, `memory-core`, `a3-router`, `a3-guard`), memory "dreaming" disabled, encrypted backups to a local folder, and exec in allowlist mode. Secrets appear only as references to environment variables.

`exec-approvals.json5` is the exec allowlist: the six `/app/bin/a3-*` paths, with every other command denied and no prompt to ask. `recipient-allowlist.txt` is the single address drafts and sends may go to.

`jobs/` holds the prompts for the three scheduled jobs (`morning-briefing.md`, `eod-recap.md`, `alert.md`) and `alerts-trigger.js`, the condition watcher that runs `a3-alerts`, keeps the last 300 announced keys, reports a failed check once per day, and wakes the agent only for new items.

## Persona and skills (`workspace/`)

`SOUL.md`, `IDENTITY.md` and `AGENTS.md` describe who the agent is and how it behaves, and are reinstalled from the image on every boot. `USER.md` and `MEMORY.md` describe the fictional owner and durable facts; they are seeded once and then owned by the agent.

The three skills are folders with a `SKILL.md` each. `braincell-email` teaches the mail commands and the rules around drafting and sending. `braincell-calendar` teaches the calendar command plus conflict detection, free slots, meeting prep and deadlines. `open-meteo-weather` fetches weather from Open-Meteo with no key and falls back to wttr.in; it is also [published on ClawHub](https://clawhub.ai/pranay-obla/skills/open-meteo-weather).
