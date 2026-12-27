// Test servers without a port (tests/pipe_server.py), so browser tests run inside a command sandbox that may not
// listen on local ports. The server reads one request per line on fd 3 and answers on fd 4; here the browser's
// requests to its origin are routed to it, and so is fetch() in the test.
//   const pipe = await startPipe("tests/code-viewer-server.py", ["--chat-agents"], { port: 8976 });  … pipe.close()
// tests/browser-launch.cjs hooks every browser it launches, and starts DAYSHIRUBE_PIPE_SERVER for tests that take
// the origin of a separately started server.
const { spawn, spawnSync, ChildProcess } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");

const pipes = new Map();   // origin → pipe
const isPiped = (url) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) && pipes.has(u.origin); } catch { return false; } };   // not blob: of the same origin
const DROP = new Set(["host", "connection", "content-length", "transfer-encoding", "accept-encoding", "keep-alive"]);
const WAIT_MS = 120000;   // a browser would wait on; without a network /api/deps alone takes 14 s, and over 30 s on a busy machine

function parse(raw) {
  const end = raw.indexOf("\r\n\r\n");
  if (end < 0) return { status: 502, headers: { "content-type": "text/plain" }, body: Buffer.from("no response from the test server") };
  const [line, ...rows] = raw.subarray(0, end).toString("latin1").split("\r\n");
  const headers = {};
  for (const row of rows) {
    const at = row.indexOf(":");
    if (at < 0) continue;
    const key = row.slice(0, at).trim().toLowerCase(), value = row.slice(at + 1).trim();
    headers[key] = key in headers ? `${headers[key]}${key === "set-cookie" ? "\n" : ", "}${value}` : value;
  }
  let body = raw.subarray(end + 4);
  if (/chunked/i.test(headers["transfer-encoding"] || "")) {   // join the chunks
    const parts = [];
    for (let at = 0; at < body.length;) {
      const eol = body.indexOf("\r\n", at), size = parseInt(body.subarray(at, eol).toString(), 16);
      if (!size) break;
      parts.push(body.subarray(eol + 2, eol + 2 + size));
      at = eol + 2 + size + 2;
    }
    body = Buffer.concat(parts);
    delete headers["transfer-encoding"];
  }
  return { status: Number(line.split(" ")[1]) || 502, headers, body };
}

const SITE = path.join(__dirname, "pipe-site");   // sitecustomize.py: the Python side (tests/pipe_server.py)
const pipeEnv = (port, env = process.env) => ({
  DAYSHIRUBE_TEST_PIPE: "1", DAYSHIRUBE_TEST_PIPE_PORT: String(port),
  PYTHONPATH: [SITE, env.PYTHONPATH].filter(Boolean).join(path.delimiter),
});

// The test's end of a server started with pipeEnv() and fds 3 (requests) and 4 (answers)
function attach(child, port) {
  let log = "";
  child.stderr?.on("data", (d) => { log = (log + d).slice(-4000); });
  const waiting = new Map();
  let buffered = "", next = 0;
  child.stdio[4].on("data", (d) => {
    buffered += d;
    for (let nl; (nl = buffered.indexOf("\n")) >= 0;) {
      const msg = JSON.parse(buffered.slice(0, nl));
      buffered = buffered.slice(nl + 1);
      waiting.get(msg.id)?.(Buffer.from(msg.raw, "base64"));
      waiting.delete(msg.id);
    }
  });
  child.stdio[3].on("error", () => {});   // the server has gone: requests end as 502 below
  const origin = `http://127.0.0.1:${port}`;
  const request = ({ method = "GET", url, headers = {}, body, wait = WAIT_MS } = {}) => new Promise((resolve, reject) => {
    if (child.exitCode !== null || child.signalCode !== null) { reject(Error("The test server has ended.\n" + log)); return; }
    const u = new URL(url, origin), data = body == null ? Buffer.alloc(0) : Buffer.from(body);
    const lines = [`${method} ${u.pathname}${u.search} HTTP/1.1`, `Host: 127.0.0.1:${port}`, "Connection: close", `Content-Length: ${data.length}`];
    for (const [k, v] of Object.entries(headers)) if (!DROP.has(k.toLowerCase())) lines.push(`${k}: ${v}`);
    const id = ++next;
    const timer = setTimeout(() => { waiting.delete(id); reject(Error(`No answer in ${wait / 1000}s: ${method} ${u.pathname} (a stream cannot pass the pipe)`)); }, wait);
    waiting.set(id, (raw) => { clearTimeout(timer); resolve(parse(raw)); });
    timer.unref?.();
    const raw = Buffer.concat([Buffer.from(lines.join("\r\n") + "\r\n\r\n", "latin1"), data]);
    child.stdio[3].write(JSON.stringify({ id, raw: raw.toString("base64") }) + "\n");
  });
  const pipe = { origin, request, child, log: () => log };
  const end = () => {
    if (pipes.get(origin) === pipe) pipes.delete(origin);
    for (const done of waiting.values()) done(Buffer.alloc(0));   // what is still waiting ends as 502
    waiting.clear();
  };
  pipe.close = async () => {
    end();
    if (child.exitCode === null && child.signalCode === null) {
      const closed = new Promise((resolve) => child.once("close", resolve));
      child.kill();
      await closed;
    }
  };
  pipes.set(origin, pipe);
  child.once("exit", end);
  return pipe;
}

