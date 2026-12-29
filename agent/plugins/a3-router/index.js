// a3-router: task-aware hybrid LLM routing for Two Braincells.
//
// With ChatGPT OAuth our own code can't call the cloud model, so routing happens
// inside OpenClaw through its typed plugin hooks:
//   before_model_resolve  decide local / cloud / held; override provider+model for local
//   before_prompt_build   local turns get no optional tools (smaller prompt, and a
//                         private task can't reach web search or mail by accident)
//   before_agent_reply    "held": answer without any model call (private task, local down)
//   model_call_ended      log the outcome; a real cloud 429 starts a cooldown
//
// Every decision is one JSON line on stdout (Cloud Logging), component "a3-router".
// Logs carry task properties and outcomes only, never message text.
// Rate-limit simulation (reversible): create the flag file on the bucket
//   gcloud storage cp /dev/null gs://<bucket>/control/simulate-cloud-429   (on)
//   gcloud storage rm gs://<bucket>/control/simulate-cloud-429             (off)

import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { existsSync } from "node:fs";
import { DEFAULTS, decide, HELD_REPLY, LOCAL_NOTE } from "./router-core.js";

const DECISION_TTL_MS = 15 * 60 * 1000;

function log(event, { severity = "INFO", ...fields }) {
  process.stdout.write(JSON.stringify({
    severity, component: "a3-router", event, ts: new Date().toISOString(), ...fields,
  }) + "\n");
}

export default definePluginEntry({
  id: "a3-router",
  name: "Two Braincells Hybrid Router",
  description: "Routes each turn to local Gemma 4 or the cloud chain by task properties, with logs.",
  register(api) {
    const cfg = { ...DEFAULTS, ...(api.pluginConfig ?? {}) };
    const decisions = new Map(); // runKey -> { route, rule, at }
    let rateLimitedUntil = 0;     // set by a real cloud 429

    const runKey = (ctx) => ctx?.runId ?? ctx?.sessionKey ?? "unknown";
    const prune = () => {
      const cutoff = Date.now() - DECISION_TTL_MS;
      for (const [k, v] of decisions) if (v.at < cutoff) decisions.delete(k);
    };

    // Local status comes from the sidecar's /local endpoint, which probes laptop
    // Ollama through Tailscale every 60 s. Anything but an explicit "up" is down.
    async function localUp() {
      try {
        const res = await fetch(cfg.localStatusUrl, { signal: AbortSignal.timeout(1500) });
        if (!res.ok) return false;
        const body = await res.json().catch(() => ({}));
        return body.local === undefined ? true : body.local === "up";
      } catch {
        return false;
      }
    }

    function cloudLimited() {
      const simulated = existsSync(cfg.rateLimitFlagFile);
      const real = Date.now() < rateLimitedUntil;
      return { limited: simulated || real, source: simulated ? "simulated_flag" : real ? "real_429" : "none" };
    }

    api.on("before_model_resolve", async (event, ctx) => {
      prune();
      const up = await localUp();
      const limit = cloudLimited();
      const d = decide(event?.prompt, { trigger: ctx?.trigger, localUp: up, cloudLimited: limit.limited, cfg });
      decisions.set(runKey(ctx), { route: d.route, rule: d.rule, at: Date.now() });
      log("route_decision", {
        runId: ctx?.runId, trigger: ctx?.trigger, channel: ctx?.channel,
        route: d.route, rule: d.rule,
        model: d.route === "local" ? `${cfg.localProvider}/${cfg.localModel}` : d.route === "cloud" ? "cloud-chain" : "none",
        localStatus: up ? "up" : "down", cloudRateLimit: limit.source,
        props: d.props, // lengths and booleans only
      });
      if (d.route === "local" || d.route === "held") {
        // held also targets local: if every later gate failed, the request would go to
        // the (offline) laptop, never to the cloud chain.
        return { providerOverride: cfg.localProvider, modelOverride: cfg.localModel };
      }
      return undefined; // cloud: the configured chain (sol -> astra -> luna)
    });

    api.on("before_prompt_build", (_event, ctx) => {
      const d = decisions.get(runKey(ctx));
      if (d?.route === "local") return { toolsAllow: [], appendContext: "\n\n" + LOCAL_NOTE };
      if (d?.route === "held") return { toolsAllow: [] };
      return undefined;
    });

    // HELD is enforced fail-closed. Laptop test 2026-11-14: before_agent_reply alone
    // never fired on the CLI path and a private prompt reached the cloud. So:
    //   1. before_model_resolve already points a held turn at the local provider;
    //   2. before_agent_run (the runner's gate, before the model reads the prompt)
    //      re-checks the prompt itself, not only the cached decision, and blocks;
    //      OpenClaw then keeps only the replacement message, not the private text;
    //   3. before_agent_reply stays as an extra claim on the channel path.
    api.on("before_agent_run", async (event, ctx) => {
      let d = decisions.get(runKey(ctx));
      if (!d || d.route !== "held") {
        const fresh = decide(event?.prompt, { trigger: ctx?.trigger, localUp: await localUp(), cloudLimited: cloudLimited().limited, cfg });
        if (fresh.route === "held") d = { route: "held", rule: fresh.rule, at: Date.now() };
      }
      if (d?.route === "held") {
        log("route_held", { runId: ctx?.runId, rule: d.rule, outcome: "blocked_before_model", gate: "before_agent_run" });
        return { outcome: "block", reason: d.rule, message: HELD_REPLY };
      }
      return { outcome: "pass" };
    });

    api.on("before_agent_reply", (_event, ctx) => {
      const d = decisions.get(runKey(ctx));
      if (d?.route !== "held") return undefined;
      log("route_held", { runId: ctx?.runId, rule: d.rule, outcome: "held_no_model_call", gate: "before_agent_reply" });
      return { handled: true, reply: { text: HELD_REPLY }, reason: d.rule };
    });

    api.on("model_call_ended", (event, ctx) => {
      const d = decisions.get(runKey(ctx)) ?? decisions.get(event?.runId);
      const category = String(event?.errorCategory ?? "");
      if (event?.outcome === "error" && /rate|429|quota|limit/i.test(category) && event?.provider !== cfg.localProvider) {
        rateLimitedUntil = Date.now() + cfg.rateLimitCooldownSec * 1000;
        log("cloud_rate_limited", { severity: "WARNING", provider: event.provider, model: event.model, cooldownSec: cfg.rateLimitCooldownSec });
      }
      log("route_outcome", {
        runId: event?.runId, route: d?.route ?? "unknown", rule: d?.rule,
        provider: event?.provider, model: event?.model,
        outcome: event?.outcome, errorCategory: category || undefined,
        failureKind: event?.failureKind, durationMs: event?.durationMs,
        timeToFirstByteMs: event?.timeToFirstByteMs,
      });
    });

    log("router_loaded", { localModel: `${cfg.localProvider}/${cfg.localModel}`, rateLimitFlagFile: cfg.rateLimitFlagFile });
  },
});
