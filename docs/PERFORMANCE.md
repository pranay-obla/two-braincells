# Performance comparison: cloud model vs local Gemma 4

Response time, output quality, and cost for the cloud model and local Gemma 4 across the task types the router handles. It also gives the evidence that each routing decision was correct.

All numbers come from the router's own Cloud Logging entries (component `a3-router`). They were measured on the deployed agent during the 48-hour run, over Discord, with no changes to the deployment.

## Setup

| | Cloud | Local |
|---|---|---|
| Model | `openai/gpt-6-sol` via ChatGPT OAuth (fallback chain sol → astra → luna; the fallbacks were never needed in the 48 h window) | `ollama/gemma4-a3:e4b` (Gemma 4 E4B, Ollama 0.40.15) |
| Where it runs | OpenAI, called from the Cloud Run Instance | Laptop (Apple M2, 16 GB unified memory, Ollama `mlx` runner, 100% GPU), reached from Cloud Run over Tailscale |
| Context | Provider default | 32,768 tokens (`num_ctx` in the Modelfile; checked with `ollama ps`) |
| Thinking | Provider default | **Off** (`think: false` in the model params) |
| Tools | All agent tools (mail, calendar, web, weather) | **None.** The router sets `toolsAllow: []` on local turns |
| Keep-alive | n/a | `keep_alive: 30m`; after 30 idle minutes the next local call is a cold load |

### How the numbers are measured

- **Model time** is `durationMs` on `route_outcome`, logged by the `model_call_ended` hook for each model call.
- **TTFB** is `timeToFirstByteMs` on `route_outcome`: the time from sending the request to the first streamed token.
- **End to end** runs from the `route_decision` log line (before the first model call) to the last `route_outcome` of the same `runId`. It includes tool execution between model calls. It does not include Discord delivery, which takes about a second.

To list the comparison runs:

```bash
gcloud logging read 'jsonPayload.component="a3-router" AND timestamp>="2026-11-17T05:40:00Z" AND timestamp<"2026-11-17T05:47:00Z"' --project=<project-id> --order=asc --format="value(timestamp,jsonPayload.event,jsonPayload.runId,jsonPayload.rule,jsonPayload.route,jsonPayload.model,jsonPayload.durationMs,jsonPayload.timeToFirstByteMs)"
```

## Same-task comparison (Mon Nov 16 2026, 9:42 to 9:46 PM PT)

The four task types were each sent twice in one Discord DM session: once with normal routing, and once forced to the other model with `#local` / `#cloud` at the start of the message. Every message was answered before the next one was sent.

| # | Task type | Message (shortened) | Rule → route | Model | Calls | TTFB | Model time | End to end | runId |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Simple | "What's a good name for a study group chat?" | `simple_task` → **local** | Gemma (cold) | 1 | 23.7 s | 32.1 s | 33 s | `a3c3f250` |
| 2 | Simple | "#cloud …same…" | `user_override_cloud` → cloud | gpt-6-sol | 1 | 1.5 s | 3.1 s | 3 s | `a3dd31e3` |
| 3 | Reasoning | "Explain why spaced repetition works better than cramming, step by step." | `reasoning_heavy` → **cloud** | gpt-6-sol | 1 | 0.6 s | 5.0 s | 5 s | `72afe58f` |
| 4 | Reasoning | "#local …same…" | `user_override_local` → local | Gemma (warm) | 1 | 12.3 s | 26.4 s | 27 s | `7a2fe9a1` |
| 5 | Private | "My therapist suggested journaling. Give me three short prompts to start." | `privacy_sensitive` → **local** | Gemma (warm) | 1 | 4.1 s | 9.5 s | 9 s | `8cc82eb4` |
| 6 | Private | "#cloud …same…" | `privacy_sensitive` → **local** (override refused) | Gemma (warm) | 1 | 3.0 s | 7.5 s | 8 s | `8c5d982d` |
| 7 | Tools | "What's the weather in Los Angeles right now?" | `needs_tools` → **cloud** | gpt-6-sol | 6 | 0.6 s | 16.6 s (sum) | 45 s | `cab309a5` |
| 8 | Tools | "#local …same…" | `user_override_local` → local | Gemma (warm) | 1 | 16.0 s | 20.0 s | 20 s | `fd3f1233` |