async function startPipe(script, args = [], { cwd, env = process.env, port = 8976 } = {}) {
  const child = spawn("python3", [script, ...args], { cwd, env: { ...env, ...pipeEnv(port, env) }, stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
  const pipe = attach(child, port);
  for (let i = 0; ; i++) {   // ready when the app answers (the first answer waits for Python to load)
    let error;
    try { if ((await pipe.request({ url: "/data.js", wait: i ? 3000 : 20000 })).status < 500) break; } catch (e) { error = e; }
    if (child.exitCode !== null || i >= 10) { await pipe.close(); throw Error(`The test server did not start (${error?.message || "error answer"}).\n${pipe.log()}`); }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return pipe;
}

// fetch() in the test reaches piped servers too
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!isPiped(url)) return realFetch(input, init);
  const pipe = pipes.get(new URL(url).origin);
  const headers = Object.fromEntries(new Headers(init.headers || (typeof input === "object" && input.headers) || {}));
  const body = init.body == null ? undefined : typeof init.body === "string" || init.body instanceof Uint8Array ? init.body : Buffer.from(await new Response(init.body).arrayBuffer());
  const res = await pipe.request({ method: init.method || "GET", url, headers, body });
  return new Response([101, 204, 205, 304].includes(res.status) ? null : res.body, { status: res.status, headers: Object.entries(res.headers).flatMap(([k, v]) => v.split("\n").map((x) => [k, x])) });
};

async function answer(route) {
  const req = route.request(), pipe = pipes.get(new URL(req.url()).origin);
  if (!pipe) { await route.fallback(); return; }
  const start = Date.now();
  try {
    const res = await pipe.request({ method: req.method(), url: req.url(), headers: await req.allHeaders(), body: req.postDataBuffer() || undefined });
    if (process.env.DAYSHIRUBE_PIPE_DEBUG) console.error(`[pipe] ${req.method()} ${req.url()} ${(req.postData() || "").slice(0, 120)} → ${res.status} in ${Date.now() - start} ms ${res.body.toString().slice(0, res.status >= 400 ? 300 : 80)}`);
    await route.fulfill({ status: res.status, headers: res.headers, body: res.body });
  } catch (error) {   // a stream, or the page or the server has gone
    // The page only says "504": the log of the test tells which request it was.
    if (!/has been closed|has ended/.test(error.message)) console.error(`[pipe] 504 ${req.method()} ${new URL(req.url()).pathname}: ${String(error.message || error).split("\n")[0]} (after ${Date.now() - start} ms)`);
    await route.fulfill({ status: 504, contentType: "text/plain", body: String(error.message || error) }).catch(() => {});
  }
}
// A test's own route that lets a request go on (continue) must still reach the piped server, not the network
// and a route that fetches the real answer to change it gets it from the pipe.
function keepPiped(target) {
  target.setDefaultNavigationTimeout?.(45000);   // hundreds of files pass the pipe one after another: opening the screen takes longer than a test allows a click
  const route = target.route.bind(target), unroute = target.unroute.bind(target), wrapped = new Map();
  // unroute() compares handlers: give it the wrapper that stands for the test's own function
  target.unroute = (url, handler) => unroute(url, handler && (wrapped.get(handler) || handler));
  target.route = (url, handler, options) => {
    if (!wrapped.has(handler)) wrapped.set(handler, wrap(handler));
    return route(url, wrapped.get(handler), options);
  };
  const wrap = (handler) => (r, ...rest) => {
    if (isPiped(r.request().url())) {
      const fallback = r.fallback.bind(r), fulfill = r.fulfill.bind(r);
      r.continue = (opts) => fallback(opts);
      r.fetch = async (opts = {}) => {
        const req = r.request(), url = opts.url || req.url();
        const res = await pipes.get(new URL(url).origin).request({
          method: opts.method || req.method(), url, headers: opts.headers || await req.allHeaders(),
          body: opts.postData ?? req.postDataBuffer() ?? undefined,
        });
        return apiResponse(url, res);
      };
      r.fulfill = async (opts = {}) => {   // Playwright reads only its own APIResponse: pass what this one holds
        const res = opts.response;
        if (res?.__pipedBody) {
          const { response, ...rest } = opts, fill = rest.body === undefined && rest.json === undefined && rest.path === undefined;
          opts = { status: res.status(), headers: res.headers(), ...rest, ...(fill ? { body: res.__pipedBody } : {}) };
        }
        return fulfill(opts);
      };
    }
    return handler(r, ...rest);
  };
}
// page.request / context.request do not pass routes: answer piped URLs like APIResponse
function apiResponse(url, res) {
  // no content-length: a route that fulfills with a changed body gets the length of its own body
  const headers = Object.fromEntries(Object.entries(res.headers).filter(([k]) => k !== "content-length").map(([k, v]) => [k, v.split("\n").join(", ")]));
  return {
    url: () => url, status: () => res.status, statusText: () => "", ok: () => res.status >= 200 && res.status < 300,
    headers: () => headers, headersArray: () => Object.entries(res.headers).flatMap(([name, v]) => v.split("\n").map((value) => ({ name, value }))),
    __pipedBody: res.body, body: async () => res.body, text: async () => res.body.toString(), json: async () => JSON.parse(res.body.toString()), dispose: async () => {},
  };
}
function keepRequestPiped(api) {
  if (!api || api.__piped) return;
  api.__piped = true;
  const fetch = api.fetch.bind(api);
  api.fetch = async (input, options = {}) => {
    const url = typeof input === "string" ? input : input.url();
    if (!isPiped(url)) return fetch(input, options);
    const u = new URL(url);
    for (const [k, v] of Object.entries(options.params || {})) u.searchParams.set(k, String(v));
    const headers = { ...(options.headers || {}) };
    let body = options.data;
    if (options.form) { body = new URLSearchParams(options.form).toString(); headers["Content-Type"] ??= "application/x-www-form-urlencoded"; }
    else if (body != null && typeof body !== "string" && !Buffer.isBuffer(body)) { body = JSON.stringify(body); headers["Content-Type"] ??= "application/json"; }
    const res = await pipes.get(u.origin).request({ method: options.method || "GET", url: u.href, headers, body });
    if (options.failOnStatusCode && res.status >= 400) throw Error(`${res.status} ${u.href}`);
    return apiResponse(u.href, res);
  };
  for (const method of ["get", "post", "put", "patch", "delete", "head"]) {
    const real = api[method].bind(api);
    api[method] = (url, options = {}) => isPiped(url) ? api.fetch(url, { ...options, method: method.toUpperCase() }) : real(url, options);
  }
}
async function hookContext(context) {
  if (context.__piped) return context;
  context.__piped = true;
  await context.route((url) => isPiped(url.href), answer);
  keepRequestPiped(context.request);
  keepPiped(context);
  const newPage = context.newPage.bind(context);
  context.newPage = async (...a) => { const page = await newPage(...a); keepPiped(page); return page; };
  context.on("page", (page) => { if (!page.__piped) { page.__piped = true; keepPiped(page); } });
  return context;
}
function hookBrowser(browser) {
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...a) => hookContext(await newContext(...a));
  browser.newPage = async (options) => {   // a page that owns its context, as before
    const context = await browser.newContext(options), page = await context.newPage();
    page.once("close", () => context.close().catch(() => {}));
    return page;
  };
  return browser;
}

