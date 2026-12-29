// sidecar.mjs: two small jobs for the agent container, standard library only.
//
// 1. Ollama forwarder. OpenClaw's native Ollama provider can't use a proxy,
//    so it talks to plain HTTP on 127.0.0.1:11435. This sidecar forwards each
//    TCP connection through tailscaled's userspace SOCKS5 proxy
//    (127.0.0.1:1055) to Ollama on the laptop (OLLAMA_TAILNET_HOST:11434).
//    It forwards raw TCP and never reads or logs request content.
//
// 2. Health server on $PORT (the Cloud Run Instance's public HTTPS port).
//    /healthz : container liveness (used by the startup probe; /health publicly)
//    /readyz  : OpenClaw gateway readiness (proxied from the loopback gateway)
//    /local   : can the cloud reach local Gemma right now? (up/down only)
//    Nothing else is exposed: no chat, no config, no secrets.
//
// Every event is one JSON line on stdout, so Cloud Logging indexes the fields.

import http from "node:http";
import net from "node:net";

const SOCKS_HOST = "127.0.0.1";
const SOCKS_PORT = 1055;
const FORWARD_PORT = 11435;
const TARGET_HOST = process.env.OLLAMA_TAILNET_HOST;
const TARGET_PORT = 11434;
const LOCAL_MODEL = process.env.LOCAL_MODEL ?? "gemma4-a3:e4b";
const HEALTH_PORT = Number(process.env.PORT ?? 8080);
const GATEWAY_PORT = Number(process.env.GATEWAY_PORT ?? 18789);
const PROBE_EVERY_MS = 60_000;

function log(event, fields = {}) {
  const { severity = "INFO", ...rest } = fields;
  console.log(JSON.stringify({ severity, component: "a3-sidecar", event, ts: new Date().toISOString(), ...rest }));
}

if (!TARGET_HOST) {
  log("config_error", { severity: "ERROR", message: "OLLAMA_TAILNET_HOST is not set" });
  process.exit(1);
}

// ---------- SOCKS5 client (RFC 1928, no-auth CONNECT only) ----------

function buildConnectRequest(host, port) {
  const portBytes = [(port >> 8) & 0xff, port & 0xff];
  if (net.isIPv4(host)) {
    return Buffer.from([0x05, 0x01, 0x00, 0x01, ...host.split(".").map(Number), ...portBytes]);
  }
  const name = Buffer.from(host, "utf8");
  return Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, name.length]), name, Buffer.from(portBytes)]);
}

// Length of a CONNECT reply, or 0 if we don't have enough bytes to know yet.
function replyLength(buf) {
  if (buf.length < 5) return 0;
  switch (buf[3]) {
    case 0x01: return 4 + 4 + 2;            // IPv4 bound address
    case 0x04: return 4 + 16 + 2;           // IPv6 bound address
    case 0x03: return 4 + 1 + buf[4] + 2;   // domain bound address
    default: return -1;
  }
}

function socksConnect(host, port, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: SOCKS_HOST, port: SOCKS_PORT });
    let buf = Buffer.alloc(0);
    let stage = "greeting";

    const fail = (err) => {
      sock.destroy();
      reject(err);
    };
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (stage === "greeting") {
        if (buf.length < 2) return;
        if (buf[0] !== 0x05 || buf[1] !== 0x00) return fail(new Error("socks: no acceptable auth method"));
        buf = buf.subarray(2);
        stage = "connect";
        sock.write(buildConnectRequest(host, port));
      }
      if (stage === "connect") {
        const need = replyLength(buf);
        if (need === -1) return fail(new Error("socks: bad reply address type"));
        if (need === 0 || buf.length < need) return;
        if (buf[1] !== 0x00) return fail(new Error(`socks: connect refused (code ${buf[1]})`));
        // Hand the raw socket over: stop listening, pause so no bytes are lost.
        sock.pause();
        sock.removeListener("data", onData);
        sock.removeListener("error", fail);
        sock.setTimeout(0);
        const rest = buf.subarray(need);
        if (rest.length) sock.unshift(rest);
        resolve(sock);
      }
    };

    sock.setTimeout(timeoutMs, () => fail(new Error("socks: timeout")));
    sock.on("error", fail);
    sock.on("data", onData);
    sock.on("connect", () => sock.write(Buffer.from([0x05, 0x01, 0x00])));
  });
}

// ---------- 1. Forwarder ----------

const forwarder = net.createServer((client) => {
  client.pause();
  const started = Date.now();
  socksConnect(TARGET_HOST, TARGET_PORT)
    .then((upstream) => {
      const closeBoth = () => {
        client.destroy();
        upstream.destroy();
      };
      client.on("error", closeBoth);
      upstream.on("error", closeBoth);
      client.pipe(upstream);
      upstream.pipe(client);
      client.resume();
      upstream.resume();
    })
    .catch((err) => {
      log("forward_failed", { severity: "WARNING", error: err.message, ms: Date.now() - started });
      client.destroy();
    });
});
forwarder.listen(FORWARD_PORT, "127.0.0.1", () =>
  log("forwarder_listening", { listen: `127.0.0.1:${FORWARD_PORT}`, via: `socks5://${SOCKS_HOST}:${SOCKS_PORT}` }),
);

// ---------- Local reachability probe ----------

let lastLocal = { status: "unknown", checkedAt: null };

async function probeLocal() {
  const started = Date.now();
  try {
    const res = await fetch(`http://127.0.0.1:${FORWARD_PORT}/api/tags`, { signal: AbortSignal.timeout(5_000) });
    const body = await res.json();
    const hasModel = Array.isArray(body.models) && body.models.some((m) => m.name === LOCAL_MODEL);
    lastLocal = { status: hasModel ? "up" : "model_missing", checkedAt: new Date().toISOString() };
  } catch (err) {
    lastLocal = { status: "down", checkedAt: new Date().toISOString(), error: err.name };
  }
  log("local_probe", { local: lastLocal.status, model: LOCAL_MODEL, ms: Date.now() - started });
  return lastLocal;
}
setTimeout(probeLocal, 5_000);
setInterval(probeLocal, PROBE_EVERY_MS);

// ---------- 2. Health server ----------

const startedAt = Date.now();
const json = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

http
  .createServer(async (req, res) => {
    if (req.method !== "GET") return json(res, 405, { error: "method not allowed" });
    // /healthz is for the startup probe. Google's front end reserves that public
    // path, so browsers use /health instead.
    if (req.url === "/healthz" || req.url === "/health") {
      return json(res, 200, { status: "ok", uptimeSec: Math.round((Date.now() - startedAt) / 1000) });
    }
    if (req.url === "/readyz") {
      try {
        const r = await fetch(`http://127.0.0.1:${GATEWAY_PORT}/readyz`, { signal: AbortSignal.timeout(3_000) });
        return json(res, r.ok ? 200 : 503, { gateway: r.ok ? "ready" : "not_ready" });
      } catch {
        return json(res, 503, { gateway: "unreachable" });
      }
    }
    if (req.url === "/local") return json(res, 200, { local: lastLocal.status, checkedAt: lastLocal.checkedAt });
    return json(res, 404, { error: "not found" });
  })
  .listen(HEALTH_PORT, "0.0.0.0", () => log("health_listening", { port: HEALTH_PORT }));

process.on("SIGTERM", () => {
  log("sidecar_stopping");
  process.exit(0);
});
