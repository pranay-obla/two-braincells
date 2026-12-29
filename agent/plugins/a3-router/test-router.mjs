// test-router.mjs: unit tests for the routing rules. Run: node test-router.mjs
import assert from "node:assert/strict";
import { decide } from "./router-core.js";

const up = { localUp: true, cloudLimited: false };
const down = { localUp: false, cloudLimited: false };
const limited = { localUp: true, cloudLimited: true };

const cases = [
  // [description, prompt, options, expected route, expected rule]
  ["simple chat goes local", "hey, what's 2+2?", up, "local", "simple_task"],
  ["simple chat, local down -> cloud", "hey, what's 2+2?", down, "cloud", "simple_task_local_down"],
  ["private stays local", "Remind me my bank PIN is in the blue folder", up, "local", "privacy_sensitive"],
  ["private + local down -> held", "Keep this local: my therapy notes from Tuesday", down, "held", "privacy_sensitive_local_down"],
  ["#cloud can't send private text out", "#cloud my salary is 90k, is that fair?", down, "held", "privacy_sensitive_local_down"],
  ["reasoning -> cloud", "Compare the trade-offs of SQLite vs Postgres for a small agent", up, "cloud", "reasoning_heavy"],
  ["tool task -> cloud", "Summarize my unread emails", up, "cloud", "needs_tools"],
  ["long context -> cloud", "x ".repeat(4000), up, "cloud", "long_context"],
  ["scheduled job -> cloud", "Prepare the morning briefing", { ...up, trigger: "cron" }, "cloud", "scheduled_job"],
  ["rate limit + heavy -> local", "Plan my week step by step", limited, "local", "cloud_rate_limited"],
  ["rate limit + simple -> local", "thanks!", limited, "local", "cloud_rate_limited"],
  ["rate limit + local down -> cloud", "Plan my week", { localUp: false, cloudLimited: true }, "cloud", "reasoning_heavy"],
  ["#local override", "#local tell me a joke about calendars", up, "local", "user_override_local"],
  ["#local override, local down -> held", "#local hello", down, "held", "user_override_local_but_local_down"],
  ["#cloud override", "#cloud hi there", up, "cloud", "user_override_cloud"],
  ["medium non-tool text -> cloud default", "I was thinking about the movie we watched and the ending felt strange to me, but I can't put my finger on what bothered me about it. ".repeat(3), up, "cloud", "default_cloud"],
  ["follow-up yes -> cloud", "yes please", up, "cloud", "context_followup"],
  ["follow-up do it -> cloud", "ok do it", up, "cloud", "context_followup"],
  ["follow-up + rate limit -> local", "go ahead", limited, "local", "cloud_rate_limited"],
  ["private follow-up stays local", "yes, and keep it local", up, "local", "privacy_sensitive"],
  ["not a follow-up: thanks", "thanks!", up, "local", "simple_task"],
  ["not a follow-up: long yes", "yes " + "I think the movie was fine and I liked it a lot ".repeat(2), up, "local", "simple_task"],
  ["channel envelope stripped", "[Discord DM from braincell]\nhi!", up, "local", "simple_task"],
];

let failed = 0;
for (const [name, prompt, opts, route, rule] of cases) {
  const d = decide(prompt, opts);
  try {
    assert.equal(d.route, route);
    assert.equal(d.rule, rule);
    console.log(`ok   ${name}  ->  ${d.route} (${d.rule})`);
  } catch {
    failed++;
    console.log(`FAIL ${name}  ->  got ${d.route} (${d.rule}), want ${route} (${rule})`);
  }
}
// LOCAL_NOTE must never change a routing decision (it is appended on local turns).
{
  const { LOCAL_NOTE, userText } = await import("./router-core.js");
  const noteCases = [["hi!", up, "local", "simple_task"], ["hi!", down, "cloud", "simple_task_local_down"], ["my bank password is 1234", down, "held", "privacy_sensitive_local_down"]];
  for (const [prompt, opts, route, rule] of noteCases) {
    const d = decide(prompt + "\n\n" + LOCAL_NOTE, opts);
    const okNote = d.route === route && d.rule === rule && userText(prompt + "\n\n" + LOCAL_NOTE) === prompt && LOCAL_NOTE.length < 200;
    if (!okNote) failed++;
    console.log(`${okNote ? "ok  " : "FAIL"} LOCAL_NOTE leaves "${prompt}" at ${d.route} (${d.rule})`);
  }
}
console.log(failed ? `\n${failed} failed` : `\nall ${cases.length} passed`);
process.exit(failed ? 1 : 0);
