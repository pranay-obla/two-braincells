# Documentation and evidence

These files back up the claims in the [main README](../README.md). Most of the evidence comes straight from Cloud Logging, and each screenshot is matched to the log entry for the same run.

[`SECURITY_AUDIT.md`](SECURITY_AUDIT.md) is the threat model. It lists the assets and attackers, rates 12 risks by likelihood and impact with the controls in place and what is left over, documents the container isolation and the email send gate in detail, shows where every credential is stored, walks through three prompt-injection attacks step by step with their pass criteria and log evidence, lists the risks I chose not to fix and why, and ends with the cleanup steps after shutdown.

[`PERFORMANCE.md`](PERFORMANCE.md) compares the cloud model and local Gemma. It sends the same four kinds of task (simple, reasoning, private and tool work) both ways, reports total time and time to first byte from the router's own logs, judges the quality of each answer, checks that every routing decision was the right one, adds the cloud timings from the whole 48-hour run and the local timings in more detail, and covers cost and the limits of the comparison.

`evidence/` holds the raw material:

- [`evidence/48h/SUMMARY.md`](evidence/48h/SUMMARY.md) summarizes the 48-hour soak test: container starts, errors, backups, coverage, laptop probes, every routed run and an hourly table. Next to it, `events.jsonl` is the full log export (3,346 events), `instance.yaml` and `bucket.yaml` are the instance and bucket configuration, and `bucket-listing.txt` lists the bucket's contents. Tailnet IPs, long numeric IDs and the project ID are redacted.
- [`evidence/screenshots/INDEX.md`](evidence/screenshots/INDEX.md) lists the Discord and console screenshots: the scheduled briefings, recaps and alerts, the prompt-injection tests, the rate-limit fallback, and the end of the soak test. Each row gives the log timestamp, rule, route and run ID.
- [`evidence/clawhub/README.md`](evidence/clawhub/README.md) documents publishing the weather skill to ClawHub and installing it on a fresh OpenClaw profile, with the full transcript in `fresh-install-transcript.txt`.
- [`evidence/proactive-2026-11-15.md`](evidence/proactive-2026-11-15.md) records the first full day of unattended scheduled jobs, with the messages they posted.
