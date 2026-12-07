// serve.mjs - static host for dist/ plus the shared tally API.
import { createServer } from "node:http";
import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";

const here = import.meta.dirname;
const root = resolve(here, "..", "dist");
const port = Number(process.env.PORT || 4173);
const dataFile = process.env.TALLY_FILE
  ? resolve(process.env.TALLY_FILE)
  : resolve(here, "..", "data", "tally.json");

const NOMINEES = new Set(["bela", "mikee", "raheel", "lorelaine", "race", "shea"]);
const DEVICE_RE = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_VOTERS = 20000;
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8"
};

const blankVotes = () => Object.fromEntries([...NOMINEES].map((id) => [id, 0]));
let tally = { votes: blankVotes(), voters: {} };

try {
  const raw = await readFile(dataFile, "utf8");
  const saved = JSON.parse(raw);
  for (const id of NOMINEES) {
    const n = Number(saved?.votes?.[id]);
    if (Number.isFinite(n) && n > 0) tally.votes[id] = Math.floor(n);
  }
  for (const [device, id] of Object.entries(saved?.voters || {})) {
    if (DEVICE_RE.test(device) && NOMINEES.has(id)) tally.voters[device] = id;
  }
  console.log("tally loaded:", dataFile);
} catch {
  console.log("tally starting empty:", dataFile);
}

let writeChain = Promise.resolve();
function persist() {
  writeChain = writeChain
    .then(async () => {
      await mkdir(resolve(dataFile, ".."), { recursive: true });
      const tmp = dataFile + ".tmp";
      await writeFile(tmp, JSON.stringify(tally), "utf8");
      await rename(tmp, dataFile);
    })
    .catch((err) => console.error("tally write failed:", err.message));
  return writeChain;
}

const total = () => Object.values(tally.votes).reduce((a, b) => a + b, 0);

function snapshot(device) {
  return {
    votes: { ...tally.votes },
    total: total(),
    mine: device && tally.voters[device] ? tally.voters[device] : null
  };
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((ok, fail) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 2048) { fail(new Error("too large")); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try { ok(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
      catch { fail(new Error("bad json")); }
    });
    req.on("error", fail);
  });
}

createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://localhost");

  if (url.pathname === "/api/health") {
    sendJson(res, 200, { ok: true, total: total() });
    return;
  }

  if (url.pathname === "/api/tally" && req.method === "GET") {
    const device = url.searchParams.get("device") || "";
    sendJson(res, 200, snapshot(DEVICE_RE.test(device) ? device : null));
    return;
  }

  if (url.pathname === "/api/vote" && req.method === "POST") {
    let body;
    try { body = await readBody(req); }
    catch { sendJson(res, 400, { error: "bad request" }); return; }

    const id = String(body.id || "");
    const device = String(body.device || "");
    if (!NOMINEES.has(id) || !DEVICE_RE.test(device)) {
      sendJson(res, 400, { error: "unknown nominee or device" });
      return;
    }

    const prior = tally.voters[device];
    if (prior) {
      if (body.change) {
        tally.votes[prior] = Math.max(0, tally.votes[prior] - 1);
        tally.voters[device] = id;
        tally.votes[id] += 1;
        await persist();
        sendJson(res, 200, { ...snapshot(device), changed: true });
      } else {
        sendJson(res, 200, { ...snapshot(device), already: true });
      }
      return;
    }

    if (Object.keys(tally.voters).length >= MAX_VOTERS) {
      sendJson(res, 429, { error: "poll is full" });
      return;
    }

    tally.voters[device] = id;
    tally.votes[id] += 1;
    await persist();
    sendJson(res, 200, { ...snapshot(device), ok: true });
    return;
  }

  if (url.pathname.startsWith("/api/")) {
    sendJson(res, 404, { error: "not found" });
    return;
  }

  const path = join(root, decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname));
  if (!path.startsWith(root + sep) && path !== join(root, "index.html")) {
    res.writeHead(403, { "content-type": "text/plain" }).end("forbidden");
    return;
  }

  try {
    const body = await readFile(path);
    res.writeHead(200, {
      "content-type": types[extname(path)] || "application/octet-stream",
      "content-length": body.length,
      "cache-control": "no-store"
    });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain" }).end("not found");
  }
}).listen(port, () => console.log("poll running at http://localhost:" + port));