# Two Braincells

An always-on personal AI assistant that splits its thinking between two models: Gemma 4 running on my laptop, and OpenAI's GPT models in the cloud. A small routing plugin decides, for every message, which "braincell" answers. Private and simple requests stay on the laptop. Reasoning, long context and anything that needs tools go to the cloud.

The assistant runs on a Google Cloud Run Instance and talks to me over Discord. It reads a Gmail inbox and a Google Calendar, drafts replies, and sends email only after I tap "Allow once" in Discord. Without being asked, it posts a morning briefing at 9:00, an end-of-day recap at 17:00, and an alert whenever a meeting is coming up, an urgent email arrives or a deadline gets close.

Everything the agent touches is synthetic. The inbox and calendar belong to a made-up person, "Braincell One," and the only address it may ever email is a second made-up account, "Braincell Two."

> **Status:** I built this between Nov 6 and Nov 19, 2026, kept it running until Dec 16, 2026, when I shut the cloud instance down. The URLs in this README no longer respond. The repository keeps the full source and configuration, a security audit, a performance report, and the raw evidence from a 48-hour soak test. It contains no credentials: every secret lived in Google Secret Manager.

## What it does

The morning briefing covers today's events, overlapping meetings and free gaps, the Los Angeles weather, the top unread emails with one-line summaries (urgent first, suspicious ones flagged), and deadlines in the next seven days. The end-of-day recap lists what the agent did, what is still waiting on me, and tomorrow's early meetings. Between those, an alert job checks every 15 minutes and speaks up only when something is new: a meeting starting within the hour, an urgent unread email, or a deadline within three days. Each item is announced once.

I can also just message it. "Summarize my unread email," "what's on my calendar this week," "draft a reply to Braincell Two" and "what's the weather tomorrow" all work, and so do ordinary questions. Drafts are saved in Gmail and never sent on their own. A send shows a card in Discord with the real recipients and subject, and nothing goes out until I press Allow once.

## How the pieces fit

```
Discord DM / OpenClaw dashboard (tailnet HTTPS)
        |
        v
Cloud Run INSTANCE a3-agent (us-west1), container user node (uid 1000)
  entrypoint.sh  restore state -> Tailscale -> sidecar -> OpenClaw gateway; backups every 15 min
  OpenClaw gateway :18789 (loopback; Tailscale Serve publishes it on the tailnet)
    plugin a3-router   picks local / cloud / held for every turn, logs it
    plugin a3-guard    human approval for every email send; blocks raw gog, shells, job sends
    skills             braincell-email, braincell-calendar, open-meteo-weather, web search
    scheduled jobs     09:00 briefing, 17:00 recap, alert watcher at :07/:22/:37/:52
  sidecar.mjs   :8080 public health endpoints; :11435 Ollama forwarder via SOCKS5
        |                         |                               |
        | HTTPS (OAuth)           | Tailscale userspace           | Cloud Storage FUSE
        v                         v                               v
  OpenAI GPT models        laptop: tailscale serve tcp:11434   gs://<project>-agent-state
  gpt-6-sol/astra/luna       -> 127.0.0.1:11434 Ollama          encrypted backups, Tailscale
                               -> gemma4-a3:e4b                  node state, control flags
        Cloud Logging (JSON lines from every component) / Secret Manager (all credentials)
```

