// test-shared.mjs - API + browser test for the shared tally, on a throwaway port and data file.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const ROOT = resolve(import.meta.dirname, "..");
const PORT = 4182;
const DEBUG = 9444;
const dir = mkdtempSync(join(tmpdir(), "poll-shared-"));
const tallyFile = join(dir, "tally.json");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn(process.execPath, [join(ROOT, "scripts", "serve.mjs")], {
  env: { ...process.env, PORT: String(PORT), TALLY_FILE: tallyFile },
  stdio: "ignore"
});
const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars",
  "--remote-debugging-port=" + DEBUG, "--user-data-dir=" + join(dir, "profile"),
  "about:blank"
], { stdio: "ignore" });

async function waitPort(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return; } catch {}
    await sleep(150);
  }
  throw new Error("timeout waiting for " + url);
}

function connect(url) {
  const ws = new WebSocket(url);
  const pending = new Map();
  let seq = 0;
  const ready = new Promise((ok, bad) => {
    ws.addEventListener("open", ok, { once: true });
    ws.addEventListener("error", bad, { once: true });
  });
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.bad(new Error(m.error.message)) : p.ok(m.result);
    }
  });
  const send = (method, params = {}) => new Promise((ok, bad) => {
    const id = ++seq; pending.set(id, { ok, bad });
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { ws, send, ready };
}

async function evalJs(send, script) {
  const r = await send("Runtime.evaluate", { expression: script, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}

try {
  await waitPort("http://localhost:" + PORT + "/api/health");

  // API
  const api = async (path, opts) => (await fetch("http://localhost:" + PORT + path, opts)).json();
  const vote = (id, device, change) => api("/api/vote", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, device, change })
  });

  console.log("api start:", JSON.stringify(await api("/api/tally")));
  console.log("api vote:", JSON.stringify(await vote("mikee", "apitest-device-01")));
  console.log("api repeat:", JSON.stringify(await vote("mikee", "apitest-device-01")));
  console.log("api change:", JSON.stringify(await vote("shea", "apitest-device-01", true)));
  console.log("api bad id:", JSON.stringify(await vote("nobody", "apitest-device-01")));

  // browser
  await waitPort("http://127.0.0.1:" + DEBUG + "/json/version");
  const target = await (await fetch("http://127.0.0.1:" + DEBUG + "/json/new?about:blank", { method: "PUT" })).json();
  const { ws, send, ready } = connect(target.webSocketDebuggerUrl);
  await ready;
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.navigate", { url: "http://localhost:" + PORT + "/" });
  await sleep(1800);

  console.log("loaded:", await evalJs(send, "JSON.stringify({fine: document.querySelector('#fine').textContent, resetHidden: document.querySelector('#resetBtn').hidden, total: document.querySelector('#totalStand').textContent})"));

  await evalJs(send, "document.querySelector('.chip[data-id=\"lorelaine\"]').click()");
  await sleep(150);
  await evalJs(send, "document.querySelector('#voteBtn').click()");
  await sleep(900);
  console.log("after vote:", await evalJs(send, "JSON.stringify({confirm: document.querySelector('#confirm').classList.contains('show'), mine: document.querySelector('#confirmTxt').textContent, total: document.querySelector('#totalStand').textContent, lorelaine: [...document.querySelectorAll('.row')].find(r=>r.dataset.id==='lorelaine').querySelector('.num b').textContent})"));

  await send("Page.reload");
  await sleep(1500);
  console.log("after reload:", await evalJs(send, "JSON.stringify({confirm: document.querySelector('#confirm').classList.contains('show'), mine: document.querySelector('#confirmTxt').textContent, total: document.querySelector('#totalStand').textContent, fine: document.querySelector('#fine').textContent})"));

  await evalJs(send, "document.querySelector('#changeBtn').click()");
  await sleep(200);
  await evalJs(send, "document.querySelector('.chip[data-id=\"shea\"]').click()");
  await sleep(150);
  await evalJs(send, "document.querySelector('#voteBtn').click()");
  await sleep(900);
  console.log("after change:", await evalJs(send, "JSON.stringify({mine: document.querySelector('#confirmTxt').textContent, total: document.querySelector('#totalStand').textContent, lorelaine: [...document.querySelectorAll('.row')].find(r=>r.dataset.id==='lorelaine').querySelector('.num b').textContent, shea: [...document.querySelectorAll('.row')].find(r=>r.dataset.id==='shea').querySelector('.num b').textContent})"));

  await sleep(400);
  console.log("tally file:", existsSync(tallyFile) ? readFileSync(tallyFile, "utf8") : "missing");
  ws.close();
} finally {
  server.kill();
  chrome.kill();
  await sleep(400);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}