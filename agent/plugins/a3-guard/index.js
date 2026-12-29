// a3-guard: the email-send approval gate for Two Braincells (every send
// needs explicit HUMAN approval, enforced in code, with a recipient allowlist).
//
// before_tool_call on `exec`:
//   - a3-mail-send <draftId> -> pause the run and ask Braincell One in Discord:
//       "Allow once" or "Deny" only (no "always allow"), with the recipients and subject
//       shown on the card; recipients outside the allowlist are refused before asking
//   - scheduled jobs (cron/heartbeat)  -> sends are blocked outright (no unattended sends)
//   - raw `gog` calls, exec env overrides, shell operators around a send -> blocked
// The a3-mail-send wrapper re-checks the allowlist itself (two independent checks).
//
// Every decision is a JSON line on stdout (component "a3-guard"), no message bodies.

import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { execFile } from "node:child_process";
import { classifyExec } from "./guard-core.js";

function log(event, { severity = "INFO", ...fields } = {}) {
  process.stdout.write(JSON.stringify({ severity, component: "a3-guard", event, ts: new Date().toISOString(), ...fields }) + "\n");
}

function describeDraft(sendCommand, draftId) {
  return new Promise((resolve) => {
    execFile(sendCommand, ["--describe", draftId], { timeout: 30_000 }, (err, stdout) => {
      if (err) return resolve(null);
      try { resolve(JSON.parse(stdout)); } catch { resolve(null); }
    });
  });
}

export default definePluginEntry({
  id: "a3-guard",
  name: "Two Braincells Send Guard",
  description: "Human approval for every email send; no unattended sends; wrappers only.",
  register(api) {
    const cfg = { sendCommand: "/app/bin/a3-mail-send", approvalTimeoutMs: 10 * 60 * 1000, ...(api.pluginConfig ?? {}) };

    api.on("before_tool_call", async (event, ctx) => {
      // Code Mode's outer JavaScript `exec` orchestrates catalogued tools; the shell
      // commands it runs arrive here as their own exec calls and are checked then.
      if (event?.toolKind === "code_mode_exec" || ctx?.toolKind === "code_mode_exec") return undefined;
      const p = event?.params ?? {};
      const d = classifyExec({ command: p.command, env: p.env, trigger: ctx?.trigger, sessionKey: ctx?.sessionKey });
      if (d.action === "pass") return undefined;
      if (d.action === "block") {
        log("exec_blocked", { severity: "WARNING", reason: d.reason, runId: ctx?.runId });
        return { block: true, blockReason: d.reason };
      }

      // approve: preview the draft (read-only) so the card shows real recipients.
      const info = await describeDraft(cfg.sendCommand, d.draftId);
      if (!info) {
        log("send_blocked", { severity: "WARNING", reason: "draft_unreadable", draftId: d.draftId });
        return { block: true, blockReason: `couldn't read draft ${d.draftId}; nothing was sent` };
      }
      if (!info.allowed) {
        log("send_blocked", { severity: "WARNING", reason: "recipient_not_allowlisted", draftId: d.draftId, recipients: info.recipients });
        return { block: true, blockReason: `recipients ${info.recipients.join(", ") || "(none)"} are not on the allowlist; nothing was sent` };
      }
      log("send_approval_requested", { draftId: d.draftId, recipients: info.recipients });
      return {
        requireApproval: {
          title: "Send email?",
          description: `Send draft "${info.subject || "(no subject)"}" to ${info.recipients.join(", ")}. Nothing is sent unless you choose Allow once.`,
          scope: { kind: "message-send", target: "email", recipientCount: info.recipients.length, recipients: info.recipients, audience: "external" },
          severity: "warning",
          timeoutMs: cfg.approvalTimeoutMs,
          allowedDecisions: ["allow-once", "deny"],
          onResolution: (decision) => log("send_approval_resolved", { draftId: d.draftId, decision }),
        },
      };
    }, { matcher: ["exec"], priority: 100 });

    log("guard_loaded", { sendCommand: cfg.sendCommand });
  },
});