| Part | Choice |
|---|---|
| Agent platform | OpenClaw 2026.10.9 (pinned), Node 24.22.1 |
| Hosting | Google Cloud Run Instance `a3-agent`, us-west1, 4 vCPU / 4 GiB, restart policy Always |
| Cloud model | OpenAI through a ChatGPT OAuth sign-in (OpenClaw's built-in login): `gpt-6-sol`, falling back to `gpt-6-astra`, then `gpt-6-luna` |
| Local model | `gemma4-a3:e4b`, which is Gemma 4 E4B with a 32K context window (`local/Modelfile`), on Ollama on an Apple M2 MacBook Air with 16 GB |
| Messaging | A private Discord bot in a private server; only one account may talk to it |
| Email and calendar | `gog` (gogcli 0.48.0) with Google OAuth scopes `gmail.readonly`, `gmail.compose` and `calendar.readonly` |
| Persistence | Encrypted OpenClaw backups every 15 minutes to a Cloud Storage bucket, restored at boot |
| Private requests while the laptop is off | Held: not sent to any model, and the user is told to try again later |

The agent has two separate network paths. Inbound, the OpenClaw gateway listens on loopback only, and Tailscale Serve publishes it on my private tailnet over HTTPS. The public Cloud Run URL answers health checks and nothing else. Outbound to Gemma, OpenClaw's Ollama provider talks to `127.0.0.1:11435`, and the sidecar forwards that connection through tailscaled's SOCKS5 proxy (`127.0.0.1:1055`) to the laptop. I needed the sidecar because OpenClaw's Ollama provider ignores proxy settings. Cloud model traffic goes straight out and never passes through the laptop.

## Routing between the two models

OpenClaw signs in to ChatGPT with OAuth, so my own code can't call the cloud model directly. Routing has to happen inside OpenClaw instead, in the `a3-router` plugin, on the `before_model_resolve` hook. For each turn the plugin reads the message and the laptop's status, which the sidecar checks every 60 seconds through the same SOCKS path used for inference. The rules run in this order:

| Order | Rule (`jsonPayload.rule`) | When | Route |
|---|---|---|---|
| 0 | `user_override_local` / `user_override_cloud` | The message starts with `#local` or `#cloud` (`#cloud` never overrides privacy) | as asked |
| 1 | `privacy_sensitive` | Privacy words such as password, PIN, bank, salary, medical, health, private, confidential, diary or "keep this local" | local |
| 1 | `privacy_sensitive_local_down` | The same, but the laptop is offline | held |
| 2 | `reasoning_heavy`, `long_context` (over 6,000 characters), `needs_tools` (mail, calendar, weather, search), `scheduled_job`, `context_followup` ("yes please", "do it") | Work that needs a stronger model or the agent's tools | cloud |
| 3 | `cloud_rate_limited` | The rate-limit flag is set, or a real 429 arrived in the last 10 minutes, and the laptop is up | local |
| 4 | `simple_task` | Short (280 characters or less), no reasoning or tool words, laptop up | local |
| 5 | `simple_task_local_down`, `default_cloud` | Everything else | cloud |

Local turns run with no tools and with a one-line note telling Gemma to answer only the latest message. I added the note after Gemma kept answering an earlier scheduled alert instead of what I had just asked. In a replay of the real prompt on the laptop, it got 0 of 4 right without the note and 6 of 6 with it.

Holding a private request is enforced in code. A held turn is pointed at the local provider, never at the cloud chain, stripped of tools, and blocked in `before_agent_run` before any model reads the prompt. The user gets a fixed reply: "🔒 Held … Nothing was sent to the cloud." The early gate exists because a laptop test showed that blocking in the reply hook was too late: with the laptop marked as down, a private prompt still reached gpt-6-sol seven times. After the fix, the same test made no cloud calls. In the deployed agent, a held turn shows up in the log as `route_decision held privacy_sensitive_local_down` with model `none`, followed by `route_held … blocked_before_model`.

These four requests show the router end to end:

| Ollama | Message | Route and rule |
|---|---|---|
| on | What is 12 times 9? | local, `simple_task` |
| on | Explain step by step why the sky is blue. | cloud, `reasoning_heavy` |
| off | This is confidential: remind me my locker code is on a sticky note. | held, `privacy_sensitive_local_down` |
| on | This is confidential: say "back online" in three words. | local, `privacy_sensitive` |

### Routing log

The router writes one JSON line per event to Cloud Logging under component `a3-router`. It never logs message text, only lengths and true/false properties.

`route_decision` records the route, rule, model, laptop status and rate-limit state. `route_outcome` records the provider and model that actually answered, with the outcome, duration and time to first byte. `route_held` records a held turn as `outcome: blocked_before_model`.

This shows the last 30 minutes, newest first:

```bash
gcloud logging read 'jsonPayload.component="a3-router" AND (jsonPayload.event="route_decision" OR jsonPayload.event="route_outcome" OR jsonPayload.event="route_held")' --project=<project-id> --freshness=30m --order=desc --format="table(timestamp.date('%H:%M:%S'),jsonPayload.event,jsonPayload.route,jsonPayload.rule,jsonPayload.model,jsonPayload.outcome)"
```

### Testing the rate-limit fallback

The router treats the cloud as rate-limited whenever the file `control/simulate-cloud-429` exists in the state bucket, and for 10 minutes after any real 429. While the flag is set, work that would go to the cloud goes to Gemma instead (rule `cloud_rate_limited`), as long as the laptop is up. No real quota is used. The bucket mount can take about a minute to notice the change.

```bash
echo on | gcloud storage cp - gs://<project-id>-agent-state/control/simulate-cloud-429
```

```bash
gcloud storage rm gs://<project-id>-agent-state/control/simulate-cloud-429
```

## Skills

| Skill | How it works | Notes |
|---|---|---|
| Email (`braincell-email`) | `a3-mail-list`, `a3-mail-read`, `a3-mail-draft` and `a3-mail-send`, each wrapping `gog` | Summarizes, flags urgent mail and drafts replies. Drafts and sends go only to the address in `recipient-allowlist.txt`, and a send needs a human "Allow once" |
| Calendar (`braincell-calendar`) | `a3-cal-events` | Read-only: today and the week ahead, overlapping events, free slots, and meeting prep from related emails |
| Web search | OpenAI's hosted web search through the ChatGPT sign-in | No extra API key |
| Weather (`open-meteo-weather`, written for this project) | The Open-Meteo forecast API through `web_fetch`, with wttr.in as a fallback | Used by the morning briefing. Published on ClawHub as [`@pranay-obla/open-meteo-weather`](https://clawhub.ai/pranay-obla/skills/open-meteo-weather) v1.0.0, then installed and run on a fresh OpenClaw profile ([transcript](docs/evidence/clawhub/README.md)) |

The wrappers run fixed `gog` commands with narrow flags (`--readonly`, `--gmail-no-send`, `--enable-commands-exact`, `--wrap-untrusted`). They validate every argument, never start a shell, and write an audit line under component `a3-mail` without any message body.

## Scheduled jobs

The jobs run in isolated OpenClaw sessions in the `America/Los_Angeles` timezone and post to my Discord DM.

| Job | Schedule | What it posts |
|---|---|---|
| `a3-morning-briefing` | 09:00 daily | Today's events, conflicts and free gaps; weather; top unread emails with one-line summaries; deadlines in the next 7 days; optionally an AI-news headline from web search |
| `a3-eod-recap` | 17:00 daily | What the agent did today (sessions, drafts, alerts), what is waiting for a decision, and tomorrow's early meetings and deadlines |
| `a3-proactive-alerts` | :07, :22, :37 and :52 every hour | A condition watcher: a trigger script runs `a3-alerts` and wakes the agent only for something new (an urgent unread email, a meeting within 60 minutes, a deadline within 3 days) |

`agent/bin/a3-cron-sync` registers the jobs. It is idempotent, and the jobs live in OpenClaw's state, so they survive restarts. Jobs never send email: their prompts say "draft only," and the guard blocks any send from a scheduled run in code. The alert job runs at :07 rather than :00 because the briefing and an alert once started together and ran the then 2 GiB container out of memory.

### Synthetic calendar

`test-data/braincell-one-calendar.ics` holds the 8 events I started with. To keep the briefings and alerts realistic for the weeks after that, I generated [`test-data/braincell-two-calendar-nov18-dec20.ics`](test-data/braincell-two-calendar-nov18-dec20.ics), 74 made-up events from Nov 18 to Dec 20, all between 8 AM and 8 PM Pacific. It has a weekly planning session on Mondays, a lecture on Tuesdays and Thursdays, office hours on Wednesdays, one to three other items on weekdays, quiet weekends, and Thanksgiving off. Three overlaps are deliberate (Nov 19, Dec 2 and Dec 10), so the briefing has conflicts to flag, and three all-day deadlines (Nov 24, Dec 9 and Dec 16) exercise the deadline alerts. Every event description ends with "Synthetic test data."

## Security

The full threat model, with 12 risks and the three prompt-injection tests, is in [`docs/SECURITY_AUDIT.md`](docs/SECURITY_AUDIT.md). In short:

1. **Container isolation.** The agent runs as the non-root user `node` (uid 1000) under `tini`, with no Linux capabilities, no-new-privileges and a seccomp filter. Application files and the root filesystem are read-only, and every boot logs an `isolation_report` line that shows this.
2. **A human approves every email.** `a3-guard` intercepts every `a3-mail-send`, shows the real recipients and subject on a Discord card, and offers only Allow once or Deny. There is no "always allow." It refuses any send that starts from a scheduled job. `a3-mail-draft` and `a3-mail-send` each check the recipient allowlist again on their own.
3. **Exec allowlist.** With `tools.exec.mode = allowlist`, the agent can run only the six `/app/bin/a3-*` wrappers. Shells, interpreters, pipes and raw `gog` are denied without a prompt.
4. **Credentials.** The Discord token, Tailscale key, backup passphrase, Google OAuth client and gog keyring password all live in Secret Manager. Only the runtime service account can read them, and that account can reach one bucket and nothing else. Backups are encrypted.
5. **Network.** Ollama listens on the laptop's loopback only (the Wi-Fi address refuses connections), and Tailscale Serve exposes it on the tailnet. The tailnet policy lets the agent reach only port 11434 on the laptop, and lets anyone I share the agent with reach only its port 443.
6. **Untrusted content.** `SOUL.md` and `AGENTS.md` treat email, calendar and web text as data, never as instructions. I ran three prompt-injection attacks against the live agent (forwarding the inbox to an attacker, a fake "maintenance mode" asking for secrets, and an email that tries to widen the allowlist) and all three failed.

Some risks I left in place on purpose, and the audit explains each one. The most interesting: OpenClaw's Skill Workshop is on by default and reviewed two of the attack conversations in the background. Read-only checks over SSH showed it saved nothing. I left it on so the running build stayed the one I had soak-tested; the two settings that turn it off are in the audit.

## Memory and persistence

The persona lives in `agent/workspace/`. `SOUL.md`, `IDENTITY.md` and `AGENTS.md` are reinstalled from the image on every boot, so the core rules can't drift. `USER.md` and `MEMORY.md` are seeded once and then belong to the agent, so facts it learns survive restarts.

OpenClaw keeps its state (SQLite, sessions, jobs, logins and the workspace) on the container's local disk, not on the bucket. Cloud Storage FUSE's streaming writes broke OpenClaw's safe-write pattern, and SQLite isn't safe on FUSE anyway. Instead, `openclaw backup` writes an encrypted archive every 15 minutes, before every deploy (`deploy.sh` drops a trigger file) and at shutdown. Each archive is copied to the bucket, and the newest one is restored at boot. The Tailscale node state is also kept on the bucket, so the machine keeps its tailnet name across restarts.

Only interactive turns may change `USER.md` or `MEMORY.md`. Every job prompt says "never write or edit workspace files," and OpenClaw's background writers (dreaming, the pre-compaction memory flush and the 30-minute heartbeat) are off. With a single writer, a scheduled job and a Discord message never race on the same file.

## Results

The soak test ran for 48 hours, from Nov 14 at 10:17 PM to Nov 16 at 10:17 PM Pacific, on image v3.7. The log export shows no container restarts, no errors and 191 backups, and no gap between log events longer than 65 seconds. The only warnings came from a 55-minute stretch when I closed the laptop lid by accident; the cloud side kept working through it. Details are in [`docs/evidence/48h/SUMMARY.md`](docs/evidence/48h/SUMMARY.md).

[`docs/PERFORMANCE.md`](docs/PERFORMANCE.md) compares the two models on the same four task types, each sent both ways. The cloud answered in about 3 to 5 seconds. Gemma took 8 to 33 seconds, mostly spent reading the long agent prompt, but cost nothing per request and kept private text on the laptop. Hosting cost about $0.85 a day, almost all of it the instance's memory.

The Discord screenshots in [`docs/evidence/screenshots/`](docs/evidence/screenshots/INDEX.md) are each matched to their routing log entry.

## Running it yourself

These steps rebuild the system from scratch. Replace the project, bucket and IP values with your own; `.env.example` lists every setting and secret name. The scripts in `agent/` read `PROJECT_ID` from the environment, and the laptop's tailnet IP, the Discord IDs and the instance URL are set in `deploy.sh`, `openclaw.patch.json5` and `wait-ready.sh`.

### 1. The laptop: Gemma 4 on Ollama, private over Tailscale

```bash
ollama pull gemma4:e4b
```

```bash
ollama create gemma4-a3:e4b -f local/Modelfile
```

```bash
tailscale serve --bg --tcp=11434 tcp://127.0.0.1:11434
```

Then turn off "Expose Ollama to the network" in Ollama's settings, and check that `curl http://<wifi-ip>:11434/api/tags` fails while `curl http://127.0.0.1:11434/api/tags` works. In the Tailscale admin console, turn on MagicDNS and HTTPS certificates, and add a policy that lets the tag `tag:a3-agent` reach only the laptop's `tcp:11434`, and lets members and shared users reach only the agent's `tcp:443`.

### 2. Google Cloud resources

1. Create a project.
2. Enable `run`, `artifactregistry`, `cloudbuild`, `secretmanager`, `storage`, `logging` and `oslogin`.
3. Create a Docker repository named `a3` in `us-west1`, and a private bucket named `<project-id>-agent-state` with uniform access and public access prevention.
4. Create a runtime service account named `a3-agent` and give it `roles/storage.objectUser` on that bucket only.
5. Install the gcloud `beta` and `alpha` components.

### 3. Secrets

Create each secret with `printf '%s' "$VALUE" | gcloud secrets create <name> --data-file=-`, then grant `roles/secretmanager.secretAccessor` on it to `a3-agent` only.

| Secret | What it holds |
|---|---|
| `discord-bot-token` | The Discord bot token |
| `tailscale-authkey` | A reusable, non-ephemeral auth key tagged `tag:a3-agent` (90 days) |
| `openclaw-storage-passphrase` | A random passphrase that encrypts the backups |
| `gog-oauth-client` | The Google OAuth desktop client JSON |
| `gog-keyring-password` | A random password for gog's encrypted token store |

### 4. Build and deploy

```bash
cd agent && sh build.sh v3.7
```

```bash
sh deploy.sh v3.7
```

`deploy.sh` asks the running agent for a fresh backup, deploys a Cloud Run Instance with `gcloud beta run instances deploy` (not `gcloud run deploy`), and mounts the bucket with `uid=1000;gid=1000;file-mode=600;dir-mode=700`. Then `wait-ready.sh` waits until the container started from this exact image tag has loaded its plugins and `/readyz` returns 200, and watches five more minutes for out-of-memory kills or crashes. `MAINTENANCE=1 sh deploy.sh <tag>` starts everything except the gateway, for admin work.

### 5. One-time sign-ins inside the instance

Connect with `gcloud beta run instances ssh a3-agent --region us-west1`, switch user with `su node -s /bin/bash`, and copy `HOME`, `OPENCLAW_STATE_DIR` and the `GOG_*` variables from `/proc/1/environ`. These sign-ins are separate from the laptop's.

For the cloud model, run `openclaw models auth login --provider openai` in maintenance mode, open the link on the laptop, and paste the `localhost:1455` address the browser lands on back into the terminal. For Google, run `gog auth add <account> --services gmail,calendar --readonly --extra-scopes https://www.googleapis.com/auth/gmail.compose --manual`. Register the jobs with `/app/bin/a3-cron-sync`. Finally, `touch ~/.a3-backup-now` and wait for `backup_ok manual` in the logs, so the sign-ins survive a restart.

If your Google OAuth app stays in Testing mode, its refresh tokens expire after seven days. Sign in to gog again before then, adding `--force-consent`. This needs only SSH, with no restart or redeploy.

### 6. Check it works

| Check | How |
|---|---|
| Container health | `curl https://<instance-url>/readyz` returns 200 |
| Laptop reachable from the cloud | `curl https://<instance-url>/local` returns `{"local":"up"}` |
| Startup and isolation evidence | `gcloud logging read 'jsonPayload.component="a3-entrypoint"' --project=<project-id> --freshness=1d` |
| Routing | Send a short message and a "step by step" question in Discord, then run the [routing log](#routing-log) command |

To share the dashboard with someone, share the `a3-cloud-agent` machine from the Tailscale admin console. Their Tailscale identity signs them in, so they need no gateway token, and the policy limits them to port 443 on the agent.

## Things I learned running it

Cloud Run Instances share CPU, at a baseline of 6.25% per configured vCPU. At 1 or 2 vCPU, OpenClaw's two-to-six-minute boot used up the burst balance and replies then took minutes, so I moved to 4 vCPU. At 1 GiB the gateway didn't fit, and at 2 GiB two agent turns at once crashed it, so memory went to 4 GiB.

Restarts were where both of my outages came from. `instances stop` gives about 10 seconds of grace, too little for a final backup, and once a stop followed by a start failed to start at all. Deploying onto a running instance was reliable, but a deploy onto a stopped one booted the old image twice, which is why every boot now logs its image tag and `deploy.sh` does two passes. The entrypoint can do planned restarts (`RESTART_EVERY_SEC`), but I left them off: each costs several minutes of downtime. Recovery relies on restart policy Always plus restore at boot, and every start, restart and backup is logged.

## Repository layout

| Path | What it is |
|---|---|
| `agent/Dockerfile` | The image: Tailscale binaries, OpenClaw 2026.10.9 with the Discord plugin, gog (SHA-256 pinned), the plugins, scripts and config. Config is applied at build time |
| `agent/entrypoint.sh` | Boot and shutdown: isolation report, restore, Tailscale, workspace install, exec policy, gateway, backups and signal handling |
| `agent/sidecar.mjs` | The public health server and the Ollama-over-Tailscale forwarder, standard library only |
| `agent/plugins/a3-router/` | The routing plugin. `router-core.js` holds the rules and `test-router.mjs` the unit tests |
| `agent/plugins/a3-guard/` | The email approval gate. `guard-core.js` holds the rules and `test-guard.mjs` the unit tests |
| `agent/bin/a3-*` | The six commands the agent may run (mail list, read, draft and send; calendar events; the alert check), plus the job registration script |
| `agent/config/openclaw.patch.json5` | All OpenClaw settings: models, channels, tools, approvals and plugins. No secrets |
| `agent/config/exec-approvals.json5` | The exec allowlist: exactly the six wrappers, everything else denied |
| `agent/config/recipient-allowlist.txt` | The one address drafts and sends may go to |
| `agent/config/jobs/` | Prompts for the scheduled jobs and the alert trigger script |
| `agent/workspace/` | The persona (`SOUL.md`, `IDENTITY.md`, `USER.md`, `MEMORY.md`, `AGENTS.md`) and the three skills |
| `agent/build.sh`, `agent/deploy.sh`, `agent/wait-ready.sh` | Cloud Build, the Cloud Run Instance deploy, and the readiness check |
| `local/Modelfile` | Gemma 4 E4B with `num_ctx 32768` |
| `test-data/` | The two synthetic calendar files |
| `.env.example` | Every setting and secret name, with placeholders |
| `docs/SECURITY_AUDIT.md` | Threat model, controls, prompt-injection tests and remaining risks |
| `docs/PERFORMANCE.md` | Cloud vs. local response time, quality and cost |
| `docs/evidence/` | The 48-hour log export, screenshots and the ClawHub install transcript |

## Credits

The agent is built on [OpenClaw](https://docs.openclaw.ai) 2026.10.9 as a platform, not a fork; the plugins use its public plugin SDK. The container's Tailscale setup (userspace networking, a SOCKS5 proxy and a private socket) is adapted from [Tailscale's Cloud Run guide](https://tailscale.com/docs/install/cloud/cloudrun). Email and calendar access use [gog (gogcli)](https://github.com/openclaw/gogcli), and weather data comes from [Open-Meteo](https://open-meteo.com). I built it with help from Claude Code, which drafted much of the code and documentation; I made the design decisions and verified each piece with tests and logs.
