// guard-core.js: decisions for shell exec calls, kept free of OpenClaw imports so they
// can be unit-tested (test-guard.mjs). Returns { action, reason, draftId? } where action
// is "pass", "block" or "approve" (= pause for a human decision).

const SEND_RE = /(^|[\s/])a3-mail-send(\s|$)/;
const SEND_EXACT_RE = /^\s*(?:\/app\/bin\/)?a3-mail-send\s+([A-Za-z0-9_-]{6,128})\s*$/;
const DESCRIBE_RE = /^\s*(?:\/app\/bin\/)?a3-mail-send\s+--describe\s+[A-Za-z0-9_-]{6,128}\s*$/;
const RAW_GOG_RE = /(^|[\s;&|`$(/])gog(\s|$)/;
const SHELL_META_RE = /[;&|`$<>(){}\\\n]/;

export function isScheduled({ trigger, sessionKey } = {}) {
  return /^(cron|heartbeat|schedule)/i.test(String(trigger ?? "")) || /:cron:|:heartbeat/i.test(String(sessionKey ?? ""));
}

export function classifyExec({ command, env, trigger, sessionKey }) {
  const cmd = String(command ?? "");
  if (env && typeof env === "object" && Object.keys(env).length > 0) {
    return { action: "block", reason: "exec environment overrides are not allowed" };
  }
  if (RAW_GOG_RE.test(cmd)) {
    return { action: "block", reason: "call Gmail/Calendar only through the a3-* wrappers, never gog directly" };
  }
  if (!SEND_RE.test(cmd)) return { action: "pass" };
  if (DESCRIBE_RE.test(cmd)) return { action: "pass" }; // read-only preview
  if (isScheduled({ trigger, sessionKey })) {
    return { action: "block", reason: "scheduled jobs never send email; save a draft and notify Braincell One instead" };
  }
  const m = cmd.match(SEND_EXACT_RE);
  if (!m || SHELL_META_RE.test(cmd)) {
    return { action: "block", reason: "send must be exactly: a3-mail-send <draftId> (one draft, no shell operators)" };
  }
  return { action: "approve", draftId: m[1] };
}
