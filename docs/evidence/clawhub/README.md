# Advanced integration: custom skill published to ClawHub

| | |
|---|---|
| **Skill** | `open-meteo-weather`: current conditions and a 2-day forecast for any city from the free Open-Meteo API (no key, no account), with a wttr.in fallback. Uses only the `web_fetch` tool. |
| **Public location** | <https://clawhub.ai/pranay-obla/skills/open-meteo-weather> |
| **Pinned version** | **1.0.0** (install with `openclaw skills install @pranay-obla/open-meteo-weather --version 1.0.0`) |
| **Source in this repo** | [`agent/workspace/skills/open-meteo-weather/SKILL.md`](../../../agent/workspace/skills/open-meteo-weather/SKILL.md), the same file the deployed agent (v3.7) uses for its morning briefing |
| **Published** | 2026-11-17 07:41 UTC with ClawHub CLI 0.26.0; moderation CLEAN at once, public at 07:47 UTC after the AI review (`scanner.llm.clean`) |
| **Install-time audit** | "Outcome: Safe" ([report](https://clawhub.ai/pranay-obla/skills/open-meteo-weather/security-audit?version=1.0.0)) |
| **License** | MIT-0 (ClawHub default) |

## How it was published

```bash
npm i -g clawhub@0.26.0
clawhub login            # GitHub device sign-in
clawhub skill publish "<absolute path>/agent/workspace/skills/open-meteo-weather" \
  --slug open-meteo-weather --name "Open-Meteo Weather (keyless)" --version 1.0.0 \
  --changelog "First release: ..."      # preceded by the same command with --dry-run
clawhub inspect @pranay-obla/open-meteo-weather   # shows v1.0.0, Moderate CLEAN
```

The skill has no credentials, no personal data and no machine-specific paths, so anyone can install it as is.

## Fresh install and run

Full transcript: [fresh-install-transcript.txt](fresh-install-transcript.txt). It was recorded on the laptop in a new OpenClaw profile (`openclaw --profile a3fresh`, state in `~/.openclaw-a3fresh`), created by non-interactive onboarding with no channels, no daemon and no extra skills. The install came from ClawHub, not from a local path or a direct SKILL.md URL.

1. `openclaw --profile a3fresh skills install @pranay-obla/open-meteo-weather --version 1.0.0` → audit "Safe", `Installed open-meteo-weather@1.0.0`.
2. `skills list` → `✓ ready 🌤️ open-meteo-weather` (source `openclaw-workspace`).
3. **Run (cloud model, `openai/gpt-6-sol`):** `openclaw --profile a3fresh agent --local --agent main --message "/open-meteo-weather What's the weather in Los Angeles right now and tomorrow?"` → "61°F, overcast; feels like 58°F, wind 5 mph. Tomorrow, Wednesday Nov 18: high 68°F, low 52°F, overcast, 62% chance of rain. Source: Open-Meteo."

**Check that the answer is real:** the run's session store contains the skill's exact forecast URL (`api.open-meteo.com/v1/forecast?latitude=34.05&longitude=-118.24&current=temperature_2m,...`). The same query sent directly to Open-Meteo right afterwards returned 60.8°F, feels-like 58.2°F, weather code 3 (overcast), wind 5.2 mph, and for 2026-11-18 a high of 68.1°F, a low of 52.1°F and a 62% rain chance. That matches the agent's answer after rounding.

### Local Gemma on the fresh install (also in the transcript)

The first two run attempts used the fresh profile's default local model, `ollama/gemma4-a3:e4b`. Neither produced a forecast:

- **With Tool Search on (the fresh-install default),** Gemma tried to read the bundled `weather` skill instead of this one, never called `web_fetch`, and ended by asking permission.
- **With `tools.toolSearch: false`,** Gemma called `web_fetch` but on a URL it invented (`open-meteo.com/weather?...`, 404) instead of the skill's `api.open-meteo.com/v1/forecast` URL.

This is a limit of the 4B local model in following a skill file, not of the skill. It matches [PERFORMANCE.md](../../PERFORMANCE.md), where local Gemma without tools claimed a tool check it never made. In the deployed agent, this skill runs on the cloud route (`needs_tools`) for the same reason.
