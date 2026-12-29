// a3-lib.mjs: shared helpers for the a3-* wrapper commands.
//
// The agent may run ONLY these wrappers (exec allowlist). Each wrapper calls gog with
// fixed, narrow flags, validates every argument, and never uses a shell, so the model
// can't widen what gog does (no raw gog, no arbitrary Gmail/Calendar commands).

import { spawnSync } from "node:child_process";
import { readFileSync, appendFileSync, existsSync } from "node:fs";

// Test overrides (fake gog, test allowlist) work only OUTSIDE the container. Inside it
// (/app/bin exists) they are ignored, so a model can't redirect a wrapper through the
// exec tool's `env` parameter (the a3-guard plugin also blocks env overrides).
const IN_CONTAINER = existsSync("/app/bin/a3-lib.mjs");
const override = (name, fallback) => (!IN_CONTAINER && process.env[name]) || fallback;

export const GOG = override("A3_GOG_BIN", "/usr/local/bin/gog");
export const TZ = "America/Los_Angeles";
const ALLOWLIST_FILE = override("A3_RECIPIENT_ALLOWLIST", "/app/config/recipient-allowlist.txt");

export const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
export const ID_RE = /^[A-Za-z0-9_-]{6,128}$/;

// OpenClaw's exec may start commands with a reduced environment. gog needs its own
// settings; inside the container take them from PID 1 (tini, the container's own
// environment), overriding whatever the calling process passed in.
const GOG_ENV = ["GOG_HOME", "GOG_KEYRING_BACKEND", "GOG_KEYRING_PASSWORD", "GOG_ACCOUNT", "DBUS_SESSION_BUS_ADDRESS", "HOME"];
let gogEnvLoaded = false;
function loadGogEnv() {
  if (gogEnvLoaded || !IN_CONTAINER) return;
  gogEnvLoaded = true;
  try {
    for (const entry of readFileSync("/proc/1/environ", "utf8").split("\0")) {
      const i = entry.indexOf("=");
      const k = entry.slice(0, i);
      if (GOG_ENV.includes(k)) process.env[k] = entry.slice(i + 1);
    }
  } catch { /* fall back to the current environment */ }
}

export function account() {
  loadGogEnv();
  return process.env.GOG_ACCOUNT || "braincell.one.a3@gmail.com";
}

export function calendarId() {
  return override("A3_CALENDAR_ID", "braincell.two.a3@gmail.com");
}

// Run gog with an argument array (no shell). Returns { status, stdout, stderr }.
export function gog(args, { input } = {}) {
  loadGogEnv();
  const r = spawnSync(GOG, ["--account", account(), "--no-input", "--color", "never", ...args], {
    input, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 60_000,
  });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? String(r.error ?? "") };
}

export function gogOrFail(args, opts) {
  const r = gog(args, opts);
  if (r.status !== 0) fail(`gog failed (${r.status}): ${r.stderr.trim().split("\n").slice(-1)[0] ?? ""}`, 4);
  return r.stdout;
}

export function allowedRecipients() {
  return new Set(
    readFileSync(ALLOWLIST_FILE, "utf8").split("\n")
      .map((l) => l.replace(/#.*/, "").trim().toLowerCase())
      .filter(Boolean),
  );
}

// Audit lines go to the container's stdout (PID 1), so they land in Cloud Logging
// next to the router and entrypoint logs. No message bodies are logged.
export function audit(event, { severity = "INFO", ...fields } = {}) {
  const line = JSON.stringify({ severity, component: "a3-mail", event, ts: new Date().toISOString(), ...fields }) + "\n";
  try { appendFileSync("/proc/1/fd/1", line); } catch { process.stderr.write(line); }
}

export function fail(message, code = 2) {
  process.stderr.write(`a3: ${message}\n`);
  process.exit(code);
}

// Minimal flag parser: --name value pairs and bare --flags; rejects anything unexpected.
export function parseFlags(argv, { values = [], bools = [] } = {}) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const name = a.slice(2);
      if (bools.includes(name)) out[name] = true;
      else if (values.includes(name)) {
        const v = argv[++i];
        if (v === undefined) fail(`--${name} needs a value`);
        out[name] = v;
      } else fail(`unknown option --${name}`);
    } else out._.push(a);
  }
  return out;
}

export function parseTsv(text) {
  const lines = text.split("\n").filter((l) => l.trim());
  if (lines.length === 0) return [];
  const head = lines[0].split("\t");
  return lines.slice(1).map((l) => {
    const cells = l.split("\t");
    return Object.fromEntries(head.map((h, i) => [h, cells[i] ?? ""]));
  });
}
