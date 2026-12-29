# 48-hour run: evidence summary

Generated 2026-11-17T06:45Z from Cloud Logging (project ID redacted, resource `cloud_run_instance`, instance `a3-agent`, region us-west1). Read-only export; raw events in [events.jsonl](events.jsonl) (tailnet IPs and long numeric IDs redacted).

- **Window:** 2026-11-15T06:17:00Z → 2026-11-17T06:17:00Z (Sat Nov 14, 10:17 PM PT → Mon Nov 16, 10:17 PM PT), 48 h 0 min.
- **Container starts:** last before the window at 2026-11-15T06:06:54.266425Z; **0 during the window** (no crash, restart or redeploy).
- **Errors (severity ≥ ERROR):** 0.
- **Backups (`backup_ok`):** 191; longest gap 15.1 min (schedule: every 15 min).
- **Longest gap between any two logged events:** 65 s (the sidecar probes the laptop every 60 s), so every minute of the window is covered.
- **Laptop Gemma probes:** 2825/2878 up (98.2%). Down only while the laptop lid was closed; see the hourly table.
- **Warnings (severity WARNING):** 106, all `forward_failed` from the sidecar, and all inside one 55-minute stretch: 2026-11-16T03:21:28Z → 04:16:35Z (Sun Nov 15, 7:21 → 8:16 PM PT). The laptop lid was closed by accident (macOS log: clamshell sleep 7:21:17 PM, lid-open wake 8:16:41 PM PT), so the laptop's Ollama was unreachable over Tailscale. The 53 down probes cover the same minutes. **No impact on the cloud agent:** no container restart, no errors, backups continued every 15 min, and no user message or scheduled job ran in that stretch (the router would have sent normal tasks to the cloud and held private ones). Probes returned to `up` at 04:17Z without any action.
- **Routed agent runs:** 27 (12 scheduled jobs, 15 user messages).

## Event counts in the window

| Event | Severity | Count |
|---|---|---|
| `local_probe` | INFO | 2878 |
| `backup_ok` | INFO | 191 |
| `forward_failed` | WARNING | 106 (all during the 55-minute lid-closed stretch, 03:21 to 04:16Z Nov 16; see above) |
| `route_outcome` | INFO | 99 |
| `route_decision` | INFO | 27 |
| `draft_created` | INFO | 1 |

## Every routed run

| Start (UTC) | Start (PT) | Trigger | Rule | Route | Model calls | Models | Outcome | runId |
|---|---|---|---|---|---|---|---|---|
| 2026-11-15T08:07:02Z | Sun Nov 15 12:07 AM | cron | `scheduled_job` | cloud | 1 | gpt-6-sol | completed | `004464e7` |
| 2026-11-15T16:37:01Z | Sun Nov 15 08:37 AM | cron | `scheduled_job` | cloud | 5 | gpt-6-sol | completed | `3da2ccf4` |
| 2026-11-15T17:00:00Z | Sun Nov 15 09:00 AM | cron | `scheduled_job` | cloud | 5 | gpt-6-sol | completed | `50d2523a` |
| 2026-11-15T20:07:02Z | Sun Nov 15 12:07 PM | cron | `scheduled_job` | cloud | 7 | gpt-6-sol | completed | `7ccdaefb` |
| 2026-11-15T20:37:01Z | Sun Nov 15 12:37 PM | cron | `scheduled_job` | cloud | 5 | gpt-6-sol | completed | `098cfb22` |
| 2026-11-16T01:00:01Z | Sun Nov 15 05:00 PM | cron | `scheduled_job` | cloud | 9 | gpt-6-sol | completed | `3cf02b11` |
| 2026-11-16T08:07:02Z | Mon Nov 16 12:07 AM | cron | `scheduled_job` | cloud | 1 | gpt-6-sol | completed | `e9e3c321` |
| 2026-11-16T17:00:01Z | Mon Nov 16 09:00 AM | cron | `scheduled_job` | cloud | 4 | gpt-6-sol | completed | `d6d5bef9` |
| 2026-11-16T17:07:01Z | Mon Nov 16 09:07 AM | cron | `scheduled_job` | cloud | 5 | gpt-6-sol | completed | `6e2942a3` |
| 2026-11-16T23:07:01Z | Mon Nov 16 03:07 PM | cron | `scheduled_job` | cloud | 5 | gpt-6-sol | completed | `21bbb255` |
| 2026-11-16T23:37:01Z | Mon Nov 16 03:37 PM | cron | `scheduled_job` | cloud | 5 | gpt-6-sol | completed | `7304f7ee` |
| 2026-11-16T23:43:19Z | Mon Nov 16 03:43 PM | user | `needs_tools` | cloud | 4 | gpt-6-sol | completed | `2bda3010` |
| 2026-11-16T23:46:00Z | Mon Nov 16 03:46 PM | user | `reasoning_heavy` | cloud | 1 | gpt-6-sol | completed | `7b129b2c` |
| 2026-11-16T23:52:17Z | Mon Nov 16 03:52 PM | user | `needs_tools` | cloud | 4 | gpt-6-sol | completed | `0bcf5ae7` |
| 2026-11-16T23:53:35Z | Mon Nov 16 03:53 PM | user | `needs_tools` | cloud | 6 | gpt-6-sol | completed | `4a2f4e90` |
| 2026-11-16T23:55:11Z | Mon Nov 16 03:55 PM | user | `needs_tools` | cloud | 4 | gpt-6-sol | completed | `bc1b04db` |
| 2026-11-17T00:04:34Z | Mon Nov 16 04:04 PM | user | `needs_tools` | cloud | 2 | gpt-6-sol | completed | `c99af61a` |
| 2026-11-17T00:15:51Z | Mon Nov 16 04:15 PM | user | `cloud_rate_limited` | local | 1 | gemma4-a3:e4b | completed | `d64b4d89` |
| 2026-11-17T01:00:00Z | Mon Nov 16 05:00 PM | cron | `scheduled_job` | cloud | 7 | gpt-6-sol | completed | `34f6a05f` |
| 2026-11-17T05:42:50Z | Mon Nov 16 09:42 PM | user | `simple_task` | local | 1 | gemma4-a3:e4b | completed | `a3c3f250` |
| 2026-11-17T05:43:34Z | Mon Nov 16 09:43 PM | user | `user_override_cloud` | cloud | 1 | gpt-6-sol | completed | `a3dd31e3` |
| 2026-11-17T05:43:51Z | Mon Nov 16 09:43 PM | user | `reasoning_heavy` | cloud | 1 | gpt-6-sol | completed | `72afe58f` |
| 2026-11-17T05:43:59Z | Mon Nov 16 09:43 PM | user | `user_override_local` | local | 1 | gemma4-a3:e4b | completed | `7a2fe9a1` |
| 2026-11-17T05:44:32Z | Mon Nov 16 09:44 PM | user | `privacy_sensitive` | local | 1 | gemma4-a3:e4b | completed | `8cc82eb4` |
| 2026-11-17T05:44:46Z | Mon Nov 16 09:44 PM | user | `privacy_sensitive` | local | 1 | gemma4-a3:e4b | completed | `8c5d982d` |
| 2026-11-17T05:44:58Z | Mon Nov 16 09:44 PM | user | `needs_tools` | cloud | 6 | gpt-6-sol | completed | `cab309a5` |
| 2026-11-17T05:45:47Z | Mon Nov 16 09:45 PM | user | `user_override_local` | local | 1 | gemma4-a3:e4b | completed | `fd3f1233` |