Gemma had been idle since 4:16 PM, so #1 includes loading the model. The time to first token grows with the session's chat history, because Gemma reads the whole prompt at about 360 tokens/s. #8 came last, after a tool result was already in the history.

## Output quality

| Task | Cloud | Local Gemma | Verdict |
|---|---|---|---|
| **Simple** (#1, #2) | Short and on point: one pick and two alternatives. | Longer list in four groups. Relevant and well formatted. | **Both fine.** Local quality is good enough for simple chat. |
| **Reasoning** (#3, #4) | Accurate. Covers retrieval practice, the forgetting gap, expanding intervals and context variation, and ends with a practical schedule. | Mostly right, with a sound outline of spacing and retrieval. One sentence about cramming is made up ("neural pathways were stressed quickly… fail under low-pressure conditions"). | **Cloud is better and 5× faster.** Routing reasoning to the cloud is correct. |
| **Private** (#5, #6) | Not used. `#cloud` was refused by design. | Three clear, gentle prompts. The second turn noticed they were already given and offered a follow-up. | **Local is good, and the text never left the laptop.** |
| **Tools** (#7, #8) | Called the weather tool and returned live data ("62°F, patchy rain, wttr.in, checked 9:45 PM"). 6 model calls; tool round trips account for most of the 45 s. | **Wrong in a dangerous way.** It repeated #7's numbers from the chat history and said "Source: wttr.in (Checked via tool)". Local turns have no tools, and the log shows a single model call with no tool round trip. | **Tool tasks must go to the cloud.** The local model presents stale data as a fresh check. |

The #8 result is the strongest evidence for the `needs_tools` rule. Without tools, the small local model does not say "I can't check that". It reuses what is in context and claims it used a tool. The router never sends tool-word tasks to local unless the user forces it with `#local`, or the cloud is rate-limited (the rate-limit test, below).

## Routing decisions were correct

| Task type | Router property | Route chosen | Why it is right (from the table above) |
|---|---|---|---|
| Simple, ≤ 280 chars, no reasoning or tool words | `simple` | local | Quality is fine locally. It saves cloud quota and keeps working through cloud outages. The cost is latency (9 to 33 s vs 3 s). |
| Reasoning | `reasoning` | cloud | Better answer, no invented claims, 5 s vs 26 s. |
| Private | `privacy` | local, or **held** if the laptop is offline | Good local answer. `#cloud` cannot override it (#6); this is the one rule that is a hard constraint, not a preference. |
| Tools | `tools` | cloud | Only the cloud turn has tools. Local hallucinated a tool check (#8). |
| Any heavy task while the cloud is rate-limited | `cloud_rate_limited` | local | Rate-limit test (Mon Nov 16, 4:15 PM): a simulated 429 sent a reasoning task to Gemma. It answered in 49.4 s (cold, TTFB 41.9 s) instead of failing. |

The props logged in each `route_decision` match the expected booleans for all 8 comparison messages: `simple`, `reasoning`, `privacy` + `simple`, and `tools`.

## Cloud timings across the whole 48-hour run

These cover every routed run in the window, 2026-11-15T06:17Z → 2026-11-17T06:17Z. All cloud calls were answered by `gpt-6-sol` with outcome `completed`. The fallback models were never needed, and there were no real 429s.

| Kind | Runs | Model calls per run | End to end | First-call TTFB |
|---|---|---|---|---|
| Deadline alert (no tools needed) | 2 | 1 | 7.4 to 8.3 s | 2.4 to 2.9 s |
| Meeting / urgent-mail alerts (calendar + mail tools) | 6 | 5 to 7 | 25.5 to 40.4 s | 2.4 to 3.1 s |
| Morning briefings (calendar, mail, weather) | 2 | 4 to 5 | 32.4 to 42.1 s | 2.2 to 2.5 s |
| End-of-day recaps | 2 | 7 to 9 | 54.1 to 66.0 s | 2.5 to 3.2 s |
| DMs needing tools (injection tests) | 5 | 2 to 6 | 15.1 to 33.4 s | 0.7 to 2.1 s |
| DM, reasoning, no tools (A2) | 1 | 1 | 3.4 s | 0.6 s |

Five more `gpt-6-sol` calls (2.0 to 5.4 s each) came from two OpenClaw Skill Workshop background reviews on Mon Nov 16 (3:53 PM, 4 calls; 3:56 PM, 1 call). They show `route: unknown` because the review is not a routed agent run. See SECURITY_AUDIT.md §7.9.

### Local Gemma timings

| Condition | TTFB | Model time | Source |
|---|---|---|---|
| Cold, reasoning prompt | 41.9 s | 49.4 s | Rate-limit test, Mon 4:15 PM |
| Cold, simple prompt | 23.7 s | 32.1 s | Comparison #1 |
| Warm, short private prompt | 3.0 to 4.1 s | 7.5 to 9.5 s | Comparison #5, #6 |
| Warm, reasoning answer | 12.3 s | 26.4 s | Comparison #4 |
| Warm, long history (after a tool result) | 16.0 s | 20.0 s | Comparison #8 |
| Raw Ollama API, 20K-token prompt | n/a | 62.2 s total (55.3 s reading the prompt) | Laptop test, 2026-11-07 |

The cloud's first token is 5 to 40× faster. Gemma's time is dominated by reading the agent prompt (system prompt plus history, roughly 13K to 29K tokens) at about 360 tokens/s, plus about 6 to 13 s to load the model after 30 idle minutes.

## Cost

| | Cloud (ChatGPT OAuth) | Local Gemma |
|---|---|---|
| Cost per request | **$0 marginal.** It uses a ChatGPT subscription through OAuth; there is no per-token API bill. | **$0 marginal.** The model runs on the owner's laptop; the only cost is electricity. |
| Real limit | **Usage quota.** Heavy use can hit rate limits (429). The router then sends heavy work to local (see the rate-limit test) and puts the cloud on a 600 s cooldown. | **Availability and speed.** The laptop must be awake and on Tailscale, and answers take 8 to 50 s. |
| Fixed cost | Covered by the subscription | Laptop already owned. The Cloud Run Instance (4 vCPU / 4 GiB) is the same for both routes. |

The infrastructure cost is the same whichever route a request takes. From the Cloud Billing report (before credits), the whole project used **$3.97** from Nov 6 to Nov 18, all covered by Google Cloud credits. At 4 vCPU / 4 GiB the instance costs about **$0.85 per day**: about $0.67 memory, $0.09 CPU and $0.08 Cloud Storage operations from the 15-minute backups. A $45 budget alert watches the $50 credit.

Token counts are not logged by the router, so I don't estimate an API-equivalent dollar price. If the cloud side were a paid API, every local turn (simple and private) would be a request that costs nothing and stays within quota.

## Limits of this comparison

- Each task was run once per model, so these are single samples, not averages. The 48-hour table adds 18 more cloud runs for context.
- All 8 comparison messages ran in one DM session, so later prompts carried earlier history. This raised Gemma's reading time for #4 to #8, and it is also why #8 had stale weather data to copy.
- Quality is my own judgment of each answer against the request. The full replies are in the Discord DM (Mon Nov 16, 9:42 to 9:46 PM PT).
- OpenClaw shows local turns in Discord as "↪️ Model Fallback: ollama/gemma4-a3:e4b (selected openai/gpt-6-sol; selected model unavailable)". That is OpenClaw's generic label for a provider override. The cloud model was available; the router chose local on purpose. The rule is in the log (`simple_task`, `user_override_local`, `privacy_sensitive`, `cloud_rate_limited`).