// Inside a sandbox that may not listen on local ports, tests that start `tools/tasks.py serve <port>` themselves
// run unchanged: the port probe gets a made-up port, the server is started with the pipe, and http.get() reaches it.
const PIPE_MODE = process.env.DAYSHIRUBE_TEST_PIPE === "1" || (process.env.DAYSHIRUBE_TEST_PIPE !== "0" && spawnSync(process.execPath,
  ["-e", "require('net').createServer().once('error',()=>process.exit(1)).listen(0,'127.0.0.1',()=>process.exit(0))"]).status !== 0);
let madeUp = 0;
const makePort = () => 42000 + (process.pid % 400) * 20 + (madeUp++ % 20);

function intercept() {
  const realListen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (...args) {   // listen(0, host?, cb?) only: the probe for a free port
    const [port, host] = typeof args[0] === "object" && args[0] ? [args[0].port, args[0].host] : args;
    if (port !== 0 || (typeof host === "string" && !/^(127\.0\.0\.1|localhost)$/.test(host))) return realListen.apply(this, args);
    const done = args.find((a) => typeof a === "function"), made = makePort();
    this.address = () => ({ address: "127.0.0.1", family: "IPv4", port: made });
    this.close = (cb) => { process.nextTick(() => { this.emit("close"); cb?.(); }); return this; };
    process.nextTick(() => { done?.(); this.emit("listening"); });
    return this;
  };
  const realSpawn = ChildProcess.prototype.spawn;
  ChildProcess.prototype.spawn = function (options) {
    const args = options.args || [], at = args.indexOf("serve");
    const port = at > 0 && /(tasks|-server)\.py$/.test(args[at - 1]) && /^\d+$/.test(args[at + 1] || "") ? Number(args[at + 1]) : 0;
    if (!port) return realSpawn.call(this, options);
    const io = typeof options.stdio === "string" ? [options.stdio, options.stdio, options.stdio] : [...(options.stdio || ["pipe", "pipe", "pipe"])];
    while (io.length < 3) io.push("pipe");
    const env = Object.fromEntries((options.envPairs || []).map((pair) => { const at = pair.indexOf("="); return [pair.slice(0, at), pair.slice(at + 1)]; }));
    Object.assign(env, pipeEnv(port, env));
    const error = realSpawn.call(this, { ...options, stdio: [...io.slice(0, 3), "pipe", "pipe"], envPairs: Object.entries(env).map(([k, v]) => `${k}=${v}`) });
    if (!error) attach(this, port);
    return error;
  };
  for (const http of [require("node:http")]) {
    const realGet = http.get;
    http.get = function (url, ...rest) {   // a readiness check on the server
      const href = typeof url === "string" ? url : url instanceof URL ? url.href : null;
      if (!href || !isPiped(href)) return realGet.call(this, url, ...rest);
      const { EventEmitter } = require("node:events"), { Readable } = require("node:stream");
      const req = new EventEmitter(), cb = rest.find((a) => typeof a === "function");
      let over = false;
      req.setTimeout = (ms, onTime) => { setTimeout(() => { if (!over) onTime?.(); }, ms).unref?.(); return req; };
      req.destroy = () => { if (!over) { over = true; req.emit("error", Error("socket hang up")); } return req; };
      req.end = () => req;
      pipes.get(new URL(href).origin).request({ url: href }).then((res) => {
        if (over) return;
        over = true;
        const body = Readable.from([res.body]);
        Object.assign(body, { statusCode: res.status, headers: res.headers });
        cb?.(body);
        req.emit("response", body);
      }, (error) => { if (!over) { over = true; req.emit("error", error); } });
      return req;
    };
  }
}
if (PIPE_MODE) intercept();

// Tests give servers an empty HOME (no AI sessions of this PC); keep Python's user packages (PyYAML) found
if (!process.env.PYTHONUSERBASE) {
  const base = spawnSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).stdout?.trim();
  if (base) process.env.PYTHONUSERBASE = base;
}

/** False inside a sandbox that may not listen on local ports. */
async function canListen() {
  if (PIPE_MODE) return false;
  const probe = net.createServer();
  try {
    await new Promise((resolve, reject) => { probe.once("error", reject); probe.listen(0, "127.0.0.1", resolve); });
    await new Promise((resolve) => probe.close(resolve));
    return true;
  } catch { return false; }
}

module.exports = { startPipe, hookBrowser, hookContext, canListen, isPiped, PIPE_MODE };