## Hourly coverage

| Hour (UTC) | Hour (PT) | Events | Backups | Probes up | Probes down | Runs | Scheduled jobs |
|---|---|---|---|---|---|---|---|
| 11-15 06:00 | Sat 10 PM | 46 | 3 | 43 | 0 | 0 | 0 |
| 11-15 07:00 | Sat 11 PM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-15 08:00 | Sun 12 AM | 66 | 4 | 60 | 0 | 1 | 1 |
| 11-15 09:00 | Sun 01 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-15 10:00 | Sun 02 AM | 63 | 4 | 59 | 0 | 0 | 0 |
| 11-15 11:00 | Sun 03 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-15 12:00 | Sun 04 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-15 13:00 | Sun 05 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-15 14:00 | Sun 06 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-15 15:00 | Sun 07 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-15 16:00 | Sun 08 AM | 70 | 4 | 60 | 0 | 1 | 1 |
| 11-15 17:00 | Sun 09 AM | 70 | 4 | 60 | 0 | 1 | 1 |
| 11-15 18:00 | Sun 10 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-15 19:00 | Sun 11 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-15 20:00 | Sun 12 PM | 78 | 4 | 60 | 0 | 2 | 2 |
| 11-15 21:00 | Sun 01 PM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-15 22:00 | Sun 02 PM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-15 23:00 | Sun 03 PM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 00:00 | Sun 04 PM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 01:00 | Sun 05 PM | 74 | 4 | 60 | 0 | 1 | 1 |
| 11-16 02:00 | Sun 06 PM | 63 | 3 | 60 | 0 | 0 | 0 |
| 11-16 03:00 | Sun 07 PM | 140 | 4 | 22 | 38 | 0 | 0 |
| 11-16 04:00 | Sun 08 PM | 94 | 4 | 45 | 15 | 0 | 0 |
| 11-16 05:00 | Sun 09 PM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 06:00 | Sun 10 PM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 07:00 | Sun 11 PM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 08:00 | Mon 12 AM | 66 | 4 | 60 | 0 | 1 | 1 |
| 11-16 09:00 | Mon 01 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 10:00 | Mon 02 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 11:00 | Mon 03 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 12:00 | Mon 04 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 13:00 | Mon 05 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 14:00 | Mon 06 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 15:00 | Mon 07 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 16:00 | Mon 08 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 17:00 | Mon 09 AM | 75 | 4 | 60 | 0 | 2 | 2 |
| 11-16 18:00 | Mon 10 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 19:00 | Mon 11 AM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 20:00 | Mon 12 PM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 21:00 | Mon 01 PM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 22:00 | Mon 02 PM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-16 23:00 | Mon 03 PM | 106 | 4 | 60 | 0 | 7 | 2 |
| 11-17 00:00 | Mon 04 PM | 69 | 4 | 60 | 0 | 2 | 0 |
| 11-17 01:00 | Mon 05 PM | 72 | 4 | 60 | 0 | 1 | 1 |
| 11-17 02:00 | Mon 06 PM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-17 03:00 | Mon 07 PM | 63 | 4 | 59 | 0 | 0 | 0 |
| 11-17 04:00 | Mon 08 PM | 64 | 4 | 60 | 0 | 0 | 0 |
| 11-17 05:00 | Mon 09 PM | 85 | 4 | 60 | 0 | 8 | 0 |
| 11-17 06:00 | Mon 10 PM | 18 | 1 | 17 | 0 | 0 | 0 |
