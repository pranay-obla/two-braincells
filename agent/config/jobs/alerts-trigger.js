// Condition watcher for the proactive-alert job (OpenClaw trigger script).
// Runs on the job's schedule; wakes the agent ONLY when a3-alerts reports something
// not announced before. Read-only: a3-alerts just reads mail and calendar.
// Dedup state (announced keys) is kept in trigger.state, which the scheduler persists.
const res = await exec({ command: "/app/bin/a3-alerts" });
const raw = String(res?.aggregated ?? res?.stdout ?? "").trim();
let report;
try {
  report = JSON.parse(raw.split("\n").filter((l) => l.startsWith("{")).pop() ?? "");
} catch {
  report = { alerts: [], errors: ["checker_output"] };
}
const seen = new Set(trigger.state?.seen ?? []);
const day = new Date().toISOString().slice(0, 10);
const fresh = (report.alerts ?? []).filter((a) => !seen.has(a.key));
// A broken check must not look healthy: announce a failure once per day.
if ((report.errors ?? []).length) {
  const key = `error:${report.errors.join(",")}:${day}`;
  if (!seen.has(key)) fresh.push({ key, kind: "check_failed", title: `alert check failed: ${report.errors.join(", ")}`, detail: "mail/calendar could not be read" });
}
if (fresh.length === 0) return { fire: false, state: trigger.state ?? { seen: [] } };
const nextSeen = [...seen, ...fresh.map((a) => a.key)].slice(-300);
const lines = fresh.map((a) => `- [${a.kind}] ${a.title} (${a.detail})`).join("\n");
return { fire: true, message: `New alerts found by a3-alerts:\n${lines}`, state: { seen: nextSeen } };
