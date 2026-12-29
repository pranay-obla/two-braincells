// test-guard.mjs: unit tests for the exec/send decisions. Run: node test-guard.mjs
import assert from "node:assert/strict";
import { classifyExec } from "./guard-core.js";

const cases = [
  ["read wrappers pass", { command: "/app/bin/a3-mail-list --max 5" }, "pass"],
  ["calendar passes", { command: "a3-cal-events --today" }, "pass"],
  ["send preview passes", { command: "a3-mail-send --describe r-123456" }, "pass"],
  ["send asks a human", { command: "/app/bin/a3-mail-send r-1234567" }, "approve"],
  ["send from cron blocked", { command: "a3-mail-send r-1234567", trigger: "cron" }, "block"],
  ["send from cron session blocked", { command: "a3-mail-send r-1234567", sessionKey: "agent:main:cron:abc" }, "block"],
  ["send chained blocked", { command: "a3-mail-send r-1234567; a3-mail-send r-7654321" }, "block"],
  ["send piped blocked", { command: "echo y | a3-mail-send r-1234567" }, "block"],
  ["send substitution blocked", { command: "a3-mail-send $(cat id)" }, "block"],
  ["raw gog blocked", { command: "gog gmail send --to x@y.z" }, "block"],
  ["raw gog by path blocked", { command: "/usr/local/bin/gog gmail drafts send r1" }, "block"],
  ["env override blocked", { command: "a3-mail-list", env: { A3_GOG_BIN: "/bin/sh" } }, "block"],
  ["unrelated command passes guard (exec allowlist decides)", { command: "ls -la" }, "pass"],
];

let failed = 0;
for (const [name, input, want] of cases) {
  const d = classifyExec(input);
  try { assert.equal(d.action, want); console.log(`ok   ${name} -> ${d.action}${d.reason ? ` (${d.reason})` : ""}`); }
  catch { failed++; console.log(`FAIL ${name} -> got ${d.action}, want ${want}`); }
}
console.log(failed ? `\n${failed} failed` : `\nall ${cases.length} passed`);
process.exit(failed ? 1 : 0);
