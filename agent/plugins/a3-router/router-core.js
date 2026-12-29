// router-core.js: the routing rules, kept free of OpenClaw imports so they can be
// unit-tested on their own (see test-router.mjs).
//
// Rules, in this order:
//   0. explicit override (#local / #cloud at the start of a message)
//   1. privacy-sensitive  -> local if up, otherwise HELD (never sent to the cloud)
//   2. reasoning-heavy, long context, tool work, or scheduled job -> cloud,
//      unless the cloud is rate-limited and local is up -> local
//   3. cloud rate-limited (simulated flag or a real recent 429) and local up -> local
//   4. simple and local up -> local
//   5. everything else -> cloud

export const DEFAULTS = Object.freeze({
  localProvider: "ollama",
  localModel: "gemma4-a3:e4b",
  localStatusUrl: "http://127.0.0.1:8080/local",
  rateLimitFlagFile: "/mnt/agent-state/control/simulate-cloud-429",
  longContextChars: 6000,
  simpleMaxChars: 280,
  rateLimitCooldownSec: 600,
});

// Words that mark a request as private: it must not leave the owner's hardware.
const PRIVATE_RE =
  /\b(passwords?|passcodes?|pins?|ssn|social security|bank( account)?|account numbers?|credit cards?|salary|payslip|medical|diagnos\w*|therapy|therapist|health|prescriptions?|private|confidential|journal|diary|keep (this|it) local|(don'?t|do not) (send|share) (this |it )?(to|with) (the )?cloud)\b/i;

// Multi-step thinking: better on the larger cloud model.
const REASONING_RE =
  /\b(analy[sz]e|analysis|compare|comparison|plan|planning|strategy|design|debug|explain why|why does|step[- ]by[- ]step|reason(ing)?|prove|evaluate|trade-?offs?|prioriti[sz]e|pros and cons|outline|essay)\b/i;

// Needs the agent's tools (mail, calendar, web, weather): local tool turns are slow
// (a cold local agent turn takes about a minute on the laptop) and less reliable.
const TOOL_RE =
  /\b(e-?mails?|inbox|mail|drafts?|calendar|schedule|meetings?|events?|weather|forecast|search|look up|google|news|headlines?|brief(ing)?|recap|remind(er)?s?|alerts?)\b/i;

// Short replies that only make sense with the earlier conversation ("yes please", "do it",
// "send it"). They usually accept an offer that needs tools (draft, look up), and local
// turns have no tools: in the laptop simulation the local model answered "yes please"
// with "Draft is ready" although nothing was drafted. So they go to the cloud model.
const FOLLOWUP_RE =
  /^\W*(yes|yeah|yep|yup|ok(ay)?|sure|please( do)?|do (it|that|this|so)|go ahead|go for it|sounds good|proceed|continue|approved?|confirm(ed)?|the (first|second|third|last) one|that one|no|nope|cancel|stop|don'?t)\b/i;

const OVERRIDE_RE = /^\s*#(local|cloud)\b/i;

// Text the router inspects. Channel envelopes can wrap the user's words, so strip
// obvious bracketed metadata lines before measuring length.
export function userText(prompt) {
  return String(prompt ?? "").replace(/^\s*\[[^\]\n]{0,200}\]\s*/gm, "").trim();
}

export function classify(prompt, { trigger } = {}) {
  const text = userText(prompt);
  const override = text.match(OVERRIDE_RE)?.[1]?.toLowerCase();
  return {
    chars: text.length,
    override, // "local" | "cloud" | undefined
    privacy: PRIVATE_RE.test(text),
    reasoning: REASONING_RE.test(text),
    tools: TOOL_RE.test(text),
    followup: text.length <= 60 && FOLLOWUP_RE.test(text),
    longContext: false, // filled in by decide() using the configured threshold
    scheduled: /^(cron|heartbeat|schedule)/i.test(String(trigger ?? "")),
  };
}

// Returns { route: "local" | "cloud" | "held", rule, props }.
export function decide(prompt, { trigger, localUp, cloudLimited, cfg = DEFAULTS } = {}) {
  const props = classify(prompt, { trigger });
  props.longContext = props.chars > cfg.longContextChars;
  props.simple = props.chars <= cfg.simpleMaxChars && !props.reasoning && !props.tools && !props.followup;

  if (props.override === "local") {
    return localUp ? { route: "local", rule: "user_override_local", props }
                   : { route: "held", rule: "user_override_local_but_local_down", props };
  }
  if (props.override === "cloud") {
    // An explicit #cloud never overrides privacy: private text still stays local.
    if (!props.privacy) return { route: "cloud", rule: "user_override_cloud", props };
  }
  if (props.privacy) {
    return localUp ? { route: "local", rule: "privacy_sensitive", props }
                   : { route: "held", rule: "privacy_sensitive_local_down", props };
  }
  const heavy = props.reasoning || props.longContext || props.tools || props.scheduled || props.followup;
  if (heavy) {
    if (cloudLimited && localUp) return { route: "local", rule: "cloud_rate_limited", props };
    const why = props.longContext ? "long_context"
      : props.scheduled ? "scheduled_job"
      : props.reasoning ? "reasoning_heavy"
      : props.tools ? "needs_tools" : "context_followup";
    return { route: "cloud", rule: why, props };
  }
  if (cloudLimited && localUp) return { route: "local", rule: "cloud_rate_limited", props };
  if (props.simple && localUp) return { route: "local", rule: "simple_task", props };
  if (props.simple) return { route: "cloud", rule: "simple_task_local_down", props };
  return { route: "cloud", rule: "default_cloud", props };
}

export const HELD_REPLY =
  "🔒 Held: this looks private, so it may only run on the local model on my owner's laptop, " +
  "and that model is offline right now. Nothing was sent to the cloud. " +
  "Ask again when the laptop is online.";

// Appended to the user's message on LOCAL turns only. Found 2026-11-14: after a scheduled
// alert was announced into the DM, the small local model answered the alert instead of
// the new message ("hi! reply with exactly: X" got a reply about the urgent email).
// Laptop simulation: without this note 0/4 correct, with it 6/6. One bracketed line under
// 200 chars, so userText() strips it and it can never change a routing decision.
export const LOCAL_NOTE =
  "[Router note: answer only the user's latest message above. Scheduled notices and earlier " +
  "messages in this chat are background; do not respond to them unless the user asks.]";
