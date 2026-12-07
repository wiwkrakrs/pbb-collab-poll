// preview.mjs - drive the poll in headless Chrome over CDP, verify the vote flow, capture screenshots.
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const ROOT = resolve(import.meta.dirname, "..");
const PAGE = "file:///" + join(ROOT, "index.html").replaceAll("\\", "/");
const TEST = "file:///" + join(ROOT, "test-voted.html").replaceAll("\\", "/");
const PORT = 9331 + Math.floor(Math.random() * 200);
const PROFILE = join(tmpdir(), "poll-preview-" + randomUUID());

// a throwaway copy that votes for Mikee on load, so the submitted state can be captured
const harness = `
<script>
window.addEventListener("load", () => {
  setTimeout(() => { const c = document.querySelector('.chip[data-id="mikee"]'); if (c) c.click(); }, 250);
  setTimeout(() => { const b = document.querySelector('#voteBtn'); if (b && !b.disabled) b.click(); }, 700);
});
</script>`;
writeFileSync(join(ROOT, "test-voted.html"), readFileSync(join(ROOT, "index.html"), "utf8").replace("</body>", harness + "</body>"));

const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
  "--no-default-browser-check", "--disable-extensions",
  "--remote-debugging-port=" + PORT,
  "--user-data-dir=" + PROFILE,
  "about:blank"
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function endpoint() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch("http://127.0.0.1:" + PORT + "/json/version");
      if (res.ok) return await res.json();
    } catch {}
    await sleep(150);
  }
  throw new Error("Chrome debug endpoint never came up");
}

function connect(url) {
  const ws = new WebSocket(url);
  const pending = new Map();
  const events = [];
  let seq = 0;
  const ready = new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", rej, { once: true });
  });
  ws.addEventListener("message", (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve: ok, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : ok(msg.result);
    } else if (msg.method) {
      events.push(msg);
    }
  });
  const send = (method, params = {}) =>
    new Promise((ok, reject) => {
      const id = ++seq;
      pending.set(id, { resolve: ok, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  return { ws, send, events, ready };
}

async function evaluate(send, expression) {
  const res = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text + " :: " + expression);
  return res.result.value;
}

async function shoot(send, path, width, height) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 700 });
  await sleep(300);
  const metrics = await send("Page.getLayoutMetrics");
  const full = Math.min(Math.ceil(metrics.cssContentSize.height), 6000);
  await send("Emulation.setDeviceMetricsOverride", { width, height: full, deviceScaleFactor: 1, mobile: width < 700 });
  await sleep(300);
  const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(path, Buffer.from(data, "base64"));
  console.log("shot", path.split("\\").pop(), width + "x" + full);
}

try {
  await endpoint();
  const target = await (await fetch("http://127.0.0.1:" + PORT + "/json/new?about:blank", { method: "PUT" })).json();
  const { ws, send, events, ready } = connect(target.webSocketDebuggerUrl);
  await ready;
  await send("Page.enable");
  await send("Runtime.enable");

  // desktop, clean state
  await send("Page.navigate", { url: PAGE });
  await sleep(1500);
  console.log("desktop innerWidth:", await evaluate(send, "innerWidth"));
  console.log("desktop overflow:", await evaluate(send, "JSON.stringify([...document.querySelectorAll('*')].filter(el=>{const r=el.getBoundingClientRect();return r.right>innerWidth+1||r.left<-1}).map(el=>el.tagName+'.'+(el.className||'').toString().split(' ')[0]))"));
  await shoot(send, join(ROOT, "shot-desktop.png"), 1440, 900);

  // vote flow
  const before = await evaluate(send, "localStorage.getItem('pbb3.collab.poll.v1')");
  await evaluate(send, "document.querySelector('.chip[data-id=\"mikee\"]').click()");
  const afterPick = await evaluate(send, "JSON.stringify({label: document.querySelector('#voteBtn').textContent, disabled: document.querySelector('#voteBtn').disabled})");
  await evaluate(send, "document.querySelector('#voteBtn').click()");
  await sleep(700);
  const afterVote = await evaluate(send, "JSON.stringify({store: localStorage.getItem('pbb3.collab.poll.v1'), confirm: document.querySelector('#confirm').classList.contains('show'), confirmText: document.querySelector('#confirmTxt').textContent, totalStand: document.querySelector('#totalStand').textContent, standWord: document.querySelector('#standWord').textContent, totalPill: document.querySelector('#totalPill').textContent, plural: document.querySelector('#plural').textContent, firstRow: document.querySelector('.row .name').textContent, firstRowPct: document.querySelector('.row .num span').textContent, voteBtnHidden: document.querySelector('#voteBtn').hidden})");
  console.log("before:", before);
  console.log("afterPick:", afterPick);
  console.log("afterVote:", afterVote);
  await shoot(send, join(ROOT, "shot-voted.png"), 1440, 900);

  // change vote
  await evaluate(send, "window.scrollTo(0,0); document.querySelector('#changeBtn').click()");
  await sleep(400);
  console.log("afterChange:", await evaluate(send, "JSON.stringify({confirm: document.querySelector('#confirm').classList.contains('show'), total: document.querySelector('#totalStand').textContent})"));

  // mobile, clean state
  await evaluate(send, "localStorage.clear()");
  await send("Page.navigate", { url: PAGE });
  await sleep(1400);
  await shoot(send, join(ROOT, "shot-mobile.png"), 390, 844);
  console.log("mobile:", await evaluate(send, "JSON.stringify({w: innerWidth, sw: document.documentElement.scrollWidth, worst: [...document.querySelectorAll('*')].filter(el=>el.getBoundingClientRect().right>innerWidth+1).slice(0,8).map(el=>el.tagName+'.'+(el.className||'').toString().split(' ')[0])})"));

  // mobile with a vote
  await send("Page.navigate", { url: TEST });
  await sleep(2000);
  await shoot(send, join(ROOT, "shot-mobile-voted.png"), 390, 844);

  const problems = events.filter((e) => e.method === "Runtime.exceptionThrown").map((e) => e.params.exceptionDetails.text);
  console.log("exceptions:", problems.length ? problems : "none");
  ws.close();
} finally {
  chrome.kill();
  await sleep(300);
  try { rmSync(PROFILE, { recursive: true, force: true }); } catch {}
  try { rmSync(join(ROOT, "test-voted.html"), { force: true }); } catch {}
}